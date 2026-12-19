// Comisiones (docs/modulos/comisiones.md, secciones 6 a 8; entrega 10.3d): el admin marca quién
// comisiona, carga la meta y el esquema; la vendedora ve solo la suya en «Mi comisión»; quien no
// tiene permiso no ve las de otras.
import {
  cerrarConexion,
  crearTrabajador,
  ESQUEMA_DE_ARRANQUE,
  esquemaDelMes,
  guardarEsquema,
  listarLocales,
  listarTrabajadores,
  marcarComisiona,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, ingresarComo, menu, miEspacio } from "./ayudas";
import { USUARIOS_E2E } from "./preparar";

test.afterAll(async () => {
  await cerrarConexion();
});

const mesLima = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date()).slice(0, 7);

/** La ficha de la vendedora online de las e2e (se crea la primera vez), sin comisionar. */
async function fichaVentasOnline(): Promise<{ id: string; nombres: string }> {
  const admin = await actorDe("admin");
  const online = await actorDe("ventas_online");
  const existente = (await listarTrabajadores(admin, { incluirCesados: true })).find(
    (t) => t.usuario === USUARIOS_E2E.ventas_online.usuario,
  );
  let id = existente?.id;
  if (!id) {
    const tienda = (await listarLocales(admin)).find((l) => l.codigo === "TDA1");
    if (!tienda) throw new Error("Falta TDA1.");
    id = await crearTrabajador(
      admin,
      {
        nombres: "Online Comisiones E2E",
        tipoDocumento: "1",
        numeroDocumento: String(10_000_000 + Math.floor(Math.random() * 89_999_999)),
        telefono: null,
        emergenciaNombre: null,
        emergenciaTelefono: null,
        cargo: "Ventas online",
        localId: tienda.id,
        vinculo: "planilla",
        fechaIngreso: `${mesLima()}-01`,
        usuarioId: online.id,
      },
      null,
    );
  }
  await marcarComisiona(admin, id, false, null);
  return { id, nombres: existente?.nombres ?? "Online Comisiones E2E" };
}

test("el admin marca que comisiona y carga la meta; la vendedora ve Mi comisión", async ({
  page,
}) => {
  const mes = mesLima();
  if (!(await esquemaDelMes(mes))) {
    await guardarEsquema(
      await actorDe("admin"),
      {
        ...ESQUEMA_DE_ARRANQUE,
        tramos: [...ESQUEMA_DE_ARRANQUE.tramos],
        vigenteDesde: `${mes}-01`,
      },
      null,
    );
  }
  const ficha = await fichaVentasOnline();

  await ingresarComo(page, "admin");
  await page.goto(`/personal/${ficha.id}`);
  await expect(page.getByTestId("ficha-comisiona")).toContainText("No comisiona");
  await page.getByRole("button", { name: "Marcar que comisiona" }).click();
  await expect(page.getByText("Desde ahora comisiona.")).toBeVisible();
  await expect(page.getByTestId("ficha-comisiona")).toContainText("Comisiona.");

  await (await menu(page)).getByRole("link", { name: "Comisiones" }).click();
  await expect(page.getByTestId("estado-mes")).toContainText("Mes abierto");
  const fila = page.getByTestId(`comision-${ficha.nombres}`);
  // Mes ya empezado: el admin cambia la meta con motivo (CM-P9).
  await fila.getByLabel(`Meta de ${ficha.nombres}`, { exact: true }).fill("1000");
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(fila.getByText("pide un motivo", { exact: false })).toBeVisible();
  await fila.getByLabel(`Motivo del cambio de meta de ${ficha.nombres}`).fill("Meta de prueba");
  await fila.getByRole("button", { name: "Guardar" }).click();
  await expect(fila.getByText("Meta guardada.")).toBeVisible();

  const excel = await page.request.get(`/personal/comisiones/excel?mes=${mes}`);
  expect(excel.status()).toBe(200);
  expect(excel.headers()["content-type"]).toContain("spreadsheetml");

  await ingresarComo(page, "ventas_online");
  await (await miEspacio(page)).getByRole("link", { name: "Mi comisión" }).click();
  await expect(page.getByTestId("estado-mi-comision")).toContainText("Estimado al momento");
  // La meta (el estado puede repetir el monto como «te faltan S/ 1,000.00» si aún no vendió).
  await expect(page.getByRole("definition").filter({ hasText: /^S\/ 1,000\.00$/ })).toBeVisible();
  // Solo la suya: no ve la lista de comisiones.
  await expect(
    (await menu(page)).getByRole("link", { name: "Comisiones", exact: true }),
  ).toHaveCount(0);
  await page.goto("/personal/comisiones");
  await expect(page.getByTestId("sin-permiso")).toBeVisible();
});

test("el admin guarda un esquema futuro y lo anula; quien no comisiona lo ve en Mi comisión", async ({
  page,
}) => {
  page.on("dialog", (d) => void d.accept());
  const mesFuturo = `${2100 + Math.floor(Math.random() * 800)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, "0")}`;
  await ingresarComo(page, "admin");
  await page.goto("/personal/comisiones/esquema");
  await page.getByLabel("Vale desde (mes)").fill(mesFuturo);
  await page.getByRole("button", { name: "Guardar esquema" }).click();
  await expect(page.getByText("Esquema guardado.")).toBeVisible();
  const fila = page.getByTestId(`esquema-${mesFuturo}-01`);
  await expect(fila).toContainText("1.5 % desde el 100 %");
  await fila.getByRole("button", { name: "Anular" }).click();
  await expect(fila).toHaveClass(/line-through/);

  await ingresarComo(page, "vendedora");
  await (await miEspacio(page)).getByRole("link", { name: "Mi comisión" }).click();
  await expect(page.getByText("no está marcada para comisionar")).toBeVisible();

  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "Comisiones" }).click();
  await expect(page.getByTestId("estado-mes")).toBeVisible();
});
