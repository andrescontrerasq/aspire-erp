import { cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { crearProductoConCore, ingresarComo } from "./ayudas";

// Buscador general (revisión de diseño D5, 2026-12-19).

test.afterAll(async () => {
  await cerrarConexion();
});

test("el buscador lleva a una pantalla del menú y encuentra un producto por su código", async ({
  page,
}) => {
  const { id, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Azul"],
    precio: "49.90",
  });
  await ingresarComo(page, "admin");

  const buscador = page.getByRole("search").getByLabel("Búsqueda general");
  await buscador.fill("valorizacion");
  await page.getByRole("link", { name: /^Valorización/ }).click();
  await expect(page).toHaveURL(/\/inventario\/valorizacion/);

  await buscador.fill(codigo);
  await buscador.press("Enter");
  await expect(page).toHaveURL(/\/buscar\?q=/);
  const productos = page.getByRole("region", { name: "Productos encontrados" });
  await productos.getByRole("link", { name: new RegExp(codigo) }).click();
  await expect(page).toHaveURL(new RegExp(`/catalogo/productos/${id}`));
});

test("en el celular el buscador está en el menú", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ingresarComo(page, "vendedora");
  await page.getByRole("button", { name: "Menú" }).click();
  const buscador = page.getByRole("dialog", { name: "Menú" }).getByLabel("Búsqueda general");
  await buscador.fill("zzzz-nada");
  await buscador.press("Enter");
  await expect(page.getByText("No encontramos nada con «zzzz-nada»")).toBeVisible();
});
