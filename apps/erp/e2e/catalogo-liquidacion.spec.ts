import { cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import writeExcelFile from "write-excel-file/node";
import { crearProducto, crearProductoPorPantalla, ingresarComo, sufijo } from "./ayudas";

// Casilla «En liquidación» del producto (docs/modulos/cupones.md, P1): un cupón nunca le aplica.
// Se marca en el alta, en la ficha y en el Excel; la lista la muestra con una insignia y un filtro.

test.afterAll(async () => {
  await cerrarConexion();
});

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
  "En liquidación",
];

async function verInsignia(page: Page, codigo: string, visible: boolean) {
  await page.goto(`/catalogo/productos?texto=${codigo}`);
  await expect(page.getByTestId(`producto-${codigo}`)).toBeVisible();
  await expect(
    page.getByTestId(`producto-${codigo}`).getByTestId("insignia-liquidacion"),
  ).toHaveCount(visible ? 1 : 0);
}

test("admin marca y quita la liquidación desde la ficha, y la lista lo filtra", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Azul"], precio: "59.90" });
  await expect(page.getByTestId("estado-liquidacion")).toContainText("No está en liquidación");

  await page.getByRole("button", { name: "Marcar en liquidación" }).click();
  await expect(page.getByTestId("estado-liquidacion")).toContainText(
    "En liquidación: ningún cupón le aplica",
  );
  await verInsignia(page, codigo, true);

  // El filtro deja solo los marcados.
  await page.goto(`/catalogo/productos?texto=${codigo}&liquidacion=si`);
  await expect(page.getByTestId(`producto-${codigo}`)).toBeVisible();
  const otro = await crearProducto(page, { tallas: ["M"], colores: ["Azul"] });
  await page.goto(`/catalogo/productos?texto=${otro}&liquidacion=si`);
  await expect(page.getByText("No hay productos con esos filtros.")).toBeVisible();

  // Se puede quitar.
  await page.goto(`/catalogo/productos?texto=${codigo}`);
  await page.getByTestId(`producto-${codigo}`).getByRole("link").first().click();
  await page.getByRole("button", { name: "Quitar de liquidación" }).click();
  await expect(page.getByTestId("estado-liquidacion")).toContainText("No está en liquidación");
  await verInsignia(page, codigo, false);
});

test("el alta con la casilla «En liquidación» crea el producto marcado", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigo = `E2E${sufijo(5)}`;
  await page.goto("/catalogo/productos/nuevo");
  await page.getByLabel("Código", { exact: true }).fill(codigo);
  await page.getByLabel("Nombre", { exact: true }).fill(`Camiseta ${codigo}`);
  await page.getByLabel("Categoría").selectOption({ label: "Camisetas" });
  await page.getByLabel("Grupo de tallas").selectOption({ label: "Ropa" });
  await page.getByLabel("M", { exact: true }).check();
  await page.getByLabel("Azul", { exact: true }).check();
  await page.getByLabel(/En liquidación/).check();
  await page.getByRole("button", { name: "Crear producto" }).click();
  await expect(page.getByText("Producto creado con sus SKUs.")).toBeVisible();
  await expect(page.getByTestId("estado-liquidacion")).toContainText("En liquidación");
  await verInsignia(page, codigo, true);
});

test("admin carga por Excel un producto con «En liquidación» = Sí", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/productos/importar");
  const codigo = `E2E${sufijo(5)}`;
  const base = [codigo, `Polera ${codigo}`, "Fútbol > Camisetas", "Marca Demo", "Ropa"];
  const filas = [
    [...base, "S", "Negro", null, 49.9, null, null, null, null, "Sí"],
    [...base, "M", "Negro", null, 49.9, null, null, null, null, "si"],
  ];
  const buffer = await writeExcelFile(
    [ENCABEZADOS, ...filas].map((f) => f.map((v) => (v === null ? null : { value: v }))),
    { sheet: "Productos" },
  ).toBuffer();
  await page.getByLabel("Archivo .xlsx").setInputFiles({
    name: "productos.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer,
  });
  await page.getByRole("button", { name: "Ver vista previa" }).click();
  await expect(page.getByTestId("resumen-importacion")).toHaveText(
    "1 producto nuevo · 1 en liquidación · 2 SKUs por crear · 0 omitidos · 0 errores",
  );
  await expect(page.getByTestId(`importar-${codigo}-M-NEG`)).toContainText("en liquidación");
  await page.getByRole("button", { name: "Confirmar e importar 2 SKUs" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText(
    "Listo: 1 producto nuevo y 2 SKUs creados.",
  );
  await verInsignia(page, codigo, true);
});

test("operaciones marca un producto en liquidación", async ({ page }) => {
  await ingresarComo(page, "operaciones");
  const codigo = await crearProductoPorPantalla(page, { tallas: ["M"], colores: ["Azul"] });
  await page.getByRole("button", { name: "Marcar en liquidación" }).click();
  await expect(page.getByTestId("estado-liquidacion")).toContainText("En liquidación");
  await verInsignia(page, codigo, true);
});

test("la vendedora ve si está en liquidación pero no puede cambiarlo", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await crearProducto(page, { tallas: ["M"], colores: ["Azul"] });
  await expect(page.getByTestId("estado-liquidacion")).toBeVisible();
  await expect(page.getByRole("button", { name: /liquidación/ })).toHaveCount(0);
});
