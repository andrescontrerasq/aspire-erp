import { expect, test } from "@playwright/test";
import { ingresarComo } from "./ayudas";

test("la página de ingreso carga con el logo", async ({ page }) => {
  await page.goto("/ingresar");
  await expect(page.getByRole("heading", { name: "Aspire ERP" })).toBeVisible();
});

// Inicio por rol (docs/modulos/inicio.md, sección 4).
test.describe("inicio por rol", () => {
  test("admin: pendientes con enlace y venta del día y del mes", async ({ page }) => {
    await ingresarComo(page, "admin");
    await page.goto("/");
    await expect(page.getByTestId("venta-dia")).toBeVisible();
    await expect(page.getByTestId("venta-mes")).toBeVisible();
    await page.getByTestId("pendiente-por_aprobar").click();
    await expect(page).toHaveURL(/\/ventas\/por-aprobar/);
  });

  test("vendedora: sus ventas y los recojos de su tienda, sin venta de la tienda", async ({
    page,
  }) => {
    await ingresarComo(page, "vendedora");
    await page.goto("/");
    await expect(page.getByTestId("mis-ventas")).toBeVisible();
    await expect(page.getByTestId("venta-dia")).toHaveCount(0);
    // IN-12: con `pedidos.ver` de su tienda (pedido-web.md, PW10) ve los recojos, y nada más.
    await expect(page.getByTestId("pendiente-recojos")).toBeVisible();
    await expect(
      page.locator('[data-testid^="pendiente-"]:not([data-testid$="-cantidad"])'),
    ).toHaveCount(1);
  });

  test("contador: venta del día y comprobantes, sin pedidos", async ({ page }) => {
    await ingresarComo(page, "contador");
    await page.goto("/");
    await expect(page.getByTestId("venta-dia")).toBeVisible();
    await expect(page.getByTestId("pendiente-comprobantes")).toBeVisible();
    await expect(page.getByTestId("pendiente-esperando_pago")).toHaveCount(0);
  });
});
