import { expect, test } from "@playwright/test";

test("la página de ingreso carga con el logo", async ({ page }) => {
  await page.goto("/ingresar");
  await expect(page.getByRole("heading", { name: "Aspire ERP" })).toBeVisible();
});
