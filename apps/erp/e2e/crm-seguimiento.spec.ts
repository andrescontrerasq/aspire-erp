// Seguimiento del CRM (docs/modulos/crm.md, sección 13; entrega 8.3d): la vendedora cierra su tarea
// desde «Tareas» y el admin arma y lanza una campaña y ve su resultado.
import { cerrarConexion, crearCliente, crearTareaManual, diaEnLima } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, menu, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));
const enDias = (n: number) => diaEnLima(new Date(Date.now() + n * 24 * 60 * 60 * 1000));

test("la vendedora ve su tarea con WhatsApp y la cierra con el resultado", async ({ page }) => {
  const admin = await actorDe("admin");
  const vendedora = await actorDe("vendedora");
  const nombre = `Cliente Tarea E2E ${sufijo(5)}`;
  const cliente = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre,
    telefono: "987654321",
    email: null,
    direccion: null,
    aceptaMarketing: false,
  });
  await crearTareaManual(admin, {
    clienteId: cliente.id,
    motivo: "Avisar que llegó la talla 42",
    venceEl: enDias(3),
    asignadaA: vendedora.id,
    localId: vendedora.locales[0] ?? null,
  });

  await ingresarComo(page, "vendedora");
  await (await menu(page)).getByRole("link", { name: "Tareas" }).click();
  await expect(page.getByRole("heading", { name: "Tareas" })).toBeVisible();
  const fila = page.getByTestId("fila-tarea").filter({ hasText: nombre });
  await expect(fila).toContainText("Avisar que llegó la talla 42");
  // Sin consentimiento de marketing: el aviso de S2.
  await expect(fila).toContainText("escríbele solo por lo que pidió");
  await expect(fila.getByTestId("boton-whatsapp")).toHaveAttribute("href", /wa\.me\/51987654321/);
  // La vendedora no ve la pestaña del equipo.
  await expect(page.getByRole("link", { name: "Del equipo" })).toHaveCount(0);

  await fila.getByLabel("Resultado").selectOption("respondio");
  await fila.getByRole("button", { name: "Cerrar tarea" }).click();
  await expect(page.getByTestId("fila-tarea").filter({ hasText: nombre })).toHaveCount(0);
  await page.goto("/clientes/tareas?estado=hecha");
  await expect(page.getByTestId("fila-tarea").filter({ hasText: nombre })).toBeVisible();
});

test("el admin arma una campaña, la lanza y ve su resultado", async ({ page }) => {
  const nombre = `Campaña E2E ${sufijo(5)}`;
  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Campañas" }).click();
  await expect(page.getByRole("heading", { name: "Campañas" })).toBeVisible();

  await page.getByLabel("Nombre").fill(nombre);
  await page.getByLabel("Nuevo").check();
  await page.getByLabel("Fecha límite de las tareas").fill(enDias(14));
  await page.getByRole("button", { name: "Guardar borrador" }).click();

  await expect(page.getByRole("heading", { name: nombre })).toBeVisible();
  await expect(page.getByTestId("estado-campana")).toContainText("Borrador");
  await expect(page.getByTestId("previa-campana")).toContainText("cliente");

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Lanzar campaña" }).click();
  await expect(page.getByText(/Campaña lanzada/)).toBeVisible();
  await expect(page.getByTestId("estado-campana")).toContainText("Lanzada");
  await expect(page.getByTestId("resultado-campana")).toContainText("Objetivo");
  await expect(page.getByRole("link", { name: "Descargar en Excel" })).toBeVisible();

  // La encargada no arma campañas.
  await ingresarComo(page, "encargada");
  await page.goto("/clientes/campanas");
  await expect(page.getByRole("heading", { name: "Nueva campaña" })).toHaveCount(0);
});
