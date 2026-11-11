import { expect, test } from "@playwright/test";

test("la página de inicio carga y muestra la base de datos conectada", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Aspire ERP" })).toBeVisible();
  await expect(page.getByTestId("estado-base-datos")).toHaveText("Conectada");
});
