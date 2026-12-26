import { cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { ingresarComo, menu, prepararCompra, registrarCompraSinOrden } from "./ayudas";

// docs/modulos/compras.md, secciones 7 y 8: la factura del proveedor se registra como el papel,
// ligada a sus recepciones; no mueve stock ni corrige el kardex, y las diferencias de costo solo
// se reportan. El contador la ve con sus montos, sin líneas por SKU ni costos.

test.afterAll(async () => {
  await cerrarConexion();
});

test("compra sin orden con factura registrada: el contador la ve sin costos por SKU", async ({
  page,
}) => {
  test.slow();
  const { codigoSku, proveedor } = await prepararCompra();

  // 10 unidades por S/ 800.00 con factura (S/ 67.7966 sin IGV), liberada por operaciones.
  await ingresarComo(page, "compras");
  const { id: recepcionId, numero } = await registrarCompraSinOrden(page, {
    proveedor,
    codigoSku,
    cantidad: 10,
    total: "800.00",
  });
  await page.context().clearCookies();
  await ingresarComo(page, "operaciones");
  await page.goto(`/compras/recepciones/${recepcionId}`);
  await page.getByRole("button", { name: "Liberar", exact: true }).click();
  await expect(page.getByTestId("estado-recepcion")).toHaveText("En stock");
  await page.context().clearCookies();

  // La factura llegó a S/ 812.00 por los productos y S/ 20.00 de flete.
  await ingresarComo(page, "compras");
  await page.goto(`/compras/recepciones/${recepcionId}`);
  await page.getByRole("link", { name: "Registrar factura" }).click();
  await expect(page.getByRole("heading", { name: "3. La factura como en el papel" })).toBeVisible();
  await expect(page.getByLabel("Documento")).toHaveValue("01");
  await expect(page.getByLabel(`Cantidad de ${codigoSku}`)).toHaveValue("10");
  await expect(page.getByLabel(`Monto de ${codigoSku}`)).toHaveValue("800.00");
  await page.getByLabel("Serie").fill("F001");
  await page.getByLabel("Número").fill("4521");
  await page.getByLabel(`Monto de ${codigoSku}`).fill("812.00");
  await page.getByRole("button", { name: "Agregar gasto (flete, embalaje)" }).click();
  await page.getByLabel("Descripción del gasto 1").fill("Flete a Gamarra");
  await page.getByLabel("Monto del gasto 1").fill("20.00");
  await page.getByLabel("Total impreso en la factura").fill("835.00");
  await expect(page.getByTestId("suma-lineas")).toHaveText("S/ 832.00");
  await expect(page.getByTestId("cuadre")).toContainText("no coincide");
  await page.getByLabel("Total impreso en la factura").fill("832.00");
  await expect(page.getByTestId("cuadre")).toHaveText("Cuadra con el total impreso.");
  await page.getByRole("button", { name: "Registrar factura" }).click();

  await expect(page.getByTestId("mensaje-ok")).toHaveText("Factura registrada.");
  await expect(page.getByTestId("estado-factura")).toHaveText("Registrada");
  await expect(page.getByTestId("total-factura")).toHaveText("S/ 832.00");
  await expect(page.getByTestId("linea-gasto")).toContainText("Flete a Gamarra");
  // Facturado a más que lo recibido: solo se avisa.
  await expect(page.getByTestId("diferencias")).toContainText(
    "recibido a S/ 67.7966, facturado a S/ 68.8136",
  );
  const facturaUrl = page.url().split("?")[0] ?? "";

  // El kardex no cambia: el último costo sigue siendo el de la recepción.
  await (await menu(page)).getByRole("link", { name: "Diferencias de costo" }).click();
  await expect(page.getByTestId(`diferencia-${codigoSku}`)).toContainText("S/ 68.8136");
  await page.goto(`/compras/ultimo-costo?buscar=${codigoSku}`);
  await expect(page.getByTestId(`ultimo-costo-${codigoSku}`)).toContainText("S/ 67.7966");
  await page.goto(`/compras/recepciones/${recepcionId}`);
  await expect(page.getByRole("link", { name: "Factura F001-4521" })).toBeVisible();
  await page.context().clearCookies();

  // El contador: el documento y sus totales, sin líneas por SKU, diferencias ni último costo.
  await ingresarComo(page, "contador");
  await (await menu(page)).getByRole("link", { name: "Facturas de proveedor" }).click();
  await expect((await menu(page)).getByRole("link", { name: "Diferencias de costo" })).toHaveCount(
    0,
  );
  await expect((await menu(page)).getByRole("link", { name: "Último costo" })).toHaveCount(0);
  const fila = page.getByTestId("factura-F001-4521").filter({ hasText: proveedor.split(" · ")[0] });
  await expect(fila).toContainText("S/ 832.00");
  await fila.getByRole("link", { name: "Factura F001-4521" }).click();
  await expect(page.getByTestId("total-factura")).toHaveText("S/ 832.00");
  await expect(page.getByTestId("sin-lineas")).toBeVisible();
  await expect(page.getByTestId(`linea-${codigoSku}`)).toHaveCount(0);
  await expect(page.getByTestId("gastos")).toContainText("Flete a Gamarra");
  await expect(page.getByText("Diferencias con lo recibido")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Anular factura" })).toHaveCount(0);
  for (const ruta of ["/compras/diferencias", "/compras/ultimo-costo", "/compras/facturas/nueva"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
  await page.context().clearCookies();

  // Mal digitada: compras la anula con motivo y la recepción vuelve a quedar sin factura.
  await ingresarComo(page, "compras");
  await page.goto(facturaUrl);
  await page.getByRole("button", { name: "Anular factura" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText("motivo");
  await page.getByLabel("Motivo de la anulación").fill("Número mal digitado");
  await page.getByRole("button", { name: "Anular factura" }).click();
  await expect(page.getByTestId("estado-factura")).toHaveText("Anulada");
  await expect(page.getByRole("button", { name: "Anular factura" })).toHaveCount(0);
  await page.goto(`/compras/recepciones/${recepcionId}`);
  await expect(page.getByText("(anulada)")).toBeVisible();
  await page.goto("/compras/recepciones?sinFactura=1");
  await expect(page.getByTestId(`recepcion-${numero}`)).toContainText("Sin registrar");
});

test("la encargada no ve facturas de proveedor ni consultas de costo, ni por URL", async ({
  page,
}) => {
  await ingresarComo(page, "encargada");
  for (const enlace of ["Facturas de proveedor", "Diferencias de costo", "Último costo"]) {
    await expect((await menu(page)).getByRole("link", { name: enlace })).toHaveCount(0);
  }
  for (const ruta of [
    "/compras/facturas",
    "/compras/facturas/nueva",
    "/compras/diferencias",
    "/compras/ultimo-costo",
  ]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
