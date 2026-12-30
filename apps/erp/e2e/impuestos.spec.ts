// Impuestos del mes y límite del RER (docs/modulos/contabilidad.md §12, entrega 9.2b): el contador
// ve el mes en curso con sus cifras y baja el Excel; la encargada no lo ve.
import { cerrarConexion } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { ingresarComo, menu } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const mesDeHoy = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date()).slice(0, 7);

test("el contador ve los impuestos del mes y baja el Excel", async ({ page }) => {
  await ingresarComo(page, "contador");
  await (await menu(page)).getByRole("link", { name: "Impuestos del mes" }).click();
  await expect(page.getByRole("heading", { name: "Impuestos del mes", level: 1 })).toBeVisible();
  await page.goto(`/analisis/impuestos?mes=${mesDeHoy()}`);
  await expect(page.getByTestId("mes-en-curso")).toBeVisible();
  await expect(page.getByTestId("total-a-pagar")).toContainText("S/");
  await expect(page.getByTestId("tabla-impuestos")).toBeVisible();
  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toBe(`impuestos-${mesDeHoy()}.xlsx`);
  const registros = page.waitForEvent("download");
  await page.getByRole("link", { name: /registros de ventas y compras/ }).click();
  expect((await registros).suggestedFilename()).toBe(`registros-ventas-compras-${mesDeHoy()}.xlsx`);
});

test("antes de diciembre de 2026 no hay cifras", async ({ page }) => {
  await ingresarComo(page, "gerente");
  await page.goto("/analisis/impuestos?mes=2026-11");
  await expect(page.getByTestId("antes-del-inicio")).toBeVisible();
  // El gerente no baja los registros: llevan DNI y nombres de clientes.
  await expect(page.getByRole("link", { name: /registros de ventas y compras/ })).toHaveCount(0);
});

test("la encargada no ve los impuestos", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await page.goto("/analisis/impuestos");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
