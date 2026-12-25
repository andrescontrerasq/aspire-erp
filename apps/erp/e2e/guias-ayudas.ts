import { expect, type Page } from "@playwright/test";

/** Los datos de un traslado en vehículo de la empresa, con un conductor ficticio. */
export async function llenarTraslado(page: Page) {
  await page.getByRole("radio", { name: /Vehículo de la empresa/ }).check();
  await page.getByLabel("Placa", { exact: true }).fill("abc-123");
  await page.getByLabel("Número de documento").fill("12345678");
  await page.getByLabel("Nombres").fill("Conductor");
  await page.getByLabel("Apellidos").fill("Ficticio Pérez");
  await page.getByLabel("Licencia de conducir").fill("Q12345678");
  await page.getByLabel("Peso total (kg)").fill("8.5");
  await page.getByLabel("Bultos").fill("2");
}

/**
 * Desde el detalle de la transferencia: emite la guía y la consulta hasta que SUNAT (el doble en
 * memoria) la acepta. En las e2e no hay worker: se usa «Consultar ahora».
 */
export async function emitirGuiaPorPantalla(page: Page) {
  await page.getByRole("link", { name: "Emitir guía" }).click();
  await expect(page.getByTestId("ruta-guia")).toContainText("Ubigeo");
  await llenarTraslado(page);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Emitir guía" }).click();
  const estado = page.getByTestId("estado-guia");
  await expect(estado).toHaveAttribute("data-estado", "enviado");
  await page.getByRole("button", { name: "Consultar ahora" }).click();
  await expect(estado).toHaveAttribute("data-estado", "aceptado");
}
