import { expect, test, type Browser, type Page } from "@playwright/test";
import { ingresarComo, menu, productoParaVender, sufijo } from "./ayudas";

// Pantallas de cupones (docs/modulos/cupones.md, sección 5; entrega 2.1, subtareas 5 y 6).

/** Otra sesión, para que el admin apruebe lo que guardó el gerente. */
async function otraSesion(browser: Browser, quien: "admin"): Promise<Page> {
  const contexto = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    locale: "es-PE",
    timezoneId: "America/Lima",
  });
  const pagina = await contexto.newPage();
  await ingresarComo(pagina, quien);
  return pagina;
}

test("el admin crea, edita y desactiva un cupón", async ({ page }) => {
  // Una camiseta a S/ 23.00 con costo S/ 20.00: con 10 % (20.70, valor 17.54) queda bajo costo, así
  // que el guardado del admin siempre trae el aviso, haya o no otros productos en la base.
  await productoParaVender({ tallas: ["M"], precio: "23.00", stock: 1 });
  const codigo = `E2E-${sufijo(5)}`;
  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Cupones" }).click();
  await page.getByRole("link", { name: "Nuevo cupón" }).click();

  // El error de `core` se muestra tal cual y no se pierde lo escrito.
  await page.getByLabel("Código").fill(codigo.toLowerCase());
  await page.getByLabel("Porcentaje (%)").fill("100");
  await page.getByRole("button", { name: "Crear cupón" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "El porcentaje debe ser mayor que 0 y menor que 100.",
  );
  await expect(page.getByLabel("Código")).toHaveValue(codigo.toLowerCase());

  await page.getByLabel("Porcentaje (%)").fill("10");
  await page.getByLabel("Pedidos por chat").uncheck();
  await page.getByRole("button", { name: "Crear cupón" }).click();
  await expect(page.getByRole("heading", { name: codigo })).toBeVisible();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Cupón guardado.");
  await expect(page.getByTestId("aviso-bajo-costo")).toContainText("queda aprobado");
  await expect(page.getByTestId("estado-cupon")).toHaveText("Activo");
  await expect(page.getByTestId("tabla-usos")).toContainText("Este cupón todavía no se ha usado.");

  // Editar: más descuento, usos totales y fin de vigencia.
  await page.getByLabel("Porcentaje (%)").fill("15");
  await page.getByLabel("Usos totales").fill("50");
  await page.getByLabel("Hasta (inclusive)").fill("2099-01-31");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("Cupón guardado.");
  await expect(page.getByText("Porcentaje · 15 %")).toBeVisible();
  await expect(page.getByText("Hasta 31/01/2099")).toBeVisible();
  await expect(page.getByLabel("Usos totales")).toHaveValue("50");

  // En la lista.
  await page.getByRole("link", { name: "← Cupones" }).click();
  const fila = page.getByTestId(`cupon-${codigo}`);
  await expect(fila).toContainText("Activo");
  await expect(fila).toContainText("Web, Tienda");
  await expect(fila.getByTestId("usos-cupon")).toHaveText("0 / 50");

  // Desactivar.
  await fila.getByRole("link", { name: codigo }).click();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Desactivar cupón" }).click();
  await expect(page.getByText("Cupón desactivado: ya no se puede usar.")).toBeVisible();
  await expect(page.getByTestId("estado-cupon")).toHaveText("Desactivado");
  await expect(page.getByRole("button", { name: "Desactivar cupón" })).toHaveCount(0);

  await page.goto("/ventas/cupones?estado=activo");
  await expect(page.getByTestId(`cupon-${codigo}`)).toHaveCount(0);
  await page.goto("/ventas/cupones?estado=desactivado");
  await expect(page.getByTestId(`cupon-${codigo}`)).toContainText("Desactivado");
});

test("el gerente crea un cupón bajo costo: queda por aprobar y el admin lo aprueba", async ({
  page,
  browser,
}) => {
  // Camiseta a S/ 59.90 con costo S/ 20.00: el 90 % la deja en S/ 5.99, bajo costo.
  await productoParaVender({ tallas: ["M"], precio: "59.90", stock: 2 });
  const codigo = `E2E-${sufijo(5)}`;

  await ingresarComo(page, "gerente");
  await expect((await menu(page)).getByRole("link", { name: "Por aprobar" })).toHaveCount(0);
  await (await menu(page)).getByRole("link", { name: "Cupones" }).click();
  await page.getByRole("link", { name: "Nuevo cupón" }).click();
  await page.getByLabel("Código").fill(codigo);
  await page.getByLabel("Porcentaje (%)").fill("90");
  await page.getByLabel("Vale para").selectOption("categoria");
  const camisetas = await page
    .getByLabel("Categoría", { exact: true })
    .locator("option", { hasText: /Camisetas$/ })
    .first()
    .getAttribute("value");
  if (!camisetas) throw new Error("Falta la categoría Camisetas.");
  await page.getByLabel("Categoría", { exact: true }).selectOption(camisetas);
  await page.getByRole("button", { name: "Crear cupón" }).click();

  await expect(page.getByTestId("mensaje-ok")).toHaveText("Cupón guardado.");
  await expect(page.getByTestId("aviso-por-aprobar")).toContainText("Deja productos bajo costo");
  await expect(page.getByTestId("estado-cupon")).toHaveText("Por aprobar");

  // El admin, en su sesión, lo aprueba en «Por aprobar».
  const admin = await otraSesion(browser, "admin");
  await admin.goto("/ventas/por-aprobar");
  const tarjeta = admin.getByTestId(`cupon-por-aprobar-${codigo}`);
  await expect(tarjeta).toContainText("Lo creó");
  await expect(tarjeta).toContainText("90 %");
  await tarjeta.getByRole("button", { name: "Aprobar cupón" }).click();
  await expect(tarjeta.getByText("Aprobado: el cupón ya se puede usar.")).toBeVisible();

  await page.goto("/ventas/cupones?estado=activo");
  await expect(page.getByTestId(`cupon-${codigo}`)).toContainText("Activo");
  await admin.context().close();
});

test("la vendedora no entra a cupones ni por URL", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await expect((await menu(page)).getByRole("link", { name: "Cupones" })).toHaveCount(0);
  for (const ruta of [
    "/ventas/cupones",
    "/ventas/cupones/nuevo",
    "/ventas/cupones/00000000-0000-4000-8000-000000000000",
  ]) {
    await page.goto(ruta);
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  }
});
