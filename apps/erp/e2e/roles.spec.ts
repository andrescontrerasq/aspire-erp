import { expect, test } from "@playwright/test";
import { ingresarComo, menu } from "./ayudas";

// Roles `compras` y `gerente` (docs/modulos/compras.md, sección 9): consultan stock y costos,
// pero no administran. `ventas_online` (docs/modulos/pedidos-mensaje.md, sección 10) ve productos y
// stock, sin costos. Las pantallas de compras llegan con sus propias pruebas.

test("compras: ve stock, valorización y etiquetas; no ajusta, no cambia precios ni ve usuarios", async ({
  page,
}) => {
  await ingresarComo(page, "compras");
  for (const visible of ["Productos", "Etiquetas", "Stock", "Valorización"]) {
    await expect(
      (await menu(page)).getByRole("link", { name: visible, exact: true }),
    ).toBeVisible();
  }
  for (const oculto of [
    "Precios",
    "Ajustes",
    "Transferencias",
    "Usuarios",
    "Locales",
    "Auditoría",
  ]) {
    await expect((await menu(page)).getByRole("link", { name: oculto, exact: true })).toHaveCount(
      0,
    );
  }
  for (const ruta of ["/inventario/ajustes", "/catalogo/precios", "/usuarios", "/auditoria"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
  await page.goto("/inventario/valorizacion");
  await expect(page.getByTestId("sin-permiso")).toHaveCount(0);
});

test("gerente: ve stock y valorización; no imprime etiquetas, no ajusta ni administra", async ({
  page,
}) => {
  await ingresarComo(page, "gerente");
  for (const visible of ["Productos", "Stock", "Valorización"]) {
    await expect(
      (await menu(page)).getByRole("link", { name: visible, exact: true }),
    ).toBeVisible();
  }
  for (const oculto of ["Etiquetas", "Precios", "Ajustes", "Usuarios", "Empresa", "Auditoría"]) {
    await expect((await menu(page)).getByRole("link", { name: oculto, exact: true })).toHaveCount(
      0,
    );
  }
  for (const ruta of ["/catalogo/etiquetas", "/usuarios", "/maestros/empresa", "/auditoria"]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
  await page.goto("/inventario/valorizacion");
  await expect(page.getByTestId("sin-permiso")).toHaveCount(0);
});

test("ventas_online: ve productos y stock; no ve costos, no cambia precios ni administra", async ({
  page,
}) => {
  await ingresarComo(page, "ventas_online");
  for (const visible of ["Productos", "Stock"]) {
    await expect(
      (await menu(page)).getByRole("link", { name: visible, exact: true }),
    ).toBeVisible();
  }
  for (const oculto of ["Valorización", "Precios", "Ajustes", "Usuarios", "Auditoría"]) {
    await expect((await menu(page)).getByRole("link", { name: oculto, exact: true })).toHaveCount(
      0,
    );
  }
  for (const ruta of [
    "/inventario/valorizacion",
    "/inventario/ajustes",
    "/catalogo/precios",
    "/usuarios",
    "/auditoria",
  ]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
