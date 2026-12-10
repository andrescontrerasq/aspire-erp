// Aviso de la reconciliación de la web en el encabezado (docs/modulos/tienda.md, sección 8.1;
// entrega 1.6): un informe atrasado con diferencias avisa a operaciones que «no corrió» y cuántas
// diferencias corrigió; al marcarlo como visto se van las diferencias, y con el informe del día se
// va el resto. Sin la API: el informe se guarda con `core`, como lo haría `apps/api`.
import {
  avisoReconciliacion,
  cerrarConexion,
  crearTokenServicio,
  desactivarTokenServicio,
  diaEnLima,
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
  const { id: token } = await crearTokenServicio({ nombre });
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);
  // Un informe de hace tres días, con 2 diferencias de precio y 1 de producto.
  await registrarReconciliacion(token, {
    fecha: diaEnLima(hace(3)),
    corrioEn: hace(3),
    diferencias: { producto: 1, precio: 2, disponibilidad: 0, tarifa_envio: 0 },
  });

  // El aviso del encabezado suma los informes de TODOS los tokens activos. Si la base local tiene
  // otro (el de la tienda local) con un informe reciente o con diferencias sin ver, el escenario no
  // se puede armar, y no se desactivan tokens ajenos: se salta y se dice por qué.
  const operaciones = await actorDe("operaciones");
  const global = await avisoReconciliacion(operaciones);
  const propio = await avisoReconciliacion(operaciones, { tokens: [token] });
  test.skip(
    JSON.stringify(global) !== JSON.stringify(propio),
    "Otro token de servicio activo tiene informes recientes o diferencias sin ver: el aviso no depende solo de esta prueba",
  );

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
  const diferencias = aviso.getByTestId("reconciliacion-diferencias");
  await expect(diferencias).toContainText("corrigió 3 diferencias");
  await expect(diferencias).toContainText("precios: 2 · productos: 1");

  await diferencias.getByRole("button", { name: "Marcar como visto" }).click();
  await expect(page.getByTestId("reconciliacion-diferencias")).toHaveCount(0);
  await expect(page.getByTestId("reconciliacion-no-corrio")).toBeVisible();

  // Llega el informe de hoy, sin diferencias: el aviso se va.
  await registrarReconciliacion(token, {
    fecha: diaEnLima(new Date()),
    corrioEn: new Date(),
    diferencias: { producto: 0, precio: 0, disponibilidad: 0, tarifa_envio: 0 },
  });
  await page.reload();
  await expect(page.getByTestId("usuario-actual")).toBeVisible();
  await expect(page.getByTestId("aviso-reconciliacion")).toHaveCount(0);
});
