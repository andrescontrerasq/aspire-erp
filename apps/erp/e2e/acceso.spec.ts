import { expect, test, type Page } from "@playwright/test";
import { escribirCodigoSiLoPide, cerrarSesion } from "./ayudas";
import { USUARIOS_E2E, claveDe } from "./preparar";

async function ingresar(page: Page, identificador: string, clave: string, desde?: string) {
  await page.goto(desde ? `/ingresar?desde=${encodeURIComponent(desde)}` : "/ingresar");
  await page.getByLabel("Usuario o correo").fill(identificador);
  await page.getByLabel("Contraseña").fill(clave);
  await page.getByRole("button", { name: "Ingresar" }).click();
}

test("sin sesión, el ERP manda a /ingresar", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/ingresar/);
  await expect(page.getByRole("button", { name: "Ingresar" })).toBeVisible();
});

test("tras ingresar vuelve a la página protegida que se pidió (desde)", async ({ page }) => {
  await page.goto("/catalogo/precios");
  await expect(page).toHaveURL(/\/ingresar\?desde=%2Fcatalogo%2Fprecios/);
  await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E.admin.usuario);
  await page.getByLabel("Contraseña").fill(claveDe("admin"));
  await page.getByRole("button", { name: "Ingresar" }).click();
  // El admin usa doble factor: el `desde` se conserva tras el código.
  await expect(page).toHaveURL(/\/ingresar\/codigo\?desde=%2Fcatalogo%2Fprecios/);
  await escribirCodigoSiLoPide(page, "admin");
  await expect(page).toHaveURL(/\/catalogo\/precios$/);
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
});

test("un desde externo se ignora y termina en el inicio", async ({ page }) => {
  for (const desde of ["//evil.com", "https://evil.com/", "/\\evil.com"]) {
    await page.goto(`/ingresar?desde=${encodeURIComponent(desde)}`);
    await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E.admin.usuario);
    await page.getByLabel("Contraseña").fill(claveDe("admin"));
    await page.getByRole("button", { name: "Ingresar" }).click();
    await escribirCodigoSiLoPide(page, "admin");
    await expect(page.getByTestId("usuario-actual")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    await cerrarSesion(page);
    await expect(page).toHaveURL(/\/ingresar/);
  }
});

test("la página lleva CSP con nonce y no se puede incrustar", async ({ page }) => {
  const respuesta = await page.goto("/ingresar");
  const csp = respuesta?.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(respuesta?.headers()["x-frame-options"]).toBe("DENY");
});

test("la CSP no bloquea nada de la propia app (scripts, estilos, fuentes)", async ({ page }) => {
  const bloqueos: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy/i.test(m.text())) bloqueos.push(m.text());
  });
  await ingresar(page, USUARIOS_E2E.admin.usuario, claveDe("admin"));
  // La pantalla del código tampoco debe tener bloqueos de CSP.
  await escribirCodigoSiLoPide(page, "admin");
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
  expect(bloqueos).toEqual([]);
});

test("ingresa con usuario, ve su nombre y cierra sesión", async ({ page }) => {
  await ingresar(page, USUARIOS_E2E.admin.usuario, claveDe("admin"));
  await escribirCodigoSiLoPide(page, "admin");
  await expect(page.getByTestId("usuario-actual")).toContainText("E2E admin");
  await expect(page.getByTestId("estado-base-datos")).toHaveText("Conectada");

  await cerrarSesion(page);
  await expect(page).toHaveURL(/\/ingresar/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/ingresar/);
});

test("ingresa también con correo, sin importar mayúsculas", async ({ page }) => {
  await ingresar(page, USUARIOS_E2E.admin.email.toUpperCase(), claveDe("admin"));
  await escribirCodigoSiLoPide(page, "admin");
  await expect(page.getByTestId("usuario-actual")).toContainText("E2E admin");
});

test("contraseña incorrecta: mensaje genérico, sin decir qué falló", async ({ page }) => {
  await ingresar(page, USUARIOS_E2E.admin.usuario, "no-es-la-clave");
  await expect(page.getByTestId("mensaje-error")).toHaveText("Usuario o contraseña incorrectos.");

  await ingresar(page, "usuario.que.no.existe", "no-es-la-clave");
  await expect(page.getByTestId("mensaje-error")).toHaveText("Usuario o contraseña incorrectos.");
});

test("el correo interno de quien no tiene correo no sirve para entrar", async ({ page }) => {
  await ingresar(page, "e2e.nueva@sin-correo.aspire.invalid", claveDe("nueva"));
  await expect(page.getByTestId("mensaje-error")).toHaveText("Usuario o contraseña incorrectos.");
});

test("cambio obligatorio de contraseña en el primer ingreso", async ({ page }) => {
  await ingresar(page, USUARIOS_E2E.nueva.usuario, claveDe("nueva"), "/catalogo/precios");
  await expect(page).toHaveURL(/\/cambiar-clave/);

  // No puede saltarse el cambio yendo al inicio.
  await page.goto("/");
  await expect(page).toHaveURL(/\/cambiar-clave/);
  // Al saltarse el cambio se pierde el `desde` de la URL: se vuelve a la página con él.
  await page.goto(`/cambiar-clave?desde=${encodeURIComponent("/catalogo/precios")}`);

  const nueva = `${claveDe("nueva")}-nueva`;
  await page.getByLabel("Contraseña actual").fill(claveDe("nueva"));
  await page.getByLabel("Contraseña nueva", { exact: true }).fill(nueva);
  await page.getByLabel("Repite la contraseña nueva").fill(nueva);
  await page.getByRole("button", { name: "Cambiar contraseña" }).click();

  // El cambio va primero; como es admin, sigue configurar el doble factor (acceso.md, 13.2.3),
  // y después se respeta `desde`. La configuración completa la prueba dos-factores.spec.ts.
  await expect(page).toHaveURL(/\/configurar-2fa\?desde=%2Fcatalogo%2Fprecios$/);
  await page.goto("/catalogo/precios");
  await expect(page).toHaveURL(/\/configurar-2fa/);
});

test("5 intentos fallidos bloquean al usuario aunque luego use la contraseña correcta", async ({
  page,
}) => {
  for (let i = 0; i < 4; i++) {
    await ingresar(page, USUARIOS_E2E.bloqueo.usuario, `incorrecta-${i}`);
    await expect(page.getByTestId("mensaje-error")).toHaveText("Usuario o contraseña incorrectos.");
  }
  await ingresar(page, USUARIOS_E2E.bloqueo.usuario, "incorrecta-5");
  await expect(page.getByTestId("mensaje-error")).toHaveText(/Demasiados intentos/);

  await ingresar(page, USUARIOS_E2E.bloqueo.usuario, claveDe("bloqueo"));
  await expect(page.getByTestId("mensaje-error")).toHaveText(/Demasiados intentos/);
});

test("un usuario que no existe se bloquea igual que uno que sí: no se delata qué cuentas hay", async ({
  page,
}) => {
  // Con su propia IP: los fallos de esta prueba no gastan el límite por IP que comparten las demás.
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.7" });
  const inexistente = `no.existe.${Date.now()}`;
  for (let i = 0; i < 4; i++) {
    await ingresar(page, inexistente, `incorrecta-${i}`);
    await expect(page.getByTestId("mensaje-error")).toHaveText("Usuario o contraseña incorrectos.");
  }
  await ingresar(page, inexistente, "incorrecta-5");
  await expect(page.getByTestId("mensaje-error")).toHaveText(/Demasiados intentos/);
});
