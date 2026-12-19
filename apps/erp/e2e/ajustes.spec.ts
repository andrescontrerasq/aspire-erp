import { cargarStockDePrueba, cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { crearProducto, ingresarComo, menu } from "./ayudas";
import { USUARIOS_E2E } from "./preparar";

// docs/modulos/inventario.md, sección 6: ajustes con aprobación de otra persona.

test.afterAll(async () => {
  await cerrarConexion();
});

/** Producto nuevo (M, Rojo) con 5 unidades en la tienda 1. Devuelve el código del SKU. */
async function skuConStock(page: Page): Promise<string> {
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Rojo"], precio: "39.90" });
  const codigoSku = `${codigo}-M-ROJ`;
  await cargarStockDePrueba({
    codigoSku,
    codigoLocal: "TDA1",
    cantidad: 5,
    costo: "15.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
  });
  await page.context().clearCookies();
  return codigoSku;
}

async function agregarSku(page: Page, codigoSku: string) {
  await page.getByLabel("Agregar producto").fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
}

test("la encargada registra una merma y el admin la aprueba", async ({ page }) => {
  const codigoSku = await skuConStock(page);

  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "Ajustes" }).click();
  await page.getByRole("link", { name: "Nuevo ajuste" }).click();
  await expect(page.getByLabel("Almacén")).toHaveValue(/.+/);
  await page.getByLabel("Motivo").selectOption({ label: "Merma" });
  await page.getByLabel("Observación (opcional)").fill("Se mojaron en la trastienda");
  await agregarSku(page, codigoSku);
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill("2");
  await page.getByRole("button", { name: "Crear ajuste" }).click();

  await expect(page.getByTestId("mensaje-ok")).toContainText("Ajuste creado");
  const url = page.url();
  const linea = page.getByTestId(`linea-${codigoSku}`);
  await expect(linea).toContainText("5");
  await expect(linea).toContainText("-2");
  // Quien lo creó no lo aprueba, y la encargada no ve costos.
  await expect(page.getByTestId("aviso-revision")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aprobar ajuste" })).toHaveCount(0);
  await expect(page.getByText("Costo unitario")).toHaveCount(0);
  await page.context().clearCookies();

  await ingresarComo(page, "admin");
  await page.goto(url);
  await expect(page.getByTestId("efecto-total")).toHaveText("-S/ 30.00");
  await page.getByRole("button", { name: "Aprobar ajuste" }).click();
  await expect(page.getByTestId("estado-ajuste")).toContainText("Aprobado por E2E admin");

  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`stock-${codigoSku}-TDA1`)).toHaveText("3");
});

test("«otro» exige observación; quien lo creó no lo aprueba y otra persona lo rechaza", async ({
  page,
}) => {
  const codigoSku = await skuConStock(page);

  await ingresarComo(page, "admin");
  await page.goto("/inventario/ajustes/nuevo");
  await page.getByLabel("Almacén").selectOption({ label: "TDA1 · Principal" });
  await page.getByLabel("Motivo").selectOption({ label: "Otro (explicar)" });
  await agregarSku(page, codigoSku);
  await page.getByLabel(`Sale o entra ${codigoSku}`).selectOption("entra");
  await page.getByRole("button", { name: "Crear ajuste" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "Explica el motivo del ajuste en la observación.",
  );

  await page.getByLabel("Observación").fill("Apareció en la vitrina");
  await page.getByRole("button", { name: "Crear ajuste" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Ajuste creado");
  await expect(page.getByTestId(`linea-${codigoSku}`)).toContainText("+1");
  // El admin lo creó: aunque su rol aprueba, este no.
  await expect(page.getByTestId("aviso-revision")).toBeVisible();
  const url = page.url();
  await page.context().clearCookies();

  await ingresarComo(page, "operaciones");
  await page.goto(url);
  await page.getByLabel("Motivo del rechazo").fill("Era de la otra tienda");
  await page.getByRole("button", { name: "Rechazar ajuste" }).click();
  await expect(page.getByTestId("estado-ajuste")).toContainText("Rechazado por E2E operaciones");
  await expect(page.getByTestId("estado-ajuste")).toContainText("«Era de la otra tienda»");

  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`stock-${codigoSku}-TDA1`)).toHaveText("5");
});

test("la vendedora no hace ajustes", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await expect((await menu(page)).getByRole("link", { name: "Ajustes" })).toHaveCount(0);
  await page.goto("/inventario/ajustes/nuevo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/inventario/ajustes");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
