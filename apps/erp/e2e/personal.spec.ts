// Personal y asistencia (docs/modulos/trabajador.md, sección 8; entrega 10.2d): marcar en el
// equipo de caja con DNI y PIN, la asistencia del día de la encargada con su corrección, la ficha
// nueva y los feriados del admin, y «Mi asistencia».
import {
  cerrarConexion,
  crearTrabajador,
  definirPinAsistencia,
  guardarHorario,
  listarLocales,
} from "@aspire/core";
import { expect, test } from "@playwright/test";
import { actorDe, cajaConTurnoYToken, ingresarComo, menu, miEspacio, sufijo } from "./ayudas";

test.afterAll(async () => {
  await cerrarConexion();
});

const dniAlAzar = () => String(10_000_000 + Math.floor(Math.random() * 89_999_999));
const hoyLima = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());

test("un trabajador sin usuario marca con DNI y PIN; la encargada lo ve y agrega su salida", async ({
  page,
}) => {
  const admin = await actorDe("admin");
  const tienda = (await listarLocales(admin)).find((l) => l.codigo === "TDA1");
  if (!tienda) throw new Error("Falta TDA1.");
  const nombres = `Apoyo E2E ${sufijo(5)}`;
  const dni = dniAlAzar();
  const hoy = hoyLima();
  const id = await crearTrabajador(
    admin,
    {
      nombres,
      tipoDocumento: "1",
      numeroDocumento: dni,
      telefono: null,
      emergenciaNombre: null,
      emergenciaTelefono: null,
      cargo: "Almacén",
      localId: tienda.id,
      vinculo: "planilla",
      fechaIngreso: hoy,
      usuarioId: null,
    },
    null,
  );
  await guardarHorario(
    admin,
    id,
    {
      vigenteDesde: hoy,
      dias: [1, 2, 3, 4, 5, 6, 7].map((diaSemana) => ({
        diaSemana,
        localId: tienda.id,
        entrada: "00:30",
        salida: "23:30",
      })),
    },
    null,
  );
  await definirPinAsistencia(admin, id, "120934", null);
  await cajaConTurnoYToken(page);

  // Marcar no pide sesión: la cookie del equipo dice la tienda.
  await page.goto("/marcar");
  await page.getByRole("radio", { name: "Con mi DNI y PIN" }).click();
  await page.getByLabel("DNI o carné").fill(dni);
  await page.getByLabel("PIN", { exact: true }).fill("000000");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByTestId("marca-error")).toBeVisible();
  await page.getByLabel("PIN", { exact: true }).fill("120934");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByTestId("marca-previa")).toContainText(`${nombres}: entrada`);
  await page.getByLabel(/elige un PIN nuevo/).fill("561278");
  await page.getByRole("button", { name: "Confirmar entrada" }).click();
  await expect(page.getByTestId("marca-hecha")).toContainText("Entrada marcada");

  // La encargada de TDA1 lo ve en la asistencia del día y le agrega la salida.
  await ingresarComo(page, "encargada");
  await (await menu(page)).getByRole("link", { name: "Asistencia", exact: true }).click();
  const fila = page.getByTestId(`asistencia-${nombres}`);
  await expect(fila).toContainText("Entrada");
  await expect(fila).toContainText("Trabajando");
  await fila.getByRole("link", { name: nombres }).click();
  await expect(page.getByRole("heading", { name: nombres })).toBeVisible();
  // Sin datos personales para la encargada.
  await expect(page.getByText(dni)).toHaveCount(0);
  await page.locator("#correccion-dia").fill(hoy);
  await page.locator("#correccion-tipo").selectOption("salida");
  await page.locator("#correccion-hora").fill("00:00");
  await page.locator("#correccion-motivo").fill("Olvidó marcar la salida");
  await page.getByRole("button", { name: "Agregar corrección" }).click();
  await expect(page.getByText("Corrección agregada.")).toBeVisible();
  await expect(
    page.getByTestId("marca").filter({ hasText: "Olvidó marcar la salida" }),
  ).toBeVisible();
});

test("el admin crea una ficha y un feriado; quien no tiene ficha lo ve en Mi asistencia", async ({
  page,
}) => {
  const nombres = `Vendedora E2E ${sufijo(5)}`;
  const tienda = (await listarLocales(await actorDe("admin"))).find((l) => l.codigo === "TDA1");
  if (!tienda) throw new Error("Falta TDA1.");
  await ingresarComo(page, "admin");
  await (await menu(page)).getByRole("link", { name: "Trabajadores" }).click();
  const nueva = page.locator("section").filter({ hasText: "Nueva ficha" });
  await nueva.getByLabel("Nombres y apellidos").fill(nombres);
  await nueva.getByLabel("Número").fill(dniAlAzar());
  await nueva.getByLabel("Cargo").fill("Vendedora");
  await nueva.getByLabel("Tienda base").selectOption(tienda.id);
  await nueva.getByLabel("Fecha de ingreso").fill(hoyLima());
  await nueva.getByRole("button", { name: "Crear ficha" }).click();
  await expect(page.getByRole("heading", { name: nombres })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Datos personales" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "PIN de asistencia" })).toBeVisible();

  const anio = 2100 + Math.floor(Math.random() * 800);
  await page.goto(`/personal/feriados?anio=${anio}`);
  const agregar = page.locator("section").filter({ hasText: "Agregar feriado" });
  await agregar.getByLabel("Día").fill(`${anio}-07-28`);
  await agregar.getByLabel("Nombre").fill("Fiestas Patrias");
  await agregar.getByRole("button", { name: "Agregar" }).click();
  await expect(page.getByTestId(`feriado-${anio}-07-28`)).toBeVisible();

  await ingresarComo(page, "vendedora");
  await (await miEspacio(page)).getByRole("link", { name: "Mi asistencia" }).click();
  await expect(page.getByText("no tiene ficha de trabajador")).toBeVisible();
});
