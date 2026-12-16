// Derecho de cancelación (docs/modulos/clientes.md, sección 14; entrega 8.4c): el admin registra la
// solicitud, ve el aviso del encabezado y anonimiza escribiendo ANONIMIZAR; la encargada no ve el
// bloque. Los comprobantes no se tocan (eso lo cubren las pruebas de integración).
import { cerrarConexion, crearCliente } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

test("el admin registra la solicitud y anonimiza la ficha", async ({ page }) => {
  const marca = sufijo(5);
  const nombre = `Rosa Cancela ${marca}`;
  const c = await crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre,
    telefono: "987654321",
    email: `rosa.${marca.toLowerCase()}@example.com`,
    direccion: "Jr. Las Flores 123",
    aceptaMarketing: true,
  });

  // C1: la encargada no ve el bloque.
  await ingresarComo(page, "encargada");
  await page.goto(`/clientes/${c.id}`);
  await expect(page.getByRole("heading", { name: nombre })).toBeVisible();
  await expect(page.getByTestId("cancelacion-datos")).toHaveCount(0);

  await ingresarComo(page, "admin");
  await page.goto(`/clientes/${c.id}`);
  const bloque = page.getByTestId("cancelacion-datos");
  await bloque.getByLabel("Por dónde llegó").selectOption("correo");
  await bloque
    .getByLabel("Cómo se verificó que es el titular")
    .fill("Escribió desde el correo de la ficha (e2e)");
  await bloque.getByRole("button", { name: "Registrar solicitud" }).click();
  await expect(bloque.getByTestId("solicitud")).toContainText("Por correo");
  await expect(bloque.getByTestId("solicitud")).toContainText("quedan 10 días hábiles");

  // C3: el aviso del encabezado aparece.
  await page.reload();
  await expect(page.getByTestId("aviso-cancelacion-datos")).toBeVisible();

  // C13: sin la palabra exacta no anonimiza.
  await bloque.getByLabel("Escribe ANONIMIZAR para confirmar").fill("anonimizar");
  await bloque.getByRole("button", { name: "Anonimizar datos" }).click();
  await expect(bloque.getByTestId("mensaje-error")).toContainText("ANONIMIZAR");
  await bloque.getByLabel("Escribe ANONIMIZAR para confirmar").fill("ANONIMIZAR");
  await bloque.getByRole("button", { name: "Anonimizar datos" }).click();

  await expect(page).toHaveURL(new RegExp(`/clientes/${c.id}\\?anonimizada=1`));
  await expect(page.getByTestId("ficha-anonimizada")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Cliente anonimizado/ })).toBeVisible();
  await expect(page.getByText(nombre)).toHaveCount(0);
  await expect(page.getByText("987654321")).toHaveCount(0);
  await expect(bloque.getByTestId("solicitud")).toContainText("Atendida");
  await expect(page.getByRole("button", { name: /Reactivar cliente/ })).toHaveCount(0);

  // C14: ya no sale en la lista de clientes.
  await page.goto(`/clientes?nombre=${encodeURIComponent(nombre)}`);
  await expect(page.getByText(nombre)).toHaveCount(0);
});
