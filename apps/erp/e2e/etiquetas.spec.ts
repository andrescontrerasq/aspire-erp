import { expect, test, type Page } from "@playwright/test";
import { crearProducto, ingresarComo, menu } from "./ayudas";

// docs/modulos/catalogo.md, sección 8: etiquetas para la Xprinter.

/** Abre la vista de impresión en la misma pestaña (el botón la abre en otra). */
async function abrirVistaPrevia(page: Page) {
  const enlace = page.getByRole("link", { name: "Vista previa e imprimir" });
  const href = await enlace.getAttribute("href");
  expect(href).toMatch(/^\/etiquetas\/imprimir\?s=/);
  await page.goto(href ?? "");
}

test("desde la ficha: copias por SKU, nombre, talla, color, precio y código", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, {
    tallas: ["S", "M"],
    colores: ["Negro"],
    precio: "39.90",
  });

  await page.getByRole("link", { name: "Imprimir etiquetas" }).click();
  await expect(page).toHaveURL(/\/catalogo\/etiquetas\?producto=/);
  await expect(page.locator('[data-testid^="fila-etiqueta-"]')).toHaveCount(2);
  await page.getByLabel(`Copias de ${codigo}-S-NEG`).fill("3");
  await expect(page.getByTestId("total-etiquetas")).toHaveText("4 etiquetas");

  await abrirVistaPrevia(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("4 etiquetas de");
  await expect(page.getByTestId(`etiqueta-${codigo}-S-NEG`)).toHaveCount(3);
  const etiqueta = page.getByTestId(`etiqueta-${codigo}-M-NEG`);
  await expect(etiqueta).toContainText(`Camiseta ${codigo}`);
  await expect(etiqueta).toContainText("M · Negro");
  await expect(etiqueta).toContainText("S/ 39.90");
  await expect(etiqueta.locator("svg")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Imprimir" })).toBeVisible();
});

test("un SKU sin precio no se imprime y se avisa por qué", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["L"], colores: ["Rojo"] });
  await page.getByRole("link", { name: "Imprimir etiquetas" }).click();
  await expect(page.getByTestId(`fila-etiqueta-${codigo}-L-ROJ`)).toContainText("sin precio");

  await abrirVistaPrevia(page);
  await expect(page.getByTestId("etiquetas-omitidas")).toHaveText(
    `No se imprime: ${codigo}-L-ROJ no tiene precio: ponlo en Precios.`,
  );
  await expect(page.locator('[data-testid^="etiqueta-"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Imprimir" })).toHaveCount(0);
});

test("escanear el código de barras agrega el SKU a la lista", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Azul"], precio: "45" });
  const barras = (await page.getByTestId(`sku-${codigo}-M-AZU`).textContent())?.match(
    /29\d{11}/,
  )?.[0];
  expect(barras).toBeDefined();

  await menu(page).getByRole("link", { name: "Etiquetas" }).click();
  await page.getByLabel("Nombre, código o código de barras").fill(barras ?? "");
  await page.getByLabel("Nombre, código o código de barras").press("Enter");
  await expect(page.getByTestId(`fila-etiqueta-${codigo}-M-AZU`)).toContainText("S/ 45.00");
  await expect(page.getByLabel("Nombre, código o código de barras")).toHaveValue("");
});

test("el admin cambia el tamaño del rollo y la etiqueta de prueba lo usa", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/maestros/empresa");
  const ancho = page.getByLabel("Ancho (mm)");
  const alto = page.getByLabel("Alto (mm)");
  const guardar = page.getByRole("button", { name: "Guardar tamaño" });

  await ancho.fill("19");
  await guardar.click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "El ancho de la etiqueta va de 20 a 110 mm.",
  );

  try {
    await ancho.fill("60");
    await alto.fill("30");
    await guardar.click();
    await expect(page.getByTestId("mensaje-ok")).toHaveText("Tamaño de la etiqueta guardado.");
    await page.goto("/etiquetas/prueba");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Etiqueta de prueba de 60 × 30 mm",
    );
    await expect(page.locator(".etiqueta.marco")).toHaveCount(1);
  } finally {
    // Las demás pruebas imprimen con el tamaño por defecto.
    await page.goto("/maestros/empresa");
    await page.getByLabel("Ancho (mm)").fill("50");
    await page.getByLabel("Alto (mm)").fill("25");
    await page.getByRole("button", { name: "Guardar tamaño" }).click();
    await expect(page.getByTestId("mensaje-ok")).toHaveText("Tamaño de la etiqueta guardado.");
  }
});

test("la encargada imprime; la vendedora y el contador no", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await expect(menu(page).getByRole("link", { name: "Etiquetas" })).toBeVisible();
  await page.goto("/catalogo/etiquetas");
  await expect(page.getByLabel("Nombre, código o código de barras")).toBeVisible();

  for (const quien of ["vendedora", "contador"] as const) {
    await page.context().clearCookies();
    await ingresarComo(page, quien);
    await expect(menu(page).getByRole("link", { name: "Etiquetas" })).toHaveCount(0);
    await page.goto("/catalogo/etiquetas");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
    await page.goto("/etiquetas/imprimir?s=00000000-0000-4000-8000-000000000000:1");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
