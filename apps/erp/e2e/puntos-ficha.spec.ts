// Puntos en la ficha del cliente y parámetros (docs/modulos/puntos.md, entrega 7.1d-b): la
// encargada inscribe con los términos y retira; el admin ajusta con motivo y ve los parámetros.
import { cerrarConexion, crearCliente } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, rucAlAzar, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

async function clienteNuevo(tipoDocumento: "1" | "6" = "1") {
  return crearCliente(await actorDe("admin"), {
    tipoDocumento,
    numeroDocumento: tipoDocumento === "1" ? dniAlAzar() : rucAlAzar(),
    nombre: `Cliente Ficha Puntos ${sufijo(5)}`,
    telefono: null,
    email: null,
    direccion: tipoDocumento === "6" ? "Av. Prueba 123, Lima" : null,
    aceptaMarketing: false,
  });
}

test("la encargada inscribe al cliente desde la ficha, el admin ajusta y la encargada lo retira", async ({
  page,
}) => {
  const cliente = await clienteNuevo();

  await ingresarComo(page, "encargada");
  await page.goto(`/clientes/${cliente.id}`);
  const bloque = page.getByTestId("puntos-ficha");
  await expect(bloque.getByTestId("puntos-estado")).toHaveText("No está en el programa.");

  // Sin marcar los términos no se inscribe (PT-38).
  await bloque.getByRole("button", { name: "Inscribir en el programa" }).click();
  await expect(bloque).toContainText("debe aceptar los términos");
  await bloque.getByLabel("El cliente acepta los términos del programa").check();
  await bloque.getByRole("button", { name: "Inscribir en el programa" }).click();
  await expect(bloque.getByTestId("puntos-estado")).toContainText("En el programa desde");
  await expect(bloque.getByTestId("puntos-saldo")).toHaveText("0");
  // La encargada no ajusta (solo admin).
  await expect(bloque.getByRole("button", { name: "Registrar ajuste" })).toHaveCount(0);

  // El admin suma 120 con motivo; sin motivo no deja.
  await ingresarComo(page, "admin");
  await page.goto(`/clientes/${cliente.id}`);
  await bloque.getByLabel("Puntos", { exact: true }).fill("120");
  await bloque.getByRole("button", { name: "Registrar ajuste" }).click();
  await expect(bloque).toContainText("Escribe el motivo del ajuste");
  await bloque.getByLabel("Motivo").fill("Compensación e2e");
  await bloque.getByRole("button", { name: "Registrar ajuste" }).click();
  await expect(bloque).toContainText("Ajuste registrado.");
  await expect(bloque.getByTestId("puntos-saldo")).toHaveText("120");
  await expect(bloque.getByTestId("puntos-disponible")).toHaveText("120");
  await expect(bloque.getByTestId("puntos-movimientos")).toContainText("Compensación e2e");

  // La encargada lo retira: pierde los 120 (PP-2).
  await ingresarComo(page, "encargada");
  await page.goto(`/clientes/${cliente.id}`);
  page.once("dialog", (d) => void d.accept());
  await bloque.getByRole("button", { name: "Retirar del programa" }).click();
  await expect(bloque.getByTestId("puntos-estado")).toContainText("Se retiró del programa");
  await expect(bloque.getByTestId("puntos-saldo")).toHaveText("0");
  await expect(bloque.getByTestId("puntos-movimientos")).toContainText("Retiro del programa-120");
});

test("un cliente con RUC no se inscribe y el contador no ve los puntos", async ({ page }) => {
  const empresa = await clienteNuevo("6");
  await ingresarComo(page, "encargada");
  await page.goto(`/clientes/${empresa.id}`);
  const bloque = page.getByTestId("puntos-ficha");
  await expect(bloque).toContainText("Solo se inscribe un cliente con DNI o carné de extranjería.");
  await expect(bloque.getByRole("button", { name: "Inscribir en el programa" })).toHaveCount(0);

  await ingresarComo(page, "contador");
  await page.goto(`/clientes/${empresa.id}`);
  await expect(page.getByTestId("puntos-ficha")).toHaveCount(0);
});

test("el admin ve los parámetros de puntos y no puede guardar un múltiplo que no da S/ 0.10", async ({
  page,
}) => {
  await ingresarComo(page, "admin");
  await page.goto("/maestros/puntos");
  await expect(page.getByRole("heading", { name: "Parámetros de puntos" })).toBeVisible();
  await expect(page.getByLabel("Valor de un punto (S/)")).toHaveValue(/^0\.0\d+$/);
  const multiplo = page.getByLabel("Se canjea de (puntos en puntos)");
  // PP-5: con S/ 0.02 por punto, de 3 en 3 vale S/ 0.06 y no se puede repartir en décimos.
  await page.getByLabel("Valor de un punto (S/)").fill("0.02");
  await multiplo.fill("3");
  await page.getByLabel("Mínimo de puntos para canjear").fill("102");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Guardar parámetros" }).click();
  await expect(
    page.getByText("El múltiplo de canje debe valer un múltiplo de S/ 0.10."),
  ).toBeVisible();
  await expect(multiplo).toHaveValue("3");

  // La encargada no entra.
  await ingresarComo(page, "encargada");
  await page.goto("/maestros/puntos");
  await expect(page.getByRole("heading", { name: "Parámetros de puntos" })).toHaveCount(0);
});
