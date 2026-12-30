// Cuadro de banco y efectivo (docs/modulos/contabilidad.md §12.6, entrega 9.4c): el admin crea
// una cuenta de banco y le asigna un medio; el contador anota un pago sin comprobante, lo sustenta
// y baja el Excel; el gerente solo mira y la encargada no entra.
import { cerrarConexion } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { ingresarComo, menu } from "./ayudas";

const seccion = (page: Page, titulo: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: titulo }) });

test.afterAll(async () => {
  await cerrarConexion();
});

test("cuenta de banco, pago por sustentar, sustento y Excel", async ({ page }) => {
  const nombre = `Banco e2e ${Date.now().toString(36)}`;
  await ingresarComo(page, "admin");
  await page.goto("/analisis/dinero/cuentas");
  const nueva = seccion(page, "Nueva cuenta");
  await nueva.getByLabel("Tipo").selectOption("banco");
  await nueva.getByLabel("Nombre").fill(nombre);
  await nueva.getByRole("button", { name: "Crear" }).click();
  await expect(nueva.getByText("Cuenta creada.")).toBeVisible();
  const transferencia = page
    .getByTestId("medios")
    .locator("form")
    .filter({ has: page.getByLabel("Cuenta de Transferencia") });
  await transferencia.getByLabel("Cuenta de Transferencia").selectOption({ label: nombre });
  await transferencia.getByRole("button", { name: "Guardar" }).click();
  await expect(transferencia.getByText("Medio asignado.")).toBeVisible();

  await ingresarComo(page, "contador");
  await (await menu(page)).getByRole("link", { name: "Banco y efectivo" }).click();
  await expect(page.getByRole("heading", { name: "Banco y efectivo", level: 1 })).toBeVisible();
  const descripcion = `Comisión e2e ${Date.now().toString(36)}`;
  const anotar = seccion(page, "Anotar un movimiento");
  await anotar.getByLabel("Cuenta").selectOption({ label: nombre });
  await anotar.getByLabel("Monto (S/)").fill("5.90");
  await anotar.getByLabel("Descripción").fill(descripcion);
  await anotar.getByRole("button", { name: "Anotar", exact: true }).click();
  await expect(anotar.getByText("Movimiento anotado.")).toBeVisible();

  // Solo esa cuenta: con todas, el día puede traer más renglones de los que caben en pantalla.
  await page
    .getByRole("form", { name: "Filtros" })
    .getByLabel("Cuenta")
    .selectOption({ label: nombre });
  await page.getByRole("button", { name: "Ver" }).click();
  await expect(page).toHaveURL(/cuenta=/);
  const fila = page.getByTestId("fila-dinero").filter({ hasText: descripcion });
  await expect(fila).toContainText("Por sustentar");
  await fila.getByText("Sustentar", { exact: true }).click();
  await fila.getByLabel("Comprobante").fill("Constancia 99");
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByTestId("fila-dinero").filter({ hasText: descripcion })).toContainText(
    "Sustentado",
  );

  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar Excel" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^banco-y-efectivo-.*\.xlsx$/);
});

test("el gerente ve el cuadro sin anotar; la encargada no lo ve", async ({ page }) => {
  await ingresarComo(page, "gerente");
  await page.goto("/analisis/dinero");
  await expect(page.getByTestId("saldos")).toBeVisible();
  await expect(page.getByRole("button", { name: "Anotar", exact: true })).toHaveCount(0);
  await page.goto("/analisis/dinero/cuentas");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();

  await ingresarComo(page, "encargada");
  await page.goto("/analisis/dinero");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
