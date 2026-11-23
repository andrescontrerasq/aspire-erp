import { cerrarConexion } from "@aspire/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { crearProducto, ingresarComo, menu, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

/** Llena las filas de escalas (desde, precio) de un formulario. */
async function llenarEscalas(page: Page, prefijo: string, escalas: [string, string][]) {
  for (let i = 0; i < 4; i++) {
    const [cantidad, precio] = escalas[i] ?? ["", ""];
    await page
      .getByLabel(`${prefijo}: desde cuántas unidades, escala ${String(i + 1)}`)
      .fill(cantidad);
    await page.getByLabel(`${prefijo}: precio con IGV, escala ${String(i + 1)}`).fill(precio);
  }
}

async function abrirPrecios(page: Page, codigo: string, lista?: string) {
  await menu(page).getByRole("link", { name: "Precios" }).click();
  if (lista) {
    await page.getByRole("combobox", { name: "Lista", exact: true }).selectOption({ label: lista });
    await page.getByRole("button", { name: "Ver" }).click();
  }
  await page.getByRole("textbox", { name: "Producto", exact: true }).fill(codigo);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByTestId(`precios-${codigo}`).click();
  await expect(page.getByRole("heading", { name: "Por SKU" })).toBeVisible();
}

const vigentes = (page: Page, sku: string): Locator =>
  page.getByTestId(`precios-sku-${sku}`).getByTestId("vigentes");

test("escalas para todos los SKUs, validación e historial", async ({ page }) => {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, {
    tallas: ["S", "M"],
    colores: ["Azul"],
    precio: "59.90",
  });
  await abrirPrecios(page, codigo);

  // Mismo precio y escalas para los 2 SKUs.
  await llenarEscalas(page, "Todos", [
    ["1", "59.90"],
    ["6", "52,00"], // la coma decimal se acepta
    ["12", "47.00"],
  ]);
  await page.getByRole("button", { name: "Aplicar a todos" }).click();
  await expect(page.getByText("Precios guardados.")).toBeVisible();
  await expect(vigentes(page, `${codigo}-S-AZU`)).toHaveText(
    "1+ → S/ 59.90 · 6+ → S/ 52.00 · 12+ → S/ 47.00",
  );
  await expect(vigentes(page, `${codigo}-M-AZU`)).toContainText("12+ → S/ 47.00");

  // Una escala mayor más cara que una menor se rechaza y no cambia nada.
  const skuM = `${codigo}-M-AZU`;
  await llenarEscalas(page, skuM, [
    ["1", "59.90"],
    ["6", "60.00"],
  ]);
  const seccionM = page.getByTestId(`precios-sku-${skuM}`);
  await seccionM.getByRole("button", { name: "Guardar" }).click();
  await expect(seccionM.getByTestId("mensaje-error")).toContainText("no puede ser mayor");
  await expect(vigentes(page, skuM)).toContainText("6+ → S/ 52.00");

  // Bajar el precio desde 1: el anterior queda en el historial con fecha de cierre.
  await llenarEscalas(page, skuM, [
    ["1", "55.90"],
    ["6", "52.00"],
    ["12", "47.00"],
  ]);
  await seccionM.getByRole("button", { name: "Guardar" }).click();
  await expect(vigentes(page, skuM)).toContainText("1+ → S/ 55.90");
  await seccionM.getByText(/Historial \(4\)/).click();
  const cerrado = seccionM.getByRole("row").filter({ hasText: "S/ 59.90" });
  await expect(cerrado).toHaveCount(1);
  await expect(cerrado).not.toContainText("Vigente");
});

test("lista especial: precio solo para algunos SKUs", async ({ page }) => {
  const nombre = `Club E2E ${sufijo(4)}`;
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["L"], colores: ["Rojo"], precio: "59.90" });

  await page.goto("/catalogo/listas");
  await page.getByLabel("Nombre", { exact: true }).fill(nombre);
  await page.getByRole("button", { name: "Crear lista" }).click();
  await expect(page.getByTestId(`lista-${nombre}`)).toBeVisible();

  await abrirPrecios(page, codigo, `${nombre} · especial`);
  const sku = `${codigo}-L-ROJ`;
  await expect(vigentes(page, sku)).toHaveText("Sin precio en esta lista");
  await llenarEscalas(page, sku, [["1", "50.00"]]);
  await page.getByTestId(`precios-sku-${sku}`).getByRole("button", { name: "Guardar" }).click();
  await expect(vigentes(page, sku)).toHaveText("1+ → S/ 50.00");
});

test("cambio masivo por marca: vista previa, .90 y confirmación", async ({ page }) => {
  const marca = `Marca E2E ${sufijo(4)}`;
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/valores");
  const marcas = page.getByRole("heading", { name: "Marcas" }).locator("..");
  await marcas.getByLabel("Nombre").fill(marca);
  await marcas.getByRole("button", { name: "Agregar marca" }).click();
  await expect(marcas.getByText("Marca creada.")).toBeVisible();

  const codigo = await crearProducto(page, {
    tallas: ["S", "M"],
    colores: ["Negro"],
    precio: "59.90",
    marca,
  });

  await page.goto("/catalogo/precios/masivo");
  await page.getByLabel("Marca").selectOption({ label: marca });
  await page.getByLabel("Porcentaje").fill("10");
  await page.getByLabel("Redondear a .90").check();
  await page.getByRole("button", { name: "Ver vista previa" }).click();

  const fila = page.getByTestId(`masivo-${codigo}-S-NEG-1`);
  await expect(fila).toContainText("S/ 59.90");
  await expect(fila).toContainText("S/ 65.90"); // 65.89 → .90
  await expect(page.getByRole("heading", { name: "2. Vista previa: 2 precios" })).toBeVisible();
  // La vista previa es otra URL: un clic antes de que la página termine de cargar se perdía.
  await page.waitForURL(/porcentaje=10/);
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Confirmar y aplicar" }).click();
  await expect(page.getByText("Precios actualizados en 2 SKU.")).toBeVisible();

  await abrirPrecios(page, codigo);
  await expect(vigentes(page, `${codigo}-M-NEG`)).toHaveText("1+ → S/ 65.90");
});

test("un porcentaje inválido no muestra vista previa", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/catalogo/precios/masivo?porcentaje=diez");
  await expect(page.getByTestId("mensaje-error")).toContainText("El porcentaje es un número");
  await expect(page.getByRole("button", { name: "Confirmar y aplicar" })).toHaveCount(0);
});

test("solo el admin entra a Precios", async ({ page }) => {
  for (const quien of ["operaciones", "vendedora"] as const) {
    await ingresarComo(page, quien);
    await expect(menu(page).getByRole("link", { name: "Precios" })).toHaveCount(0);
    for (const ruta of ["/catalogo/precios", "/catalogo/listas", "/catalogo/precios/masivo"]) {
      await page.goto(ruta);
      await expect(page.getByTestId("sin-permiso")).toBeVisible();
    }
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/ingresar/);
  }
});
