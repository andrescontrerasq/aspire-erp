// Bolsas plásticas en la caja (docs/modulos/bolsas.md, entrega B3): el admin marca el producto, la
// vendedora la agrega con su botón, el ticket muestra el ICBPER y el contador ve el mes.
import { cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import {
  cajaConTurno,
  esperarTicketDe80mm,
  ingresarComo,
  menu,
  productoParaVender,
} from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const mesDeHoy = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date()).slice(0, 7);

test("se marca la bolsa, se vende con su impuesto y sale en el ticket y el reporte", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const polo = await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 5 });
  // Costo S/ 0.10: bajo su precio sin IGV (S/ 0.17), no pide aprobación.
  const bolsa = await productoParaVender({
    tallas: ["S", "M"],
    precio: "0.20",
    stock: 5,
    costo: "0.10",
  });
  const skuPolo = polo.skus.M;
  const skuBolsa = bolsa.skus.M;
  if (!skuPolo || !skuBolsa) throw new Error("Faltan los SKUs.");

  await ingresarComo(page, "admin");
  await page.goto(`/catalogo/productos/${bolsa.id}`);
  await expect(page.getByTestId("estado-icbper")).toContainText("No es una bolsa plástica");
  await page.getByRole("button", { name: "Marcar «paga ICBPER»" }).click();
  await expect(page.getByTestId("estado-icbper")).toContainText("Paga ICBPER");
  // Una bolsa no se publica en la web.
  await page.getByRole("button", { name: "Publicar en la web" }).click();
  await expect(page.getByText("Una bolsa plástica solo se vende en la caja")).toBeVisible();

  await cajaConTurno(page);
  await ingresarComo(page, "vendedora");
  await page.goto("/caja/vender");
  const lector = page.getByTestId("lector");
  await lector.fill(skuPolo.codigoBarras);
  await lector.press("Enter");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 59.90");
  await expect(page.getByTestId("icbper-venta")).toHaveCount(0);

  // Dos tamaños: el botón los muestra para elegir (con uno solo, lo agrega directo).
  await page.getByRole("button", { name: "+ Bolsa plástica" }).click();
  await page.getByTestId(`resultado-${skuBolsa.codigoSku}`).click();
  const linea = page.getByTestId(`linea-${skuBolsa.codigoSku}`);
  await expect(linea.getByTestId("icbper-linea")).toHaveText("+ ICBPER S/ 0.50");
  await expect(linea.getByTestId("total-linea")).toHaveText("S/ 0.70");
  await expect(linea.getByTestId("descuento-linea")).toBeDisabled();
  await expect(page.getByTestId("icbper-venta")).toHaveText("S/ 0.50");
  await expect(page.getByTestId("total-venta")).toHaveText("S/ 60.60");

  // El descuento sobre el total parte de lo que paga el cliente, con el impuesto.
  await page.keyboard.press("F6");
  await expect(page.getByTestId("dialogo-descuento-total")).toContainText(
    "Sin descuento: S/ 60.60.",
  );
  await page.getByRole("button", { name: "Volver" }).click();

  await page.keyboard.press("F4");
  const cobro = page.getByTestId("cobro");
  await expect(cobro.getByTestId("cobro-total")).toHaveText("S/ 60.60");
  await cobro.getByLabel("Recibido (S/)").fill("100");
  await cobro.getByRole("button", { name: "Confirmar cobro" }).click();

  await expect(page).toHaveURL(/\/hojas\/ticket\/[0-9a-f-]+\?imprimir=1$/);
  const ticket = page.getByTestId("ticket");
  await expect(ticket.getByTestId("ticket-linea-icbper")).toHaveText("Incluye ICBPER S/ 0.50");
  await expect(ticket.getByTestId("ticket-icbper")).toContainText("ICBPER (1 bolsa)");
  await expect(ticket.getByTestId("ticket-icbper")).toContainText("S/ 0.50");
  await expect(ticket.getByTestId("ticket-total")).toContainText("S/ 60.60");
  await esperarTicketDe80mm(page);

  // El contador ve el mes, sin costos, y baja el Excel.
  await ingresarComo(page, "contador");
  await (await menu(page)).getByRole("link", { name: "Bolsas (ICBPER)" }).click();
  await expect(page.getByRole("heading", { name: "Bolsas (ICBPER)", level: 1 })).toBeVisible();
  await page.goto(`/analisis/bolsas?mes=${mesDeHoy()}`);
  await expect(page.getByTestId("mes-en-curso")).toBeVisible();
  await expect(page.getByTestId("tabla-bolsas")).toContainText("TDA1");
  await expect(page.getByTestId("margen-bolsas")).toHaveCount(0);
  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toBe(`bolsas-icbper-${mesDeHoy()}.xlsx`);
});

test("la vendedora no ve el reporte de bolsas", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await page.goto("/analisis/bolsas");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
