// Aviso de la reconciliación de la web en el encabezado (docs/modulos/tienda.md, sección 8.1;
// entrega 1.6 y caso 8): un token atrasado con diferencias avisa a operaciones que «no corrió»,
// nombrando ese token, y cuántas diferencias corrigió; al marcarlo como visto se van las
// diferencias, y con el informe del día ese token sale del aviso. Sin la API: el informe se guarda
// con `core`, como lo haría `apps/api`.
//
// «No corrió» se mira por token, así que otros tokens activos (el de la tienda local, al día o no)
// no estorban: la prueba busca su propio token por nombre.
import {
  cerrarConexion,
  crearTokenServicio,
  desactivarTokenServicio,
  diaEnLima,
  marcarReconciliacionVista,
  registrarReconciliacion,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { actorDe, ingresarComo } from "./ayudas";

const nombre = `e2e-reconc-${randomBytes(4).toString("hex")}`;

test.afterAll(async () => {
  // Sus informes dejan de contar para el aviso.
  await desactivarTokenServicio(nombre);
  await cerrarConexion();
});

test("operaciones ve la reconciliación que no corrió y la marca como vista", async ({ page }) => {
  // Las diferencias se suman entre todos los tokens: se parte sin diferencias pendientes de otros
  // (la base local puede traer las de la tienda), como lo haría operaciones con «Marcar como visto».
  await marcarReconciliacionVista(await actorDe("operaciones"));

  const { id: token } = await crearTokenServicio({ nombre });
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);
  // Un informe de hace tres días, con 2 diferencias de precio y 1 de producto.
  await registrarReconciliacion(token, {
    fecha: diaEnLima(hace(3)),
    corrioEn: hace(3),
    diferencias: { producto: 1, precio: 2, disponibilidad: 0, tarifa_envio: 0 },
  });

  // La encargada no lo ve.
  await ingresarComo(page, "encargada");
  await page.goto("/");
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
  await expect(page.getByTestId("aviso-reconciliacion")).toHaveCount(0);

  await ingresarComo(page, "operaciones");
  await page.goto("/");
  const aviso = page.getByTestId("aviso-reconciliacion");
  await expect(aviso.getByTestId("reconciliacion-no-corrio")).toContainText(
    "La reconciliación de la web no corrió",
  );
  const propio = aviso.locator(
    `[data-testid="reconciliacion-token-atrasado"][data-token="${nombre}"]`,
  );
  await expect(propio).toContainText(`El token ${nombre} no informa desde el`);
  const diferencias = aviso.getByTestId("reconciliacion-diferencias");
  await expect(diferencias).toContainText("corrigió 3 diferencias");
  await expect(diferencias).toContainText("precios: 2 · productos: 1");

  await diferencias.getByRole("button", { name: "Marcar como visto" }).click();
  await expect(page.getByTestId("reconciliacion-diferencias")).toHaveCount(0);
  await expect(propio).toBeVisible();

  // Llega el informe de hoy, sin diferencias: su token sale del aviso.
  await registrarReconciliacion(token, {
    fecha: diaEnLima(new Date()),
    corrioEn: new Date(),
    diferencias: { producto: 0, precio: 0, disponibilidad: 0, tarifa_envio: 0 },
  });
  await page.reload();
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
  await expect(propio).toHaveCount(0);
});
