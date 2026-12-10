// Aviso de eventos fallidos en el encabezado (docs/modulos/tienda.md, sección 8, punto 29; entrega
// 1.3 del roadmap maestro): un evento que la tienda rechazó (422) avisa a operaciones, que lo
// reintenta, y el aviso desaparece. Sin worker: el evento se toma y se falla con `core`.
import { cerrarConexion, publicarEnWeb, registrarFalloDeEnvio, tomarLote } from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, crearProductoConCore, ingresarComo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

test("operaciones ve el evento rechazado por la tienda y lo reintenta", async ({ page }) => {
  const { id } = await crearProductoConCore({ tallas: ["M"], colores: [], precio: "45.00" });
  await publicarEnWeb(await actorDe("admin"), id, true, null);
  const [evento] = await tomarLote({ entidades: [id] });
  if (!evento) throw new Error("Publicar no dejó el evento del producto.");
  await registrarFalloDeEnvio({
    id: evento.id,
    estadoHttp: 422,
    error: "La tienda respondió 422.",
  });

  // La encargada no lo ve.
  await ingresarComo(page, "encargada");
  await page.goto("/");
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
  await expect(page.getByTestId("aviso-eventos-tienda")).toHaveCount(0);

  await ingresarComo(page, "operaciones");
  await page.goto("/");
  const aviso = page.getByTestId("aviso-eventos-tienda");
  await expect(aviso).toContainText(/no lleg(ó|aron) a la tienda web/);
  await expect(aviso).toContainText("productos");
  await expect(aviso).toContainText("«La tienda respondió 422»");

  await aviso.getByRole("button", { name: "Reintentar" }).click();
  await page.getByRole("button", { name: "Sí, reintentar" }).click();
  await expect(page.getByTestId("aviso-eventos-tienda")).toHaveCount(0);
});
