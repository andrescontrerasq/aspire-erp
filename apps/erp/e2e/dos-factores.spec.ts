// Doble factor con app autenticadora (docs/modulos/acceso.md, sección 13). La prueba hace de
// celular: lee la clave de la pantalla (o la de la corrida) y calcula el código como la app.
import { cerrarConexion, codigoTotp } from "@aspire/core";
import { expect, test, type Page } from "@playwright/test";
import { actorDe, ingresarComo } from "./ayudas";
import {
  USUARIOS_E2E,
  claveDe,
  claveTotpDe,
  codigosRespaldoDe,
  pinDe,
  type ClaveUsuarioE2E,
} from "./preparar";

test.afterAll(async () => {
  await cerrarConexion();
});

async function conClave(page: Page, quien: ClaveUsuarioE2E) {
  await page.context().clearCookies();
  await page.goto("/ingresar");
  await page.getByLabel("Usuario o correo").fill(USUARIOS_E2E[quien].usuario);
  await page.getByLabel("Contraseña").fill(claveDe(quien));
  await page.getByRole("button", { name: "Ingresar" }).click();
}

test("«Salir» cierra la sesión en los dos pasos de la configuración del 2FA", async ({ page }) => {
  test.slow();
  const salir = async () => {
    await page.getByRole("button", { name: "Salir" }).click();
    await expect(page).toHaveURL(/\/ingresar/);
    await page.goto("/configurar-2fa");
    await expect(page).toHaveURL(/\/ingresar/);
  };

  // Paso 1: la página llega armada del servidor.
  await conClave(page, "dosfa");
  await expect(page).toHaveURL(/\/configurar-2fa/);
  await salir();

  // Pasos 2 y 3: el código QR ya está en pantalla.
  await conClave(page, "dosfa");
  await page.getByLabel("Tu contraseña").fill(claveDe("dosfa"));
  await page.getByRole("button", { name: "Mostrar el código QR" }).click();
  await expect(page.getByTestId("qr-2fa").locator("svg")).toBeVisible();
  await salir();
});

test("2F-01 y 2F-02: el contador configura su app, guarda sus códigos y luego entra con código", async ({
  page,
}) => {
  test.slow();
  await conClave(page, "dosfa");
  await expect(page).toHaveURL(/\/configurar-2fa/);
  // Cualquier otra URL lo regresa a configurar.
  await page.goto("/catalogo/productos");
  await expect(page).toHaveURL(/\/configurar-2fa/);
  await page.goto("/mi-cuenta");
  await expect(page).toHaveURL(/\/configurar-2fa/);

  await page.getByLabel("Tu contraseña").fill("no-es-la-clave");
  await page.getByRole("button", { name: "Mostrar el código QR" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("Tu contraseña no es correcta.");
  await page.getByLabel("Tu contraseña").fill(claveDe("dosfa"));
  await page.getByRole("button", { name: "Mostrar el código QR" }).click();
  await expect(page.getByTestId("qr-2fa").locator("svg")).toBeVisible();

  await page.getByText("¿No puedes escanear? Escribe la clave").click();
  const clave = (await page.getByTestId("clave-2fa").innerText()).replace(/\s/g, "");
  expect(clave).toMatch(/^[A-Z2-7]{32,}$/);

  // 2F-03: un código de otro momento no activa nada.
  await page
    .getByLabel("Código de 6 dígitos")
    .fill(codigoTotp(clave, new Date(Date.now() - 3_600_000)));
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("El código no es correcto.");

  await page.getByLabel("Código de 6 dígitos").fill(codigoTotp(clave));
  await page.getByRole("button", { name: "Confirmar" }).click();
  const codigos = page.getByTestId("codigos-respaldo").getByRole("listitem");
  await expect(codigos).toHaveCount(10);
  await page.getByRole("link", { name: "Ya los guardé, continuar" }).click();
  await expect(page.getByTestId("usuario-actual")).toContainText("E2E dosfa");

  // 2F-04: el siguiente ingreso pide el código de la app.
  await conClave(page, "dosfa");
  await expect(page).toHaveURL(/\/ingresar\/codigo/);
  await page.getByLabel("Código de 6 dígitos").fill(codigoTotp(clave));
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page.getByTestId("usuario-actual")).toContainText("E2E dosfa");
});

test("2F-07: entra con un código de respaldo, le quedan 9 y genera códigos nuevos", async ({
  page,
}) => {
  const [usado] = codigosRespaldoDe("dosfa_respaldo");
  const clave = claveTotpDe("dosfa_respaldo")!;
  await conClave(page, "dosfa_respaldo");
  await expect(page).toHaveURL(/\/ingresar\/codigo/);

  await page
    .getByLabel("Código de 6 dígitos")
    .fill(codigoTotp(clave, new Date(Date.now() - 3_600_000)));
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText("El código no es correcto.");

  await page.getByRole("button", { name: "Usar un código de respaldo" }).click();
  await page.getByLabel("Código de respaldo").fill(usado!);
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page).toHaveURL(/\/mi-cuenta\?respaldo=usado/);
  await expect(page.getByTestId("aviso-respaldo")).toContainText("Te quedan 9");

  // El mismo código ya no sirve.
  await conClave(page, "dosfa_respaldo");
  await page.getByRole("button", { name: "Usar un código de respaldo" }).click();
  await page.getByLabel("Código de respaldo").fill(usado!);
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText(
    "Ese código de respaldo no es válido o ya se usó.",
  );
  await page.getByRole("button", { name: "Usar el código de la app" }).click();
  await page.getByLabel("Código de 6 dígitos").fill(codigoTotp(clave));
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page.getByTestId("usuario-actual")).toBeVisible();

  // Mi cuenta: 10 códigos nuevos con un código de la app y la contraseña.
  await page.goto("/mi-cuenta");
  await expect(page.getByTestId("estado-2fa")).toContainText("Te quedan 9 códigos");
  await page.getByLabel("Código de tu app").fill(codigoTotp(clave));
  await page.getByLabel("Tu contraseña").fill(claveDe("dosfa_respaldo"));
  await page.getByRole("button", { name: "Generar 10 códigos nuevos" }).click();
  await expect(page.getByTestId("codigos-respaldo").getByRole("listitem")).toHaveCount(10);
});

test("2F-09 y 2F-10: otro admin quita el 2FA con su PIN; el suyo no se lo puede quitar", async ({
  page,
  browser,
}) => {
  // El contador tiene una sesión abierta en otro navegador.
  const otro = await browser.newPage();
  await ingresarComo(otro, "dosfa_quitar");

  await ingresarComo(page, "dosfa_admin");
  const objetivo = await actorDe("dosfa_quitar");
  await page.goto(`/usuarios/${objetivo.id}`);
  await expect(page.getByTestId("estado-2fa")).toContainText("Activo");
  await page.getByLabel("Tu PIN de aprobación").fill("000000");
  await page.getByRole("button", { name: "Quitar 2FA" }).click();
  await expect(page.getByTestId("mensaje-error")).toHaveText("El PIN no es correcto.");
  await page.getByLabel("Tu PIN de aprobación").fill(pinDe());
  await page.getByRole("button", { name: "Quitar 2FA" }).click();
  // La ficha se vuelve a pintar sin el formulario: ya no hay nada que quitar.
  await expect(page.getByTestId("estado-2fa")).toContainText("Pendiente");

  // Su sesión se cerró; al entrar configura de nuevo.
  await otro.goto("/");
  await expect(otro).toHaveURL(/\/ingresar/);
  await conClave(otro, "dosfa_quitar");
  await expect(otro).toHaveURL(/\/configurar-2fa/);
  await otro.close();

  // 2F-10: en su propia ficha no hay «Quitar 2FA».
  const propio = await actorDe("dosfa_admin");
  await page.goto(`/usuarios/${propio.id}`);
  await expect(page.getByTestId("estado-2fa")).toContainText("Activo");
  await expect(page.getByRole("button", { name: "Quitar 2FA" })).toHaveCount(0);
});

test("2F-08: una vendedora entra sin código", async ({ page }) => {
  await conClave(page, "vendedora");
  await expect(page.getByTestId("usuario-actual")).toContainText("E2E vendedora");
});

test("2F-12: las rutas HTTP del plugin no existen", async ({ page }) => {
  // Con sesión, para pasar el proxy (que sin cookie manda a /ingresar) y llegar al router de Next.
  await ingresarComo(page, "vendedora");
  for (const ruta of [
    "/api/auth/two-factor/enable",
    "/api/auth/two-factor/verify-totp",
    "/api/auth/two-factor/verify-backup-code",
    "/api/auth/two-factor/disable",
    "/api/auth/two-factor/generate-backup-codes",
  ]) {
    const respuesta = await page.request.post(ruta, {
      data: { code: "123456" },
      maxRedirects: 0,
    });
    expect(respuesta.status(), ruta).toBe(404);
  }
});
