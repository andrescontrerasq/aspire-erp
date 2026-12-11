import { expect, test, type Page } from "@playwright/test";
import readXlsxFile from "read-excel-file/node";
import writeExcelFile from "write-excel-file/node";
import { ingresarComo, sufijo } from "./ayudas";

// docs/modulos/catalogo.md, sección 7: carga por Excel.

const ENCABEZADOS = [
  "Código de producto",
  "Nombre",
  "Categoría",
  "Marca",
  "Grupo de tallas",
  "Talla",
  "Color",
  "Código de barras",
  "Precio",
  "Desde 2",
  "Precio 2",
  "Desde 3",
  "Precio 3",
];

type Fila = (string | number | null)[];

async function excel(filas: Fila[], encabezados = ENCABEZADOS): Promise<Buffer> {
  return writeExcelFile(
    [encabezados, ...filas].map((f) => f.map((v) => (v === null ? null : { value: v }))),
    { sheet: "Productos" },
  ).toBuffer();
}

async function subir(page: Page, filas: Fila[], encabezados = ENCABEZADOS) {
  await page.getByLabel("Archivo .xlsx").setInputFiles({
    name: "productos.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await excel(filas, encabezados),
  });
  await page.getByRole("button", { name: "Ver vista previa" }).click();
}

/** Polera de ropa con tallas S, M y L en negro; la fila de la L se puede romper. */
function polera(codigo: string, tallaL = "L"): Fila[] {
  const base = [codigo, `Polera ${codigo}`, "Fútbol > Camisetas", "Marca Demo", "Ropa"];
  return [
    [...base, "S", "Negro", null, "49,90", 6, 45, 12, 42],
    [...base, "M", "Negro", null, 49.9, 6, 45, 12, 42],
    [...base, tallaL, "Negro", null, "49.90", 6, 45, 12, 42],
  ];
}

test("un Excel con un error no carga nada; corregido, carga todo", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/productos");
  await page.getByRole("link", { name: "Importar desde Excel" }).click();
  await expect(page).toHaveURL(/\/catalogo\/productos\/importar$/);

  const codigo = `E2E${sufijo(5)}`;

  // Con un error: se ve la fila que falla, no se puede confirmar y no se crea nada.
  await subir(page, polera(codigo, "XXXL"));
  await expect(page.getByTestId("errores-importacion")).toHaveText(
    "Fila 4: La talla XXXL no existe en el grupo Ropa.",
  );
  await expect(page.getByRole("button", { name: /Confirmar e importar/ })).toHaveCount(0);
  await page.goto(`/catalogo/productos?texto=${codigo}`);
  await expect(page.getByTestId(`producto-${codigo}`)).toHaveCount(0);

  // Corregido: vista previa sin errores y carga de los tres SKUs.
  await page.goto("/catalogo/productos/importar");
  await subir(page, polera(codigo));
  await expect(page.getByTestId("resumen-importacion")).toHaveText(
    "1 producto nuevo · 3 SKUs por crear · 0 omitidos · 0 errores",
  );
  await expect(page.getByTestId(`importar-${codigo}-M-NEG`)).toContainText(
    "S/ 49.90 · 6+: S/ 45.00 · 12+: S/ 42.00",
  );
  await page.getByRole("button", { name: "Confirmar e importar 3 SKUs" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Listo: 1 producto nuevo y 3 SKUs creados.",
  );

  await page.goto(`/catalogo/productos?texto=${codigo}`);
  await page.getByTestId(`producto-${codigo}`).getByRole("link").first().click();
  await expect(page.locator('[data-testid^="sku-"]')).toHaveCount(3);
  const skuM = page.getByTestId(`sku-${codigo}-M-NEG`);
  await expect(skuM).toContainText("S/ 49.90");
  await expect(skuM).toContainText(/29\d{11}/);

  // El mismo archivo con un color nuevo: lo existente se omite, el SKU nuevo se agrega.
  await page.goto("/catalogo/productos/importar");
  const conRojo = [
    ...polera(codigo),
    [
      codigo,
      `Polera ${codigo}`,
      "Fútbol > Camisetas",
      "Marca Demo",
      "Ropa",
      "M",
      "Rojo",
      null,
      49.9,
      null,
      null,
      null,
      null,
    ],
  ];
  await subir(page, conRojo);
  await expect(page.getByTestId("resumen-importacion")).toHaveText(
    "0 productos nuevos · 1 SKU por crear · 3 omitidos · 0 errores",
  );
  await page.getByRole("button", { name: "Confirmar e importar 1 SKU" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Listo: 0 productos nuevos y 1 SKU creado; 3 filas omitidas porque ya existían.",
  );
});

test("con «Publicar» = Sí, el producto nuevo queda publicado en la web", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/productos/importar");
  const codigo = `E2E${sufijo(5)}`;

  await subir(
    page,
    polera(codigo).map((f) => [...f, "Sí"]),
    [...ENCABEZADOS, "Publicar"],
  );
  await expect(page.getByTestId("resumen-importacion")).toHaveText(
    "1 producto nuevo · 1 se publica en la web · 3 SKUs por crear · 0 omitidos · 0 errores",
  );
  await expect(page.getByTestId(`importar-${codigo}-M-NEG`)).toContainText("se publica en la web");
  await page.getByRole("button", { name: "Confirmar e importar 3 SKUs" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Listo: 1 producto nuevo y 3 SKUs creados.",
  );

  await page.goto(`/catalogo/productos?texto=${codigo}`);
  await expect(page.getByTestId(`producto-${codigo}`).getByTestId("insignia-web")).toBeVisible();
  await page.getByTestId(`producto-${codigo}`).getByRole("link").first().click();
  await expect(page.getByTestId("estado-web")).toContainText("Publicado en la web");
});

test("la plantilla se descarga con las hojas Productos y Ayuda", async ({ page }) => {
  await ingresarComo(page, "operaciones");
  await page.goto("/catalogo/productos/importar");
  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar plantilla" }).click();
  const archivo = await descarga;
  expect(archivo.suggestedFilename()).toBe("plantilla-productos-aspire.xlsx");

  const hojas = await readXlsxFile(await archivo.path());
  expect(hojas.map((h) => h.sheet)).toEqual(["Productos", "Ayuda"]);
  // "Productos" solo tiene encabezados: un ejemplo olvidado no se importa.
  expect(hojas[0]?.data).toEqual([
    [...ENCABEZADOS, "Deportes", "Público", "Publicar", "En liquidación"],
  ]);
  const ayuda = hojas[1]?.data.flat() ?? [];
  expect(ayuda).toContain("Fútbol > Camisetas");
  expect(ayuda).toContain("Negro (NEG)");
});

test("operaciones importa sin precios, pero no puede subir filas con precio", async ({ page }) => {
  await ingresarComo(page, "operaciones");
  await page.goto("/catalogo/productos/importar");
  const codigo = `E2E${sufijo(5)}`;

  await subir(page, polera(codigo).slice(0, 1));
  await expect(page.getByTestId("errores-importacion")).toHaveText(
    "Fila 2: No puedes poner precios: deja vacías las columnas de precio.",
  );

  const sinPrecio = polera(codigo).map((f) => [...f.slice(0, 8), null, null, null, null, null]);
  await subir(page, sinPrecio);
  await expect(page.getByTestId(`importar-${codigo}-S-NEG`)).toContainText("sin precio");
  await page.getByRole("button", { name: "Confirmar e importar 3 SKUs" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("3 SKUs creados");
});

test("la vendedora no entra a importar ni descarga la plantilla", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await page.goto("/catalogo/productos");
  await expect(page.getByRole("link", { name: "Importar desde Excel" })).toHaveCount(0);
  await page.goto("/catalogo/productos/importar");
  await expect(page.getByLabel("Archivo .xlsx")).toHaveCount(0);
  const respuesta = await page.request.get("/catalogo/productos/importar/plantilla");
  expect(respuesta.status()).toBe(403);
});
