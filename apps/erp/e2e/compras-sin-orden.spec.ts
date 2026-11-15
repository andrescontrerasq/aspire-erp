import { expect, test, type Page } from "@playwright/test";
import { ingresarComo, menu, prepararCompra } from "./ayudas";

// docs/modulos/compras.md, sección 6: la compra sin orden no entra al stock hasta su última
// liberación; si se rechaza, no entra. Los montos asumen el límite vigente de S/ 1,000 (seed).

/** Registra la compra sin orden con una línea. Devuelve su número y su id. */
async function registrarCompraSinOrden(
  page: Page,
  datos: { proveedor: string; codigoSku: string; cantidad: number; total: string },
) {
  await page.goto("/compras/recepciones");
  await page.getByRole("link", { name: "Compra sin orden" }).click();
  await expect(page.getByRole("heading", { name: "Compra sin orden" })).toBeVisible();
  await page.getByLabel("Proveedor", { exact: true }).selectOption({ label: datos.proveedor });
  await page.getByLabel("Almacén donde entra").selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Guía o comprobante del proveedor (opcional)").fill("F001-8890");
  await page.getByRole("textbox", { name: "Agregar producto" }).fill(datos.codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${datos.codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${datos.codigoSku}`).fill(String(datos.cantidad));
  await page
    .getByLabel(`Precio escrito de ${datos.codigoSku}`)
    .selectOption({ label: "Total de la línea" });
  await page.getByLabel(`Monto de ${datos.codigoSku}`).fill(datos.total);
  await expect(page.getByTestId("total-orden")).toBeVisible();
  await page.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByTestId("estado-recepcion")).toHaveText("Por liberar");
  const titulo = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const numero = /Recepción (\S+)/.exec(titulo)?.[1];
  if (!numero) throw new Error(`No se encontró el número de la recepción en «${titulo}».`);
  const id = page.url().split("?")[0]?.split("/").pop() ?? "";
  return { numero, id };
}

async function stockEnCentral(page: Page, codigoSku: string) {
  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  return page.getByTestId(`stock-${codigoSku}-CEN`);
}

/** Sin movimientos, el SKU no aparece entre los que tienen stock. */
async function sinStock(page: Page, codigoSku: string) {
  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByText("No hay SKUs con stock con esos filtros.")).toBeVisible();
}

test("compra sin orden de S/ 800: no hay stock hasta que operaciones la libera", async ({
  page,
}) => {
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra(page);

  // 10 unidades por S/ 800.00 con factura: S/ 67.796610 sin IGV por unidad.
  await ingresarComo(page, "compras");
  const { numero, id } = await registrarCompraSinOrden(page, {
    proveedor,
    codigoSku,
    cantidad: 10,
    total: "800.00",
  });
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Compra registrada. Necesita 1 liberación y no entra al stock hasta tenerla.",
  );
  await expect(page.getByTestId("total-recepcion")).toHaveText("S/ 800.00");
  // Quien la compró no la libera.
  await expect(page.getByRole("button", { name: "Liberar", exact: true })).toHaveCount(0);
  await sinStock(page, codigoSku);
  await page.context().clearCookies();

  // El contador la ve con sus montos, sin las líneas por SKU (son costos).
  await ingresarComo(page, "contador");
  await page.goto(`/compras/recepciones/${id}`);
  await expect(page.getByTestId("total-recepcion")).toHaveText("S/ 800.00");
  await expect(page.getByTestId("sin-lineas")).toBeVisible();
  await expect(page.getByTestId(`linea-${codigoSku}`)).toHaveCount(0);
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await menu(page).getByRole("link", { name: "Por liberar" }).click();
  const fila = page.getByTestId(`por-liberar-${numero}`);
  await expect(fila).toContainText("Compra sin orden");
  await fila.getByRole("link", { name: numero }).click();
  await expect(
    page.getByText("Es la última: al liberar, la mercadería entra al stock."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Liberar", exact: true }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Liberada. La mercadería entró al stock.",
  );
  await expect(page.getByTestId("estado-recepcion")).toHaveText("En stock");
  await expect(page.getByTestId("historial-liberaciones")).toContainText("nivel 1");
  await expect(page.getByRole("link", { name: "Imprimir etiquetas" })).toBeVisible();

  // Entra al costo de la compra.
  await expect(await stockEnCentral(page, codigoSku)).toHaveText("10");
  await page.getByRole("link", { name: `Kardex de ${codigoSku} en CEN: 10` }).click();
  const movimiento = page.getByTestId("movimiento");
  await expect(movimiento).toHaveCount(1);
  await expect(movimiento).toContainText("Compra");
  await expect(movimiento).toContainText("S/ 67.7966");
});

test("compra sin orden rechazada: no entra al stock", async ({ page }) => {
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra(page);
  await ingresarComo(page, "compras");
  const { numero } = await registrarCompraSinOrden(page, {
    proveedor,
    codigoSku,
    cantidad: 4,
    total: "200.00",
  });
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await page.goto("/compras/por-liberar");
  await page.getByTestId(`por-liberar-${numero}`).getByRole("link", { name: numero }).click();
  await page.getByLabel("Motivo del rechazo").fill("Precio fuera de lo conversado");
  await page.getByRole("button", { name: "Rechazar" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Compra rechazada. No entra al stock.");
  await expect(page.getByTestId("estado-recepcion")).toHaveText("Rechazada");
  await expect(page.getByTestId("historial-liberaciones")).toContainText(
    "Motivo: Precio fuera de lo conversado",
  );
  await sinStock(page, codigoSku);

  // Ya no espera liberación, y la lista la filtra por estado.
  await page.goto("/compras/por-liberar");
  await expect(page.getByTestId(`por-liberar-${numero}`)).toHaveCount(0);
  await page.goto("/compras/recepciones?estado=rechazada");
  await expect(page.getByTestId(`recepcion-${numero}`)).toContainText("Rechazada");
});

test("la encargada no ve recepciones ni registra compras sin orden, ni por URL", async ({
  page,
}) => {
  await ingresarComo(page, "encargada");
  await expect(menu(page).getByRole("link", { name: "Recepciones" })).toHaveCount(0);
  for (const ruta of ["/compras/recepciones", "/compras/recepciones/nueva"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
