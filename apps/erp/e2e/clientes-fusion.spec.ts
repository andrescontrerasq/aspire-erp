// Unir fichas duplicadas (docs/modulos/clientes.md, sección 13; entrega 8.1c): el admin busca la
// otra ficha, compara, elige el contacto y une con motivo; la absorbida avisa a cuál se unió.
import { cerrarConexion, crearCliente } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));

async function clienteNuevo(nombre: string, telefono: string | null) {
  return crearCliente(await actorDe("admin"), {
    tipoDocumento: "1",
    numeroDocumento: dniAlAzar(),
    nombre,
    telefono,
    email: null,
    direccion: null,
    aceptaMarketing: false,
  });
}

test("el admin une dos fichas y la absorbida dice a cuál se unió", async ({ page }) => {
  const marca = sufijo(5);
  const queda = await clienteNuevo(`Rosa Fusion ${marca}`, "987654321");
  const otra = await clienteNuevo(`Rosa Fusion Duplicada ${marca}`, "912345678");

  // La encargada no ve la acción (solo admin, F23).
  await ingresarComo(page, "encargada");
  await page.goto(`/clientes/${queda.id}`);
  await expect(page.getByRole("heading", { name: `Rosa Fusion ${marca}` })).toBeVisible();
  await expect(page.getByTestId("unir-ficha")).toHaveCount(0);

  await ingresarComo(page, "admin");
  await page.goto(`/clientes/${queda.id}`);
  await page.getByTestId("unir-ficha").click();
  await page.getByLabel("Documento o nombre").fill(otra.numeroDocumento);
  await page.getByRole("button", { name: "Buscar" }).click();
  const resultados = page.getByTestId("resultados-unir");
  await expect(resultados).toContainText(`Rosa Fusion Duplicada ${marca}`);
  await resultados.getByRole("link", { name: "Comparar" }).click();

  // Sin compras en ninguna, queda la más antigua (F2): la primera que se creó.
  const comparar = page.getByTestId("comparar-fichas");
  await expect(comparar).toBeVisible();
  const columnaQueda = comparar.locator(":scope > *").first();
  await expect(columnaQueda).toContainText("Queda");
  await expect(columnaQueda).toContainText(queda.numeroDocumento);

  // Se conserva el teléfono de la absorbida; sin motivo no une.
  await page.getByLabel("912345678 · se une").check();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Unir fichas" }).click();
  await expect(page.getByTestId("mensaje-error")).toContainText(/motivo/i);
  await page.getByLabel("Motivo (de 5 a 300 caracteres)").fill("DNI mal digitado en caja (e2e)");
  await page.getByLabel("912345678 · se une").check();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Unir fichas" }).click();

  await expect(page).toHaveURL(new RegExp(`/clientes/${queda.id}\\?unida=1`));
  await expect(page.getByText("Fichas unidas.")).toBeVisible();
  await expect(page.getByLabel("Teléfono (opcional)")).toHaveValue("912345678");

  // La absorbida queda desactivada, avisa a cuál se unió y no se reactiva.
  await page.goto(`/clientes/${otra.id}`);
  await expect(page.getByTestId("cliente-desactivado")).toBeVisible();
  const aviso = page.getByTestId("ficha-unida");
  await expect(aviso).toContainText(`Rosa Fusion ${marca}`);
  await expect(page.getByRole("button", { name: "Reactivar cliente" })).toHaveCount(0);
  await expect(page.getByTestId("unir-ficha")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guardar cambios" })).toHaveCount(0);
  await aviso.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/clientes/${queda.id}$`));
});
