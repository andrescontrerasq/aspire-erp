import { cargarStockDePrueba, cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { crearProducto, ingresarComo, menu } from "./ayudas";
import { emitirGuiaPorPantalla } from "./guias-ayudas";
import { USUARIOS_E2E } from "./preparar";

// docs/modulos/inventario.md, sección 8: transferencias con tránsito y recepción ciega.

test.afterAll(async () => {
  await cerrarConexion();
});

async function agregarSku(page: Page, codigoSku: string, cantidad: number) {
  await page
    .getByRole("textbox", { name: /Agregar producto|Escanear lo recibido/ })
    .fill(codigoSku);
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("button", { name: `Agregar ${codigoSku}` }).click();
  await page.getByLabel(`Cantidad de ${codigoSku}`).fill(String(cantidad));
}

test("central → tienda 1: envío, recepción ciega de otra persona y faltante por resolver", async ({
  page,
}) => {
  // Flujo largo (varias personas y pantallas): más de los 60 s por prueba (ADR 0009).
  test.slow();
  await ingresarComo(page, "admin");
  const codigo = await crearProducto(page, { tallas: ["M"], colores: ["Verde"], precio: "49.90" });
  const codigoSku = `${codigo}-M-VER`;
  await cargarStockDePrueba({
    codigoSku,
    codigoLocal: "CEN",
    cantidad: 5,
    costo: "20.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
  });

  await (await menu(page)).getByRole("link", { name: "Transferencias" }).click();
  await page.getByRole("link", { name: "Nueva transferencia" }).click();
  await page.getByLabel("Origen", { exact: true }).selectOption({ label: "CEN · Principal" });
  await page.getByLabel("Destino", { exact: true }).selectOption({ label: "TDA1 · Principal" });
  await agregarSku(page, codigoSku, 3);
  await page.getByRole("button", { name: "Crear transferencia" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Transferencia creada en borrador");
  const url = page.url().split("?")[0] ?? "";

  // Entre locales no sale sin una guía aceptada por SUNAT (facturacion.md, 13.4).
  await expect(page.getByTestId("bloqueo-envio")).toContainText("no sale sin una guía");
  await emitirGuiaPorPantalla(page);
  await expect(page.getByTestId("bloqueo-anular")).toBeVisible();
  await page.getByRole("button", { name: "Enviar transferencia" }).click();
  await expect(page.getByTestId("estado-transferencia")).toContainText("En camino");
  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`stock-${codigoSku}-CEN`)).toHaveText("2");
  await expect(page.getByTestId(`stock-${codigoSku}-TRANSITO`)).toHaveText("3");

  // Quien la envió no la recibe.
  await page.goto(`${url}/recibir`);
  await expect(page.getByTestId("no-puede-recibir")).toBeVisible();
  await page.context().clearCookies();

  // La encargada de la tienda 1 la recibe sin ver lo enviado: llegaron 2 de 3.
  await ingresarComo(page, "encargada");
  await page.goto(url);
  await expect(page.getByTestId("recepcion-ciega")).toBeVisible();
  await expect(page.getByText("Enviada", { exact: true })).toHaveCount(0);
  // De la guía ve lo justo para reconocer la carga: ni el conductor ni el PDF (GR-51).
  const guia = page.getByTestId("bloque-guia");
  await expect(guia).toContainText("ABC123");
  await expect(guia).not.toContainText("Conductor");
  await expect(guia.getByRole("link", { name: "PDF completo" })).toHaveCount(0);
  await page.getByRole("link", { name: "Recibir", exact: true }).click();
  await agregarSku(page, codigoSku, 2);
  await page.getByRole("button", { name: "Confirmar recepción" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Recibida con diferencias");
  const linea = page.getByTestId(`linea-${codigoSku}`);
  await expect(linea.locator("td").nth(2)).toHaveText("3");
  await expect(linea.locator("td").nth(3)).toHaveText("2");
  await expect(linea.locator("td").nth(4)).toHaveText("1");
  await expect(page.getByTestId("ajustes-transferencia")).toContainText("Faltante (en tránsito)");

  await page.goto(`/inventario/stock?texto=${codigoSku}`);
  await expect(page.getByTestId(`stock-${codigoSku}-TDA1`)).toHaveText("2");
  await expect(page.getByTestId(`stock-${codigoSku}-TRANSITO`)).toHaveText("1");
});

test("la vendedora y el contador no hacen transferencias", async ({ page }) => {
  for (const quien of ["vendedora", "contador"] as const) {
    await ingresarComo(page, quien);
    await expect((await menu(page)).getByRole("link", { name: "Transferencias" })).toHaveCount(0);
    await page.goto("/inventario/transferencias/nueva");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
    await page.context().clearCookies();
  }
});
