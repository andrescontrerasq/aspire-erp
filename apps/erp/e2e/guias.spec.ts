import {
  almacenesParaTransferir,
  cargarStockDePrueba,
  cerrarConexion,
  crearTransferencia,
  obtenerProducto,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, crearProductoConCore, ingresarComo, menu, sufijo } from "./ayudas";
import { emitirGuiaPorPantalla, llenarTraslado } from "./guias-ayudas";
import { USUARIOS_E2E } from "./preparar";

// docs/modulos/facturacion.md, sección 13: la guía de remisión de una transferencia. El camino
// completo hasta recibir está en `transferencias.spec.ts`.

test.afterAll(async () => {
  await cerrarConexion();
});

/** Transferencia CEN → TDA1 en borrador, de 3 unidades con 5 en stock. */
async function transferenciaEnBorrador(): Promise<string> {
  const { id: productoId, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "49.90",
  });
  const codigoSku = `${codigo}-M-VER`;
  const producto = await obtenerProducto(await actorDe("admin"), productoId);
  const skuId = producto.skus.find((x) => x.codigoSku === codigoSku)?.id ?? "";
  await cargarStockDePrueba({
    codigoSku,
    codigoLocal: "CEN",
    cantidad: 5,
    costo: "20.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
  });
  const operaciones = await actorDe("operaciones");
  const { origenes, destinos } = await almacenesParaTransferir(operaciones);
  const { id } = await crearTransferencia(
    operaciones,
    {
      almacenOrigenId: origenes.find((a) => a.local === "CEN")?.id ?? "",
      almacenDestinoId: destinos.find((a) => a.local === "TDA1")?.id ?? "",
      observacion: "",
      lineas: [{ skuId, cantidad: 3 }],
    },
    null,
  );
  return id;
}

test("emitir, imprimir la constancia y registrar la baja para poder anular", async ({ page }) => {
  test.slow();
  const id = await transferenciaEnBorrador();
  await ingresarComo(page, "operaciones");
  await page.goto(`/inventario/transferencias/${id}`);
  await emitirGuiaPorPantalla(page);

  const enlace = page.getByRole("link", { name: "Imprimir constancia" });
  const hoja = (await enlace.getAttribute("href")) ?? "";
  await page.goto(hoja);
  await expect(page.getByTestId("numero-guia")).toHaveText(/^T001-\d+$/);
  await expect(page.getByTestId("qr-guia").locator("svg")).toBeVisible();
  // La lleva el conductor y la lee quien recibe: sin sus datos ni las cantidades.
  await expect(page.locator("main")).not.toContainText("12345678");
  await expect(page.locator("main")).not.toContainText("Ficticio");

  await page.goto(`/inventario/transferencias/${id}`);
  await page.getByText("Registrar baja").first().click();
  await page.getByLabel("Fecha de la baja en SUNAT").fill(hoyEnLima());
  await page.getByLabel("Motivo").fill("Cambió la carga");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Registrar baja" }).click();
  await expect(page.getByTestId("estado-guia")).toHaveAttribute("data-estado", "de_baja");

  // Con los datos de la anterior ya escritos, salvo que se cambien.
  await page.getByRole("link", { name: "Emitir otra guía" }).click();
  await expect(page.getByLabel("Placa", { exact: true })).toHaveValue("ABC123");
  await page.goBack();
  await page.getByRole("button", { name: "Anular transferencia" }).click();
  await expect(page.getByTestId("estado-transferencia")).toContainText("Anulada");
});

test("registrar una guía hecha en SUNAT permite enviar", async ({ page }) => {
  test.slow();
  const id = await transferenciaEnBorrador();
  await ingresarComo(page, "operaciones");
  await page.goto(`/inventario/transferencias/${id}`);
  await page.getByRole("link", { name: "Registrar guía hecha en SUNAT" }).click();
  await page.getByLabel("Serie").fill(`E${sufijo(3)}`);
  await page.getByLabel("Número", { exact: true }).fill("25");
  await llenarTraslado(page);
  await page.getByRole("button", { name: "Registrar guía" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText("Confirma que SUNAT");
  await page.getByRole("checkbox", { name: /SUNAT muestra esta guía/ }).check();
  await page.getByRole("button", { name: "Registrar guía" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Guía registrada");
  await page.getByRole("button", { name: "Enviar transferencia" }).click();
  await expect(page.getByTestId("estado-transferencia")).toContainText("En camino");
});

test("cada rol hace solo lo suyo, también por URL", async ({ page }) => {
  test.slow();
  const id = await transferenciaEnBorrador();
  const nueva = `/inventario/transferencias/${id}/guia/nueva`;
  const sunat = `/inventario/transferencias/${id}/guia/sunat`;
  const sinPermiso = page.getByTestId("sin-permiso");

  // La encargada de la tienda 1 solo emite lo que sale de su tienda; no registra guías de SUNAT.
  await ingresarComo(page, "encargada");
  for (const ruta of [nueva, sunat]) {
    await page.goto(ruta);
    await expect(sinPermiso).toBeVisible();
  }
  // El contador registra, pero no emite.
  await ingresarComo(page, "contador");
  await page.goto(nueva);
  await expect(sinPermiso).toBeVisible();
  await page.goto(sunat);
  await expect(page.getByTestId("ruta-guia")).toBeVisible();

  await ingresarComo(page, "vendedora");
  for (const ruta of [nueva, sunat, `/hojas/guia/${id}`]) {
    await page.goto(ruta);
    await expect(sinPermiso).toBeVisible();
  }
});

test("el contador registra la baja desde la lista de guías, sin abrir la transferencia", async ({
  page,
}) => {
  test.slow();
  const id = await transferenciaEnBorrador();
  await ingresarComo(page, "operaciones");
  await page.goto(`/inventario/transferencias/${id}`);
  await emitirGuiaPorPantalla(page);
  const constancia = await page
    .getByRole("link", { name: "Imprimir constancia" })
    .getAttribute("href");
  const guiaId = constancia?.split("/").at(-1) ?? "";

  await ingresarComo(page, "contador");
  await (await menu(page)).getByRole("link", { name: "Guías de remisión" }).click();
  await page.getByLabel("Estado").selectOption({ label: "Aceptadas" });
  await page.getByRole("button", { name: "Ver", exact: true }).click();
  await page.locator(`a[href="/inventario/guias/${guiaId}"]`).click();
  await expect(page.getByTestId("transferencia-de-guia")).toContainText("Borrador");
  await expect(page.getByTestId("transferencia-de-guia").getByRole("link")).toHaveCount(0);
  await expect(page.getByTestId("intento-guia")).toHaveCount(2);
  await page.getByText("Registrar baja").first().click();
  await page.getByLabel("Fecha de la baja en SUNAT").fill(hoyEnLima());
  await page.getByLabel("Motivo").fill("No se viajó");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Registrar baja" }).click();
  await expect(page.getByTestId("estado-guia")).toHaveAttribute("data-estado", "de_baja");

  await ingresarComo(page, "vendedora");
  await page.goto("/inventario/guias");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("vehículos y conductores: agregar, elegir al emitir y desactivar", async ({ page }) => {
  test.slow();
  const placa = `E${sufijo(5)}`;
  const apellido = `Prueba ${sufijo(6)}`;
  // Ocho cifras al azar: el documento es único en la lista.
  const documento = String(10_000_000 + Math.floor(Math.random() * 89_999_999));
  const id = await transferenciaEnBorrador();
  await ingresarComo(page, "operaciones");
  await page.goto("/maestros/traslados");
  await page.getByText("Agregar vehículo").first().click();
  await page.locator("#placa-nuevo").fill(placa);
  await page.getByRole("button", { name: "Agregar vehículo" }).click();
  await expect(page.getByTestId(`vehiculo-${placa}`)).toBeVisible();
  await page.getByText("Agregar conductor").first().click();
  await page.locator("#numeroDocumento-nuevo").fill(documento);
  await page.locator("#nombres-nuevo").fill("Ana");
  await page.locator("#apellidos-nuevo").fill(apellido);
  await page.locator("#licencia-nuevo").fill(`Q${documento}`);
  await page.getByRole("button", { name: "Agregar conductor" }).click();
  const conductor = page.getByTestId("conductor").filter({ hasText: apellido });
  await expect(conductor).toContainText(documento);

  await page.goto(`/inventario/transferencias/${id}/guia/nueva`);
  await page.getByRole("radio", { name: /Vehículo de la empresa/ }).check();
  await page.getByLabel("Vehículo de la lista").selectOption({ label: placa });
  await expect(page.getByLabel("Placa", { exact: true })).toHaveValue(placa);
  await page
    .getByLabel("Conductor", { exact: true })
    .selectOption({ label: `Ana ${apellido} · ${documento}` });
  await expect(page.getByLabel("Licencia de conducir")).toHaveCount(0);
  await page.getByLabel("Peso total (kg)").fill("3");
  await page.getByLabel("Bultos").fill("1");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Emitir guía" }).click();
  await expect(page.getByTestId("bloque-guia")).toContainText(`Ana ${apellido}`);

  // Al desactivarlo se borra su documento de la lista.
  await page.goto("/maestros/traslados");
  await conductor.locator("summary").click();
  page.once("dialog", (d) => void d.accept());
  await conductor.getByRole("button", { name: "Desactivar" }).click();
  await expect(conductor).toContainText("Desactivado");
  await expect(conductor).not.toContainText(documento);

  // La encargada los elige, pero no los administra.
  await ingresarComo(page, "encargada");
  await page.goto("/maestros/traslados");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

function hoyEnLima(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
}
