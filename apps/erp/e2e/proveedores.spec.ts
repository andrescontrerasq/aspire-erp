import { expect, test } from "@playwright/test";
import { ingresarComo, menu, rucAlAzar, sufijo } from "./ayudas";

test("compras crea, edita, desactiva y reactiva un proveedor", async ({ page }) => {
  const ruc = rucAlAzar();
  const razonSocial = `Distribuidora ${sufijo(5)} S.A.C.`;

  await ingresarComo(page, "compras");
  await (await menu(page)).getByRole("link", { name: "Proveedores" }).click();
  await page.getByRole("link", { name: "Nuevo proveedor" }).click();

  // Un RUC con el dígito verificador equivocado se rechaza sin perder lo escrito.
  const rucMalo = `${ruc.slice(0, 10)}${(Number(ruc[10]) + 1) % 10}`;
  await page.getByLabel("RUC").fill(rucMalo);
  await page.getByLabel("Razón social").fill(razonSocial);
  await page.getByLabel("Teléfono (opcional)").fill("999 888 777");
  await page.getByRole("button", { name: "Crear proveedor" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("El RUC no es válido.");
  await expect(page.getByLabel("Razón social")).toHaveValue(razonSocial);

  await page.getByLabel("RUC").fill(ruc);
  await page.getByRole("button", { name: "Crear proveedor" }).click();
  await expect(page.getByText("Proveedor creado.")).toBeVisible();
  await expect(page.getByRole("heading", { name: razonSocial })).toBeVisible();

  // Editar.
  await page.getByLabel("Contacto (opcional)").fill("Rosa Quispe");
  await page.getByLabel("Correo (opcional)").fill("no-es-correo");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("El correo no es válido.");
  await page.getByLabel("Correo (opcional)").fill("ventas@ejemplo.pe");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();

  // En la lista y en la búsqueda (sin tildes ni mayúsculas).
  await page.getByRole("link", { name: "← Proveedores" }).click();
  await page.getByRole("textbox", { name: "Buscar" }).fill("rosa quispe");
  await page.getByRole("button", { name: "Buscar" }).click();
  const fila = page.getByTestId(`proveedor-${ruc}`);
  await expect(fila).toContainText(razonSocial);
  await expect(fila).toContainText("999 888 777");

  // Desactivar: sale de los activos y aparece en los inactivos.
  await fila.getByRole("link", { name: ruc }).click();
  await page.getByRole("button", { name: "Desactivar proveedor" }).click();
  await expect(page.getByText("Proveedor desactivado.")).toBeVisible();
  await page.goto(`/compras/proveedores?texto=${ruc}`);
  await expect(page.getByTestId(`proveedor-${ruc}`)).toHaveCount(0);
  await page.goto(`/compras/proveedores?texto=${ruc}&estado=inactivos`);
  await expect(page.getByTestId(`proveedor-${ruc}`)).toContainText("Inactivo");

  await page.getByTestId(`proveedor-${ruc}`).getByRole("link", { name: ruc }).click();
  await page.getByRole("button", { name: "Reactivar proveedor" }).click();
  await expect(page.getByText("Proveedor reactivado.")).toBeVisible();
});

test("no se registra dos veces el mismo RUC", async ({ page }) => {
  const ruc = rucAlAzar();
  await ingresarComo(page, "operaciones");
  for (const intento of [1, 2]) {
    await page.goto("/compras/proveedores/nuevo");
    await page.getByLabel("RUC").fill(ruc);
    await page.getByLabel("Razón social").fill(`Mayorista ${sufijo(4)} ${intento}`);
    await page.getByRole("button", { name: "Crear proveedor" }).click();
    if (intento === 1) await expect(page.getByText("Proveedor creado.")).toBeVisible();
  }
  await expect(page.getByTestId("mensaje-error")).toHaveText("Ya hay un proveedor con ese RUC.");
});

for (const rol of ["contador", "encargada", "gerente", "vendedora"] as const) {
  test(`${rol}: no ve proveedores (tienen datos personales del contacto)`, async ({ page }) => {
    await ingresarComo(page, rol);
    await expect((await menu(page)).getByRole("link", { name: "Proveedores" })).toHaveCount(0);
    await page.goto("/compras/proveedores");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
    await page.goto("/compras/proveedores/nuevo");
    await expect(page.getByTestId("sin-permiso")).toBeVisible();
  });
}

test("solo el admin cambia los montos de liberación", async ({ page }) => {
  await ingresarComo(page, "operaciones");
  await expect((await menu(page)).getByRole("link", { name: "Liberación de compras" })).toHaveCount(
    0,
  );
  await page.goto("/maestros/liberacion");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("el admin no puede dejar el segundo monto por debajo del primero", async ({ page }) => {
  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Liberación de compras" }).click();
  const primero = await page.getByLabel("Una liberación hasta (S/)").inputValue();
  const segundo = await page.getByLabel("Dos liberaciones hasta (S/)").inputValue();
  await expect(page.getByTestId("tabla-liberacion")).toContainText("Liberaciones");

  await page.getByLabel("Dos liberaciones hasta (S/)").fill(primero);
  await page.getByRole("button", { name: "Guardar montos" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "El segundo monto debe ser mayor que el primero.",
  );

  // La coma decimal no se toma como separador de miles.
  await page.getByLabel("Dos liberaciones hasta (S/)").fill("5000,50");
  await page.getByRole("button", { name: "Guardar montos" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "Escribe un monto en soles, con hasta 2 decimales.",
  );

  // Se guarda como estaba (otras pruebas dependen de los montos vigentes).
  await page.getByLabel("Dos liberaciones hasta (S/)").fill(segundo);
  await page.getByRole("button", { name: "Guardar montos" }).click();
  await expect(page.getByTestId("mensaje-ok")).toContainText("Montos guardados.");
});
