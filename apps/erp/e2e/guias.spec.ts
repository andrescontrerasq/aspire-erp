import {
  almacenesParaTransferir,
  cargarStockDePrueba,
  cerrarConexion,
  crearTransferencia,
  obtenerProducto,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, crearProductoConCore, ingresarComo, sufijo } from "./ayudas";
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

function hoyEnLima(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
}
