import { expect, test, type Page } from "@playwright/test";
import { USUARIOS_E2E, claveDe, type ClaveUsuarioE2E } from "./preparar";

async function ingresarComo(page: Page, quien: ClaveUsuarioE2E) {
  await page.goto("/ingresar");
  await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E[quien].usuario);
  await page.getByLabel("Contraseña").fill(claveDe(quien));
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
}

const menu = (page: Page) => page.getByRole("navigation", { name: "Menú principal" });

test("una vendedora no ve Usuarios en el menú ni entra escribiendo la URL", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await expect(menu(page).getByRole("link", { name: "Usuarios" })).toHaveCount(0);

  await page.goto("/usuarios");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
  await page.goto("/usuarios/nuevo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("la encargada ve solo a la gente de su tienda y no puede crear usuarios", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await menu(page).getByRole("link", { name: "Usuarios" }).click();

  await expect(page.getByTestId(`fila-${USUARIOS_E2E.vendedora.usuario}`)).toBeVisible();
  await expect(page.getByTestId(`fila-${USUARIOS_E2E.admin.usuario}`)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Nuevo usuario" })).toHaveCount(0);

  await page.goto("/usuarios/nuevo");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("el admin crea, edita, restablece y desactiva un usuario", async ({ page, browser }) => {
  const usuario = `e2e.n${Date.now()}`;
  const claveInicial = "Inicial-12345";

  await ingresarComo(page, "admin");
  await page.goto("/usuarios/nuevo");
  await page.getByLabel("Nombre completo").fill("Prueba Nueva");
  await page.getByLabel("Usuario", { exact: true }).fill(usuario);
  await page.getByLabel("Rol").selectOption("vendedora");
  await page.getByLabel(/Tienda 1/).check();
  await page.getByLabel("Contraseña inicial").fill(claveInicial);
  await page.getByRole("button", { name: "Crear usuario" }).click();

  await expect(page.getByTestId("mensaje-ok")).toContainText("Usuario creado");
  await expect(page.getByRole("heading", { name: "Prueba Nueva" })).toBeVisible();

  // Editar el nombre.
  await page.getByLabel("Nombre completo").fill("Prueba Editada");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();

  // Un usuario duplicado da un mensaje claro.
  await page.goto("/usuarios/nuevo");
  await page.getByLabel("Nombre completo").fill("Otra");
  await page.getByLabel("Usuario", { exact: true }).fill(usuario);
  await page.getByLabel("Rol").selectOption("contador");
  await page.getByLabel("Contraseña inicial").fill(claveInicial);
  await page.getByRole("button", { name: "Crear usuario" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("Ya existe alguien con ese usuario.");
  // Lo escrito no se pierde tras el error (salvo la contraseña).
  await expect(page.getByLabel("Nombre completo")).toHaveValue("Otra");
  await expect(page.getByLabel("Usuario", { exact: true })).toHaveValue(usuario);

  // Restablecer contraseña: el usuario entra con la temporal y debe cambiarla.
  await page.goto("/usuarios");
  await page.getByTestId(`fila-${usuario}`).getByRole("link").click();
  await page.getByLabel("Contraseña temporal").fill("Temporal-12345");
  await page.getByRole("button", { name: "Restablecer contraseña" }).click();
  await expect(page.getByText("Contraseña temporal guardada")).toBeVisible();

  const otra = await browser.newPage();
  await otra.goto("/ingresar");
  await otra.getByLabel("Usuario o correo").fill(usuario);
  await otra.getByLabel("Contraseña").fill("Temporal-12345");
  await otra.getByRole("button", { name: "Ingresar" }).click();
  await expect(otra).toHaveURL(/\/cambiar-clave/);

  // Desactivar: su sesión abierta muere y ya no puede entrar.
  await page.getByRole("button", { name: "Desactivar usuario" }).click();
  await expect(page.getByText("Usuario desactivado")).toBeVisible();
  await otra.goto("/cambiar-clave");
  await expect(otra).toHaveURL(/\/ingresar/);
  await otra.close();

  await page.goto("/usuarios?estado=inactivos");
  await expect(page.getByTestId(`fila-${usuario}`)).toContainText("Inactivo");
});

test("el admin no puede desactivarse a sí mismo", async ({ page }) => {
  await ingresarComo(page, "admin");
  await page.goto("/usuarios");
  await page.getByTestId(`fila-${USUARIOS_E2E.admin.usuario}`).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "E2E admin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Desactivar usuario" })).toHaveCount(0);
});

test("la encargada define su PIN en Mi cuenta, confirmando con su contraseña", async ({ page }) => {
  await ingresarComo(page, "encargada");
  await menu(page).getByRole("link", { name: "Mi cuenta" }).click();

  await page.getByLabel("PIN", { exact: true }).fill("123456");
  await page.getByLabel("Repite el PIN").fill("123456");
  await page.getByLabel("Tu contraseña").fill("no-es-la-clave");
  await page.getByRole("button", { name: /PIN/ }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("Tu contraseña no es correcta.");

  // Por seguridad, tras un error los campos del PIN quedan vacíos: se escriben de nuevo.
  await page.getByLabel("PIN", { exact: true }).fill("123456");
  await page.getByLabel("Repite el PIN").fill("123456");
  await page.getByLabel("Tu contraseña").fill(claveDe("encargada"));
  await page.getByRole("button", { name: /PIN/ }).click();
  await expect(page.getByTestId("mensaje-ok")).toHaveText("PIN guardado.");
});

test("una vendedora no tiene PIN en Mi cuenta", async ({ page }) => {
  await ingresarComo(page, "vendedora");
  await page.goto("/mi-cuenta");
  await expect(page.getByRole("heading", { name: "Mi cuenta" })).toBeVisible();
  await expect(page.getByText("PIN de aprobación")).toHaveCount(0);
});
