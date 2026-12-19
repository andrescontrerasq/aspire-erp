// Tarifario de envío (docs/modulos/envios.md, entrega 4: pantallas y E2): el admin arma una zona
// en Maestros → Envíos y el pedido por chat precarga su tarifa al escribir el distrito.
import { quitarDestinoEnvio } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, menu, sufijo } from "./ayudas";

// Un distrito que el tarifario de demo no usa: cada corrida lo suelta antes de empezar.
const PUNTA_NEGRA = { codigo: "150127", nombre: "Punta Negra" };

// Las dos pruebas en el mismo worker y en orden: con `fullyParallel`, cada worker corre su propio
// `beforeAll`, y el del otro worker soltaba Punta Negra a mitad de la primera prueba.
test.describe.configure({ mode: "default" });

test.beforeAll(async () => {
  await quitarDestinoEnvio(await actorDe("admin"), PUNTA_NEGRA.codigo);
});

test("el admin crea una zona, le agrega un distrito y cambia su tarifa; el chat la precarga", async ({
  page,
}) => {
  const nombre = `Playa ${sufijo(4)}`;
  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Envíos" }).click();
  await expect(page.getByRole("heading", { name: "Envíos", level: 1 })).toBeVisible();

  await page.getByLabel("Nombre").fill(nombre);
  await page.getByLabel("Tarifa (S/, con IGV)").fill("18.50");
  await page.getByLabel("Envío gratis desde (S/)").fill("300");
  await page.getByLabel("Llega en, como mínimo (días hábiles)").fill("2");
  await page.getByLabel("Como máximo (días hábiles)").fill("3");
  await page.getByRole("button", { name: "Crear zona" }).click();
  await expect(page.getByRole("heading", { name: nombre })).toBeVisible();
  await expect(page.getByTestId("tarifa-vigente")).toContainText("S/ 18.50");
  await expect(page.getByTestId("tarifa-vigente")).toContainText("2 a 3 días hábiles");

  await page.getByRole("checkbox", { name: PUNTA_NEGRA.nombre }).check();
  await page.getByRole("button", { name: "Agregar marcados" }).click();
  await expect(page.getByTestId(`destino-${PUNTA_NEGRA.codigo}`)).toBeVisible();

  // Una tarifa que no es múltiplo de S/ 0.10 se rechaza; la buena deja la anterior en el historial.
  page.on("dialog", (d) => void d.accept());
  await page.getByLabel("Tarifa (S/, con IGV)").fill("15.55");
  await page.getByRole("button", { name: "Guardar tarifa nueva" }).click();
  await expect(page.getByTestId("mensaje-error")).toBeVisible();
  await page.getByLabel("Tarifa (S/, con IGV)").fill("15.50");
  await page.getByRole("button", { name: "Guardar tarifa nueva" }).click();
  await expect(page.getByTestId("tarifa-vigente")).toContainText("S/ 15.50");
  await expect(page.getByRole("cell", { name: "Vigente" })).toHaveCount(1);
  await expect(page.getByRole("cell", { name: "S/ 18.50" })).toBeVisible();

  await page.goto("/maestros/envios");
  await expect(page.getByTestId(`zona-${nombre}`)).toContainText("S/ 15.50");

  // La vendedora online escribe el distrito y el envío se precarga; puede escribir otro monto.
  await ingresarComo(page, "ventas_online");
  await page.goto("/ventas/pedidos/nuevo");
  await page.getByLabel("Distrito").fill("punta negra");
  await expect(page.getByTestId("sugerencia-envio")).toContainText(`${nombre}: S/ 15.50`);
  await expect(page.getByLabel("Costo de envío (con IGV)")).toHaveValue("15.50");
  await page.getByLabel("Costo de envío (con IGV)").fill("25");
  await expect(page.getByRole("button", { name: "Usar S/ 15.50" })).toBeVisible();
  await page.getByRole("button", { name: "Usar S/ 15.50" }).click();
  await expect(page.getByLabel("Costo de envío (con IGV)")).toHaveValue("15.50");

  // Un lugar que no está en el tarifario se escribe a mano, como antes.
  await page.getByLabel("Distrito").fill("Urb. Los Álamos");
  await expect(page.getByTestId("sugerencia-envio")).toContainText("escribe el envío a mano");
});

test("solo el admin gestiona el tarifario", async ({ page }) => {
  await ingresarComo(page, "gerente");
  await expect((await menu(page)).getByRole("link", { name: "Envíos" })).toHaveCount(0);
  await page.goto("/maestros/envios");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});
