// Reportes de Análisis (docs/modulos/analisis.md, secciones 4 a 7): cada uno abre con sus
// filtros, descarga su Excel y respeta quién ve costos.
import { expect, test } from "@playwright/test";
import { ingresarComo, menu } from "./ayudas";

test("el gerente ve el margen real por marca y descarga su Excel", async ({ page }) => {
  await ingresarComo(page, "gerente");
  await (await menu(page)).getByRole("link", { name: "Margen real" }).click();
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
  await (await menu(page)).getByRole("link", { name: "Curva de tallas" }).click();
  await expect(page.getByTestId("tallas-agotadas")).toBeVisible();
  await expect(page.getByTestId("dinero-tallas-lentas")).toHaveCount(0);

  await ingresarComo(page, "compras");
  await expect((await menu(page)).getByRole("link", { name: "Curva de tallas" })).toHaveCount(0);
  await expect((await menu(page)).getByRole("link", { name: "Stock parado" })).toBeVisible();
  await page.goto("/analisis/curva-tallas");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();

  await ingresarComo(page, "vendedora");
  await page.goto("/analisis/margen");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("rotación: el gerente filtra por canal y descarga el Excel; la encargada no la ve", async ({
  page,
}) => {
  await ingresarComo(page, "gerente");
  await (await menu(page)).getByRole("link", { name: "Rotación" }).click();
  await expect(page.getByRole("heading", { name: "Rotación", level: 1 })).toBeVisible();
  await expect(page.getByTestId("gmroi-total")).toBeVisible();
  await page.getByLabel("Canal").selectOption("caja");
  await page.getByLabel("Ver por").selectOption("marca");
  await page.getByRole("button", { name: "Ver" }).click();
  await expect(page).toHaveURL(/canal=caja/);
  await expect(page.getByTestId("tabla-rotacion")).toContainText("Marca");

  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^rotacion-.*\.xlsx$/);

  await ingresarComo(page, "encargada");
  await expect((await menu(page)).getByRole("link", { name: "Rotación" })).toHaveCount(0);
  await page.goto("/analisis/rotacion");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("ABC: la encargada lo ve por SKU, sin costos; el contador sin existencia", async ({
  page,
}) => {
  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "ABC de productos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "ABC", level: 1 })).toBeVisible();
  await expect(page.getByTestId("abc-A")).toBeVisible();
  await expect(page.getByTestId("abc-sin_ventas")).toBeVisible();
  await page.getByLabel("Ver por").selectOption("sku");
  await page.getByRole("button", { name: "Ver" }).click();
  await expect(page).toHaveURL(/nivel=sku/);
  await expect(page.getByRole("columnheader", { name: "Costo" })).toHaveCount(0);

  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^abc-.*\.xlsx$/);

  await ingresarComo(page, "contador");
  await page.goto("/analisis/abc");
  await expect(page.getByTestId("tabla-abc")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Existencia" })).toHaveCount(0);
});

test("stock parado: el admin ve la comparación con hace N días", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/analisis/stock-parado?dias=90");
  await expect(page.getByTestId("parado-comparado")).toContainText("Al cierre del");
});

test("personalización: el gerente ve pedidos, talleres y pendientes y baja el Excel; la encargada no", async ({
  page,
}) => {
  await ingresarComo(page, "gerente");
  await (await menu(page)).getByRole("link", { name: "Margen de personalización" }).click();
  await expect(page.getByRole("heading", { name: "Personalización", level: 1 })).toBeVisible();
  await expect(page.getByTestId("tabla-pz-meses")).toContainText("Total");
  await expect(page.getByTestId("tabla-pz-talleres")).toBeVisible();
  await expect(page.getByTestId("pz-margen")).toBeVisible();

  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^personalizacion-.*\.xlsx$/);

  await ingresarComo(page, "encargada");
  await page.goto("/analisis/personalizacion");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("venta por persona: el gerente ve franjas y personas y baja el Excel; la encargada no", async ({
  page,
}) => {
  await ingresarComo(page, "gerente");
  await (await menu(page)).getByRole("link", { name: "Venta por persona" }).click();
  await expect(page.getByRole("heading", { name: "Venta por persona", level: 1 })).toBeVisible();
  await expect(page.getByTestId("ps-venta")).toBeVisible();
  await expect(page.getByTestId("tabla-ps-mas")).toBeVisible();
  await expect(page.getByTestId("tabla-ps-personas")).toBeVisible();
  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^personal-.*\.xlsx$/);

  await ingresarComo(page, "encargada");
  await expect((await menu(page)).getByRole("link", { name: "Venta por persona" })).toHaveCount(0);
  await page.goto("/analisis/personal");
  await expect(page.getByTestId("ps-venta")).toHaveCount(0);
});
