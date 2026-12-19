import { cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { crearProducto, ingresarComo, menu } from "./ayudas";

// docs/modulos/catalogo.md, sección 8: etiquetas para la Xprinter.

test.afterAll(async () => {
  await cerrarConexion();
});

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
  // El número de filas depende del formato del rollo (otra prueba lo cambia en paralelo).
  await expect(page.getByRole("heading", { level: 1 })).toContainText("4 etiquetas en");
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

  await (await menu(page)).getByRole("link", { name: "Etiquetas" }).click();
  await page.getByLabel("Nombre, código o código de barras").fill(barras ?? "");
  await page.getByLabel("Nombre, código o código de barras").press("Enter");
  await expect(page.getByTestId(`fila-etiqueta-${codigo}-M-AZU`)).toContainText("S/ 45.00");
  await expect(page.getByLabel("Nombre, código o código de barras")).toHaveValue("");
});

/** Llena el formato del rollo en Empresa y lo guarda. */
async function guardarFormato(
  page: Page,
  f: { ancho: string; alto: string; columnas: string; margen: string; separacion: string },
) {
  await page.goto("/maestros/empresa");
  await page.getByLabel("Ancho (mm)").fill(f.ancho);
  await page.getByLabel("Alto (mm)").fill(f.alto);
  await page.getByLabel("Columnas").selectOption(f.columnas);
  await page.getByLabel("Margen (mm)").fill(f.margen);
  await page.getByLabel("Separación (mm)").fill(f.separacion);
  await page.getByRole("button", { name: "Guardar formato" }).click();
}

test("rollo de dos columnas: formato en Empresa, fila de prueba e impresión por filas", async ({
  page,
}) => {
  await ingresarComo(page, "admin");

  await guardarFormato(page, {
    ancho: "19",
    alto: "38",
    columnas: "2",
    margen: "3",
    separacion: "4",
  });
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "El ancho de la etiqueta va de 20 a 110 mm.",
  );
  await guardarFormato(page, {
    ancho: "55",
    alto: "38",
    columnas: "2",
    margen: "3",
    separacion: "4",
  });
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "La fila mide 120 mm y la impresora acepta hasta 118 mm: revisa el ancho, las columnas, el margen y la separación.",
  );

  try {
    // El rollo de Aspire: 3 + 50 + 4 + 50 + 3 = 110 mm. La coma decimal también vale.
    await guardarFormato(page, {
      ancho: "50",
      alto: "38",
      columnas: "2",
      margen: "3,0",
      separacion: "4",
    });
    await expect(page.getByTestId("mensaje-ok")).toHaveText("Formato de las etiquetas guardado.");
    await page.reload();
    await expect(page.getByTestId("ancho-fila")).toContainText("110 mm");

    await page.goto("/etiquetas/prueba");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Fila de prueba: 2 × 50 × 38 mm (110 mm de ancho)",
    );
    await expect(page.getByTestId("fila-rollo")).toHaveCount(1);
    await expect(page.locator(".etiqueta.marco")).toHaveCount(2);

    // 3 etiquetas en 2 columnas: 2 filas y la última con un hueco.
    const codigo = await crearProducto(page, {
      tallas: ["S", "M", "L"],
      colores: ["Blanco"],
      precio: "29.90",
    });
    await page.getByRole("link", { name: "Imprimir etiquetas" }).click();
    await expect(page.locator('[data-testid^="fila-etiqueta-"]')).toHaveCount(3);
    await abrirVistaPrevia(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "3 etiquetas en 2 filas de 110 × 38 mm",
    );
    await expect(page.getByTestId("fila-rollo")).toHaveCount(2);
    await expect(page.getByTestId("fila-rollo").nth(1).locator(".etiqueta.vacia")).toHaveCount(1);
    await expect(page.getByTestId(`etiqueta-${codigo}-L-BLA`)).toHaveCount(1);
  } finally {
    // Las demás pruebas imprimen con el formato por defecto.
    await guardarFormato(page, {
      ancho: "50",
      alto: "25",
      columnas: "1",
      margen: "0",
      separacion: "0",
    });
    await expect(page.getByTestId("mensaje-ok")).toHaveText("Formato de las etiquetas guardado.");
  }
});

test("la encargada imprime; la vendedora y el contador no", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await expect((await menu(page)).getByRole("link", { name: "Etiquetas" })).toBeVisible();
  await page.goto("/catalogo/etiquetas");
  await expect(page.getByLabel("Nombre, código o código de barras")).toBeVisible();

  for (const quien of ["vendedora", "contador"] as const) {
    await page.context().clearCookies();
    await ingresarComo(page, quien);
    await expect((await menu(page)).getByRole("link", { name: "Etiquetas" })).toHaveCount(0);
    await page.goto("/catalogo/etiquetas");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
    await page.goto("/etiquetas/imprimir?s=00000000-0000-4000-8000-000000000000:1");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
