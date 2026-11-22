// Caja del equipo, turno y movimientos (docs/modulos/pos.md, secciones 3, 4 y 12; entrega C1).
import { expect, test, type Page } from "@playwright/test";
import { ingresarComo, menu, sufijo } from "./ayudas";

/**
 * El admin crea una caja nueva en TDA1 (cada prueba la suya: un turno abierto queda abierto) y
 * vincula este navegador a ella. Luego cierra su sesión; la cookie del equipo queda.
 */
async function vincularCajaNueva(page: Page): Promise<{ caja: string; equipo: string }> {
  const caja = `Caja E2E ${sufijo(4)}`;
  const equipo = `Laptop ${sufijo(4)}`;
  await ingresarComo(page, "admin");
  await page.goto("/maestros/locales");
  await page.getByTestId("local-TDA1").getByRole("link", { name: "TDA1" }).click();
  await page.getByLabel("Nueva caja").fill(caja);
  await page.getByRole("button", { name: "Agregar caja" }).click();
  await expect(page.getByTestId(`caja-${caja}`)).toBeVisible();

  await page.goto("/caja");
  await expect(page.getByTestId("caja-sin-equipo")).toBeVisible();
  await page.getByRole("link", { name: "Vincular este equipo" }).click();
  await page.getByLabel("Caja", { exact: true }).selectOption({ label: `Tienda 1 · ${caja}` });
  await page.getByLabel("Nombre del equipo").fill(equipo);
  await page.getByRole("button", { name: "Vincular" }).click();
  await expect(page.getByTestId("caja-actual")).toContainText(`Tienda 1 · ${caja}`);
  await expect(page.getByTestId("caja-cerrada")).toBeVisible();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/ingresar/);
  return { caja, equipo };
}

test("sin vincular, nadie abre turno; la vendedora no ve cómo vincular", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await expect(menu(page).getByRole("link", { name: "Caja" })).toBeVisible();
  await page.goto("/caja");
  await expect(page.getByTestId("caja-sin-equipo")).toContainText("Pídele al admin");
  await expect(page.getByRole("link", { name: "Vincular este equipo" })).toHaveCount(0);
  // Por URL tampoco: abrir manda a la caja, vincular es solo del admin.
  await page.goto("/caja/abrir");
  await expect(page.getByTestId("caja-sin-equipo")).toBeVisible();
  await page.goto("/caja/vincular");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("la encargada abre con el fondo, registra un retiro; la vendedora no", async ({ page }) => {
  await vincularCajaNueva(page);

  // La vendedora ve la caja cerrada, pero no la abre ni por URL.
  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await expect(page.getByTestId("caja-cerrada")).toContainText("La encargada tiene que abrir");
  await expect(page.getByRole("link", { name: "Abrir turno" })).toHaveCount(0);
  await page.goto("/caja/abrir");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  // Se espera la redirección: si se navega antes, el navegador cancela el cierre de sesión.
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/ingresar/);

  await ingresarComo(page, "encargada");
  await page.goto("/caja");
  await page.getByRole("link", { name: "Abrir turno" }).click();
  // S/ 90.00 sin observación: la pide.
  await page.getByLabel("Fondo contado (S/)").fill("90.00");
  await page.getByRole("button", { name: "Abrir turno" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await page.getByLabel("Fondo contado (S/)").fill("100.00");
  await page.getByRole("button", { name: "Abrir turno" }).click();
  await expect(page.getByTestId("turno-fondo")).toHaveText("S/ 100.00");
  await expect(page.getByTestId("caja-actual")).toContainText("Turno abierto");

  await page.getByRole("link", { name: "Movimientos de caja" }).click();
  await expect(page.getByTestId("sin-movimientos")).toBeVisible();
  await page.getByLabel("Monto (S/)").fill("50");
  await page.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("Escribe el motivo.");
  await page.getByLabel("Motivo").fill("Retiro a bóveda");
  await page.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Salida registrada.");
  await expect(page.getByTestId("movimiento")).toHaveCount(1);
  await expect(page.getByTestId("movimiento")).toContainText("−S/ 50.00");
  await expect(page.getByTestId("movimiento")).toContainText("Retiro a bóveda");
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/ingresar/);

  // La vendedora no registra movimientos.
  await ingresarComo(page, "vendedora");
  await page.goto("/caja");
  await expect(page.getByTestId("caja-actual")).toContainText("Turno abierto");
  await expect(page.getByRole("link", { name: "Movimientos de caja" })).toHaveCount(0);
  await page.goto("/caja/movimientos");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("el admin desvincula el equipo desde Locales y el navegador deja de ser caja", async ({
  page,
}) => {
  const { caja, equipo } = await vincularCajaNueva(page);
  await ingresarComo(page, "admin");
  await page.goto("/maestros/locales");
  await page.getByTestId("local-TDA1").getByRole("link", { name: "TDA1" }).click();
  const fila = page.getByTestId(`caja-${caja}`).getByTestId(`equipo-${equipo}`);
  await expect(fila).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await fila.getByRole("button", { name: "Desvincular" }).click();
  // El mensaje vive en la fila del equipo, que desaparece al desvincularlo.
  await expect(page.getByTestId(`equipo-${equipo}`)).toHaveCount(0);

  await page.goto("/caja");
  await expect(page.getByTestId("caja-sin-equipo")).toBeVisible();
});

test("el admin desvincula este navegador desde la caja", async ({ page }) => {
  await vincularCajaNueva(page);
  await ingresarComo(page, "admin");
  await page.goto("/caja/vincular");
  await expect(page.getByTestId("equipo-vinculado")).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Desvincular este equipo" }).click();
  await expect(page.getByTestId("caja-sin-equipo")).toBeVisible();
});

test("la tienda activa se recuerda y se puede volver a todas", async ({ page }) => {
  await ingresarComo(page, "admin");
  const selector = page.getByTestId("tienda-activa");
  // Elegir guarda la tienda con una acción del servidor: se espera su respuesta antes de recargar.
  const elegir = async (tienda: string) => {
    const guardada = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().includes(new URL(page.url()).pathname),
    );
    await selector.selectOption({ label: tienda });
    await guardada;
    await page.reload();
  };
  await elegir("Tienda 1");
  await expect(selector.locator("option:checked")).toHaveText("Tienda 1");
  await elegir("Todas las tiendas");
  await expect(selector).toHaveValue("");
  // La vendedora tiene una sola tienda: no ve el selector.
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/ingresar/);
  await ingresarComo(page, "vendedora");
  await expect(page.getByTestId("tienda-activa")).toHaveCount(0);
});
