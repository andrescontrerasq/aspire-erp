// Número de serie en las pantallas (docs/modulos/garantias.md 4.3 y 4.6, entrega 10.5e): el admin
// activa la serie en el producto; la compra sin orden pide una serie por unidad; el ajuste y la
// transferencia mueven unidades por su serie.
import { aprobarAjuste, cerrarConexion, crearProveedor, liberarRecepcion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, crearProductoConCore, ingresarComo, rucAlAzar, sufijo } from "./ayudas";
import { llenarTraslado } from "./guias-ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

async function escanear(page: Page, etiqueta: string, series: readonly string[]) {
  const campo = page.getByLabel(etiqueta, { exact: true });
  for (const s of series) {
    await campo.fill(s);
    await campo.press("Enter");
  }
}

async function agregarSku(page: Page, codigoSku: string) {
  await page
    .getByRole("textbox", { name: /Agregar producto|Escanear lo recibido/ })
    .fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
}

test("serie de punta a punta: activar, comprar, ajustar y transferir por serie", async ({
  page,
}) => {
  test.slow();
  const { id, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Verde"],
    precio: "999.00",
  });
  const codigoSku = `${codigo}-M-VER`;
  const ruc = rucAlAzar();
  const razonSocial = `Tecnología ${sufijo(5)} S.A.C.`;
  await crearProveedor(
    await actorDe("admin"),
    { ruc, razonSocial, contacto: null, telefono: null, email: null, direccion: null },
    null,
  );
  const s = sufijo(6);
  const series = [`SN-${s}-1`, `SN-${s}-2`, `SN-${s}-3`];

  // 1. El admin activa la serie (sin stock no hay nada que registrar).
  await ingresarComo(page, "admin");
  await page.goto(`/catalogo/productos/${id}`);
  await expect(page.getByTestId("estado-serie")).toContainText("No controla");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Activar número de serie" }).click();
  await expect(page.getByTestId("estado-serie")).toContainText("Controla número de serie");
  await page.context().clearCookies();

  // 2. Compra sin orden: 3 unidades, una serie por unidad (en minúsculas: se guardan en mayúsculas).
  await ingresarComo(page, "compras");
  await page.goto("/compras/recepciones/nueva");
  await page
    .getByLabel("Proveedor", { exact: true })
    .selectOption({ label: `${razonSocial} · ${ruc}` });
  await page.getByLabel("Almacén donde entra").selectOption({ label: "CEN · Principal" });
  await agregarSku(page, codigoSku);
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("3");
  await page
    .getByLabel(`Precio escrito de ${codigoSku}`)
    .selectOption({ label: "Total de la línea" });
  await page.getByLabel(`Monto de ${codigoSku}`).fill("900.00");
  await escanear(page, `Series de ${codigoSku}`, [series[0] ?? "", series[1] ?? ""]);
  await expect(page.getByTestId(`series-Series de ${codigoSku}`)).toContainText("2 de 3 series");
  await page.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await escanear(page, `Series de ${codigoSku}`, [(series[2] ?? "").toLowerCase()]);
  await expect(page.getByTestId(`series-Series de ${codigoSku}`)).toContainText("3 de 3 series");
  await page.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByTestId("estado-recepcion")).toHaveText("Por liberar");
  const recepcionId = page.url().split("?")[0]?.split("/").pop() ?? "";
  await liberarRecepcion(await actorDe("operaciones"), recepcionId, null);
  await page.context().clearCookies();

  // 3. Merma de una unidad por su serie; la aprueba el admin.
  await ingresarComo(page, "operaciones");
  await page.goto("/inventario/ajustes/nuevo");
  await page.getByLabel("Almacén").selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Motivo").selectOption({ label: "Merma" });
  await agregarSku(page, codigoSku);
  await escanear(page, `Series de ${codigoSku}`, [series[2] ?? ""]);
  await page.getByRole("button", { name: "Crear ajuste" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Ajuste creado");
  const ajusteId = page.url().split("?")[0]?.split("/").pop() ?? "";
  await aprobarAjuste(await actorDe("admin"), ajusteId, null);

  // 4. Transferencia de una unidad a TDA1: sale con su serie y se recibe escaneándola.
  await page.goto("/inventario/transferencias/nueva");
  await page.getByLabel("Origen", { exact: true }).selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Destino", { exact: true }).selectOption({ label: "TDA1 · Principal" });
  await agregarSku(page, codigoSku);
  await page.getByRole("button", { name: "Crear transferencia" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Transferencia creada en borrador");
  const url = page.url().split("?")[0] ?? "";
  // La guía electrónica aún no lleva series (GUIA_CON_SERIE): se registra la hecha en SUNAT.
  await page.getByRole("link", { name: "Registrar guía hecha en SUNAT" }).click();
  await page.getByLabel("Serie").fill(`E${sufijo(3)}`);
  await page.getByLabel("Número", { exact: true }).fill("25");
  await llenarTraslado(page);
  await page.getByRole("checkbox", { name: /SUNAT muestra esta guía/ }).check();
  await page.getByRole("button", { name: "Registrar guía" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Guía registrada");
  // La serie que salió por merma ya no está en el central.
  await escanear(page, `Series de ${codigoSku}`, [series[2] ?? ""]);
  await page.getByRole("button", { name: "Enviar transferencia" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await page.getByRole("button", { name: `Quitar la serie ${series[2] ?? ""}` }).click();
  await escanear(page, `Series de ${codigoSku}`, [series[0] ?? ""]);
  await page.getByRole("button", { name: "Enviar transferencia" }).click();
  await expect(page.getByTestId("estado-transferencia")).toContainText("En camino");
  await page.context().clearCookies();

  await ingresarComo(page, "encargada");
  await page.goto(`${url}/recibir`);
  await agregarSku(page, codigoSku);
  await escanear(page, `Series de ${codigoSku}`, [series[0] ?? ""]);
  await page.getByRole("button", { name: "Confirmar recepción" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Recibida");
});
