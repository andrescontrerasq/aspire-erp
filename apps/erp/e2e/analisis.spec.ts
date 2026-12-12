// Reportes de Análisis (docs/modulos/analisis.md, secciones 4 a 7): cada uno abre con sus
// filtros, descarga su Excel y respeta quién ve costos.
import { expect, test } from "@playwright/test";
import { ingresarComo, menu } from "./ayudas";

test("el gerente ve el margen real por marca y descarga su Excel", async ({ page }) => {
  await ingresarComo(page, "gerente");
  await menu(page).getByRole("link", { name: "Margen real" }).click();
  await expect(page.getByRole("heading", { name: "Margen real", level: 1 })).toBeVisible();
  await page.getByLabel("Ver por").selectOption("marca");
  await page.getByRole("button", { name: "Ver" }).click();
  await expect(page).toHaveURL(/agrupar=marca/);
  await expect(page.getByTestId("tabla-margen")).toContainText("Marca");
  await expect(page.getByTestId("margen-total")).toBeVisible();

  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^margen-.*\.xlsx$/);
});

test("stock parado: el admin ve el dinero; la encargada, solo unidades de su tienda", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  await page.goto("/analisis/stock-parado?dias=60");
  await expect(page.getByTestId("valor-parado")).toBeVisible();
  await expect(page.getByLabel("Sin venta en")).toHaveValue("60");

  await ingresarComo(page, "encargada");
  await page.goto("/analisis/stock-parado");
  await expect(page.getByTestId("unidades-paradas")).toBeVisible();
  await expect(page.getByTestId("valor-parado")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Valor" })).toHaveCount(0);
  await expect(page.getByLabel("Tienda")).toHaveCount(0);
});

test("curva de tallas: la ve la encargada; compras y la vendedora no", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await menu(page).getByRole("link", { name: "Curva de tallas" }).click();
  await expect(page.getByTestId("tallas-agotadas")).toBeVisible();
  await expect(page.getByTestId("dinero-tallas-lentas")).toHaveCount(0);

  await ingresarComo(page, "compras");
  await expect(menu(page).getByRole("link", { name: "Curva de tallas" })).toHaveCount(0);
  await expect(menu(page).getByRole("link", { name: "Stock parado" })).toBeVisible();
  await page.goto("/analisis/curva-tallas");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();

  await ingresarComo(page, "vendedora");
  await page.goto("/analisis/margen");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
