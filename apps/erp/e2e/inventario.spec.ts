import { cargarStockDePrueba, cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { crearProducto, ingresarComo, menu } from "./ayudas";
import { USUARIOS_E2E } from "./preparar";

// docs/modulos/inventario.md, sección 9: stock, kardex y valorización.

test.afterAll(async () => {
  await cerrarConexion();
});

/** Producto nuevo con un SKU (M, Azul) y stock en el central y la tienda 1. */
async function productoConStock(page: Parameters<typeof crearProducto>[0]) {
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Azul"], precio: "49.90" });
  const codigoSku = `${codigo}-M-AZU`;
  for (const [codigoLocal, cantidad] of [
    ["CEN", 8],
    ["TDA1", 5],
  ] as const) {
    await cargarStockDePrueba({
      codigoSku,
      codigoLocal,
      cantidad,
      costo: "20.00",
      creadoPor: USUARIOS_E2E.operaciones.usuario,
      aprobadoPor: USUARIOS_E2E.admin.usuario,
    });
  }
  return codigoSku;
}

test("admin: stock por almacén, kardex con costos y valorización", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigoSku = await productoConStock(page);

  await (await menu(page)).getByRole("link", { name: "Stock", exact: true }).click();
  await page.getByLabel("Buscar").fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  const fila = page.getByTestId(`stock-${codigoSku}`);
  await expect(fila).toBeVisible();
  await expect(page.getByTestId(`stock-${codigoSku}-CEN`)).toHaveText("8");
  await expect(page.getByTestId(`stock-${codigoSku}-TDA1`)).toHaveText("5");
  await expect(fila.locator("td").last()).toHaveText("13");

  await page.getByRole("link", { name: `Kardex de ${codigoSku} en CEN: 8` }).click();
  await expect(page.getByText(`${codigoSku} en CEN · Principal`)).toBeVisible();
  const movimiento = page.getByTestId("movimiento");
  await expect(movimiento).toHaveCount(1);
  await expect(movimiento).toContainText("Inventario inicial");
  await expect(movimiento).toContainText("S/ 20.00");
  await expect(movimiento).toContainText("S/ 160.00");

  await (await menu(page)).getByRole("link", { name: "Valorización" }).click();
  await page.getByRole("link", { name: "Ver detalle de CEN · Principal" }).click();
  const detalle = page.getByTestId(`detalle-${codigoSku}`);
  await expect(detalle).toContainText("8");
  await expect(detalle).toContainText("S/ 160.00");
});

test("vendedora: ve el stock de todas las tiendas, sin costos ni valorización", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  const codigoSku = await productoConStock(page);
  await page.context().clearCookies();

  await ingresarComo(page, "vendedora");
  await expect((await menu(page)).getByRole("link", { name: "Valorización" })).toHaveCount(0);
  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`stock-${codigoSku}-CEN`)).toHaveText("8");

  // El código del SKU abre el kardex de su tienda.
  await page.getByRole("link", { name: codigoSku, exact: true }).click();
  await expect(page.getByText(`${codigoSku} en TDA1 · Principal`)).toBeVisible();
  await expect(page.getByTestId("movimiento")).toContainText("Inventario inicial");
  await expect(page.getByRole("columnheader", { name: "Costo unitario" })).toHaveCount(0);
  await expect(page.getByTestId("movimiento")).not.toContainText("S/");

  await page.goto("/inventario/valorizacion");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("contador: no ve stock ni kardex", async ({ page }) => {
  await ingresarComo(page, "contador");
  await expect((await menu(page)).getByRole("link", { name: "Stock", exact: true })).toHaveCount(0);
  await page.goto("/inventario/stock");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/inventario/kardex");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
