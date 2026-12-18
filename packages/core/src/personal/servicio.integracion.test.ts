// Ficha de trabajador y asistencia contra PostgreSQL (docs/modulos/trabajador.md, entrega
// 10.2c): marcar en el equipo de caja, correcciones, cálculo y permisos. Usa TDA2 con usuarios
// propios (it.as.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { cuenta, marcaAsistencia, trabajador, usuario } from "@aspire/db/schema";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import { vincularEquipo } from "../caja/servicio-equipos";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { crearCaja, prepararPos } from "../pruebas/pos";
import {
  anularMarca,
  asistenciaDeTrabajador,
  cesarTrabajador,
  corregirAsistencia,
  crearTrabajador,
  definirPinAsistencia,
  guardarCambioDeDia,
  guardarFeriado,
  guardarHorario,
  marcarAsistencia,
  miAsistencia,
  resumenDeAsistencia,
  verTrabajador,
} from "./servicio";
import { agendaDeTrabajador, listarTrabajadores, localesParaPersonal } from "./consultas";
import { reportePersonal } from "./servicio-analisis";

const db = () => obtenerDb();
const CLAVE = "Clave-de-prueba-123";
const PIN = "135790";

let admin: ActorConDatos;
let encargada: ActorConDatos;
let tienda2: string;
let token: string;

/** Lima (UTC−5). */
const hora = (dia: string, h: string) => new Date(`${dia}T${h}:00-05:00`);
const dni = () => String(Math.floor(10_000_000 + Math.random() * 89_999_999));

/** Una vendedora nueva de TDA2 con contraseña conocida y su ficha con horario L-S 10-19 (60 min). */
async function vendedoraConFicha(desde = "2027-03-01"): Promise<{
  trabajadorId: string;
  actor: ActorConDatos;
  usuario: string;
}> {
  const nombreUsuario = `it.as.${randomBytes(3).toString("hex")}`;
  const id = await prepararUsuarioDePrueba({
    nombre: `IT Asistencia ${nombreUsuario}`,
    usuario: nombreUsuario,
    rol: "vendedora",
    locales: [],
    localesPorCodigo: ["TDA2"],
    claveInicial: CLAVE,
  });
  await db()
    .update(cuenta)
    .set({ password: await hashPassword(CLAVE) })
    .where(and(eq(cuenta.userId, id), eq(cuenta.providerId, "credential")));
  const trabajadorId = await crearTrabajador(
    admin,
    {
      nombres: `Vendedora ${nombreUsuario}`,
      tipoDocumento: "1",
      numeroDocumento: dni(),
      telefono: "987654321",
      emergenciaNombre: "Mamá",
      emergenciaTelefono: "912345678",
      cargo: "Vendedora",
      localId: tienda2,
      vinculo: "planilla",
      fechaIngreso: desde,
      usuarioId: id,
    },
    null,
  );
  await guardarHorario(
    admin,
    trabajadorId,
    {
      vigenteDesde: desde,
      dias: [1, 2, 3, 4, 5, 6].map((diaSemana) => ({
        diaSemana,
        localId: tienda2,
        entrada: "10:00",
        salida: "19:00",
        refrigerioMinutos: 60,
      })),
    },
    null,
    hora(desde, "08:00"),
  );
  const actor = await obtenerActor(id);
  if (!actor) throw new Error("Sin actor.");
  return { trabajadorId, actor, usuario: nombreUsuario };
}

beforeAll(async () => {
  ({ admin, encargada1: encargada, tienda2 } = await prepararPos("it.as"));
  const cajaId = await crearCaja();
  ({ token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop asistencia" }, null));
});

afterAll(async () => {
  await cerrarDb();
});

describe("marcar en el equipo de caja (7.1)", () => {
  it("AS-01 a AS-03 y AS-10: entrada, doble clic, salida; la hora es la del servidor", async () => {
    const v = await vendedoraConFicha();
    const lunes = "2027-03-01";
    const previa = await marcarAsistencia(
      token,
      { usuario: v.usuario, clave: CLAVE, confirmar: false },
      hora(lunes, "09:55"),
    );
    expect(previa).toMatchObject({ tipo: "entrada", guardada: false });
    expect(typeof previa.local).toBe("string");
    const entrada = await marcarAsistencia(
      token,
      { usuario: v.usuario, clave: CLAVE, confirmar: true },
      hora(lunes, "09:55"),
    );
    expect(entrada).toMatchObject({ tipo: "entrada", guardada: true });
    expect(entrada.hora).toEqual(hora(lunes, "09:55"));
    expect(
      await codigoDe(
        marcarAsistencia(
          token,
          { usuario: v.usuario, clave: CLAVE, confirmar: true },
          hora(lunes, "09:56"),
        ),
      ),
    ).toBe("MARCA_REPETIDA");
    const salida = await marcarAsistencia(
      token,
      { usuario: v.usuario, clave: CLAVE, confirmar: true },
      hora(lunes, "19:05"),
    );
    expect(salida.tipo).toBe("salida");

    // AS-11 con la base: 8 h 10 min, sin tardanza ni extra.
    const a = await asistenciaDeTrabajador(
      encargada,
      v.trabajadorId,
      { desde: lunes, hasta: lunes },
      hora("2027-03-02", "09:00"),
    );
    expect(a.dias[0]).toMatchObject({
      estado: "trabajado",
      minutosTrabajados: 490,
      tardanzaMinutos: 0,
      extraMinutos: 0,
    });
  });

  it("AS-04: sin equipo vinculado no se marca", async () => {
    const v = await vendedoraConFicha();
    expect(
      await codigoDe(
        marcarAsistencia(
          null,
          { usuario: v.usuario, clave: CLAVE, confirmar: true },
          hora("2027-03-01", "10:00"),
        ),
      ),
    ).toBe("EQUIPO_NO_VINCULADO");
    expect(
      await codigoDe(
        marcarAsistencia(
          "token-falso",
          { usuario: v.usuario, clave: CLAVE, confirmar: true },
          hora("2027-03-01", "10:00"),
        ),
      ),
    ).toBe("EQUIPO_NO_VINCULADO");
  });

  it("AS-05: 5 errores bloquean 15 minutos, aunque luego sea correcta", async () => {
    const v = await vendedoraConFicha();
    const t0 = hora("2027-03-02", "09:50");
    for (let i = 0; i < 5; i++) {
      expect(
        await codigoDe(
          marcarAsistencia(token, { usuario: v.usuario, clave: "mala", confirmar: true }, t0),
        ),
      ).toBe("CREDENCIALES_INVALIDAS");
    }
    expect(
      await codigoDe(
        marcarAsistencia(token, { usuario: v.usuario, clave: CLAVE, confirmar: true }, t0),
      ),
    ).toBe("MARCA_BLOQUEADA");
    const despues = new Date(t0.getTime() + 16 * 60_000);
    expect(
      (
        await marcarAsistencia(
          token,
          { usuario: v.usuario, clave: CLAVE, confirmar: true },
          despues,
        )
      ).guardada,
    ).toBe(true);
  });

  it("AS-06: sin usuario marca con documento y PIN, que cambia en la primera marca", async () => {
    const documento = dni();
    const id = await crearTrabajador(
      admin,
      {
        nombres: "Apoyo de almacén IT",
        tipoDocumento: "1",
        numeroDocumento: documento,
        telefono: null,
        emergenciaNombre: null,
        emergenciaTelefono: null,
        cargo: "Almacén",
        localId: tienda2,
        vinculo: "temporal",
        fechaIngreso: "2027-03-01",
        usuarioId: null,
      },
      null,
    );
    await definirPinAsistencia(admin, id, PIN, null);
    const t = hora("2027-03-03", "10:00");
    const previa = await marcarAsistencia(
      token,
      { numeroDocumento: documento, pin: PIN, confirmar: false },
      t,
    );
    expect(previa.debeCambiarPin).toBe(true);
    expect(
      await codigoDe(
        marcarAsistencia(token, { numeroDocumento: documento, pin: PIN, confirmar: true }, t),
      ),
    ).toBe("PIN_DEBE_CAMBIAR");
    const r = await marcarAsistencia(
      token,
      { numeroDocumento: documento, pin: PIN, pinNuevo: "246802", confirmar: true },
      t,
    );
    expect(r).toMatchObject({ tipo: "entrada", guardada: true });
    // El PIN viejo ya no sirve.
    expect(
      await codigoDe(
        marcarAsistencia(
          token,
          { numeroDocumento: documento, pin: PIN, confirmar: true },
          hora("2027-03-03", "19:00"),
        ),
      ),
    ).toBe("CREDENCIALES_INVALIDAS");
    // Marcar no crea sesión ni toca usuarios: no tiene usuario.
    const [f] = await db().select().from(trabajador).where(eq(trabajador.id, id));
    expect(f?.usuarioId).toBeNull();
  });

  it("AS-07: cesado no marca y su usuario vence el día del cese", async () => {
    const v = await vendedoraConFicha();
    await cesarTrabajador(
      admin,
      v.trabajadorId,
      { fechaCese: "2027-03-13", motivo: "Fin de contrato" },
      null,
    );
    expect(
      await codigoDe(
        marcarAsistencia(
          token,
          { usuario: v.usuario, clave: CLAVE, confirmar: true },
          hora("2027-03-14", "09:55"),
        ),
      ),
    ).toBe("TRABAJADOR_CESADO");
    const [u] = await db().select().from(usuario).where(eq(usuario.id, v.actor.id));
    expect(u?.vigenteHasta).toBe("2027-03-13");
  });
});

describe("correcciones y cálculo (7.2 y 7.3)", () => {
  it("AS-22 y AS-26: sin salida hasta que la encargada corrige; la marca original no se toca", async () => {
    const v = await vendedoraConFicha();
    const dia = "2027-03-04";
    await marcarAsistencia(
      token,
      { usuario: v.usuario, clave: CLAVE, confirmar: true },
      hora(dia, "10:00"),
    );
    const manana = hora("2027-03-05", "09:00");
    let a = await asistenciaDeTrabajador(
      encargada,
      v.trabajadorId,
      { desde: dia, hasta: dia },
      manana,
    );
    expect(a.dias[0]).toMatchObject({ estado: "sin_salida", minutosTrabajados: 0 });

    await corregirAsistencia(
      encargada,
      v.trabajadorId,
      { dia, tipo: "salida", hora: "19:00", motivo: "Olvidó marcar" },
      null,
      manana,
    );
    a = await asistenciaDeTrabajador(encargada, v.trabajadorId, { desde: dia, hasta: dia }, manana);
    expect(a.dias[0]).toMatchObject({ estado: "trabajado", minutosTrabajados: 480 });

    // Anular la corrección la deja tachada (sigue en la base) y vuelve a «sin salida».
    const [correccion] = await db()
      .select()
      .from(marcaAsistencia)
      .where(
        and(
          eq(marcaAsistencia.trabajadorId, v.trabajadorId),
          eq(marcaAsistencia.origen, "correccion"),
        ),
      );
    if (!correccion) throw new Error("Sin corrección.");
    expect(correccion.corregidaPor).toBe(encargada.id);
    await anularMarca(encargada, correccion.id, "Hora equivocada", null, manana);
    a = await asistenciaDeTrabajador(encargada, v.trabajadorId, { desde: dia, hasta: dia }, manana);
    expect(a.dias[0]?.estado).toBe("sin_salida");
    expect(
      await codigoDe(
        db()
          .update(marcaAsistencia)
          .set({ hora: hora(dia, "11:00") })
          .where(eq(marcaAsistencia.id, correccion.id)),
      ),
    ).toBeDefined();
  });

  it("AS-27 y AS-29: la propia no; el mes cerrado solo el admin", async () => {
    const v = await vendedoraConFicha();
    // La encargada con ficha propia no se corrige.
    const fichaEncargada = await crearTrabajador(
      admin,
      {
        nombres: "Encargada IT",
        tipoDocumento: "1",
        numeroDocumento: dni(),
        telefono: null,
        emergenciaNombre: null,
        emergenciaTelefono: null,
        cargo: "Encargada de tienda",
        localId: tienda2,
        vinculo: "planilla",
        fechaIngreso: "2027-03-01",
        usuarioId: encargada.id,
      },
      null,
    ).catch(() => null);
    if (fichaEncargada) {
      expect(
        await codigoDe(
          corregirAsistencia(
            encargada,
            fichaEncargada,
            { dia: "2027-03-02", tipo: "entrada", hora: "10:00", motivo: "Olvidé" },
            null,
            hora("2027-03-03", "09:00"),
          ),
        ),
      ).toBe("NO_SE_CORRIGE_LA_PROPIA");
    }
    const correccion = {
      dia: "2027-03-08",
      tipo: "entrada" as const,
      hora: "10:00",
      motivo: "Olvidó",
    };
    expect(
      await codigoDe(
        corregirAsistencia(
          encargada,
          v.trabajadorId,
          correccion,
          null,
          hora("2027-04-06", "09:00"),
        ),
      ),
    ).toBe("MES_CERRADO");
    await corregirAsistencia(admin, v.trabajadorId, correccion, null, hora("2027-04-06", "09:00"));
  });

  it("AS-21 y AS-24: vacaciones no son falta; feriado trabajado se informa", async () => {
    const v = await vendedoraConFicha();
    await guardarCambioDeDia(
      encargada,
      v.trabajadorId,
      { tipo: "vacaciones", dia: "2027-03-09" },
      null,
      hora("2027-03-08", "09:00"),
    );
    await guardarFeriado(
      admin,
      { dia: "2027-03-10", nombre: `Feriado IT ${randomBytes(2).toString("hex")}` },
      null,
    ).catch(() => null);
    await marcarAsistencia(
      token,
      { usuario: v.usuario, clave: CLAVE, confirmar: true },
      hora("2027-03-10", "10:00"),
    );
    await marcarAsistencia(
      token,
      { usuario: v.usuario, clave: CLAVE, confirmar: true },
      hora("2027-03-10", "19:00"),
    );
    const a = await asistenciaDeTrabajador(
      admin,
      v.trabajadorId,
      { desde: "2027-03-08", hasta: "2027-03-10" },
      hora("2027-03-11", "09:00"),
    );
    expect(a.dias.map((d) => d.estado)).toEqual(["falta", "vacaciones", "trabajado"]);
    expect(a.dias[2]?.feriadoMinutos).toBe(480);
    expect(a.resumen).toMatchObject({ faltas: 1, vacaciones: 1, feriadoMinutos: 480 });
  });
});

describe("permisos y datos personales", () => {
  it("AS-28: la encargada de otra tienda no corrige ni ve; AS-30: la encargada no ve los datos personales", async () => {
    const v = await vendedoraConFicha();
    const deTda1 = await actorDemo("demo.encargada");
    expect(
      await codigoDe(
        corregirAsistencia(
          deTda1,
          v.trabajadorId,
          { dia: "2027-03-02", tipo: "entrada", hora: "10:00", motivo: "Olvidó" },
          null,
          hora("2027-03-03", "09:00"),
        ),
      ),
    ).toBe("NO_AUTORIZADO");
    expect(await codigoDe(verTrabajador(deTda1, v.trabajadorId))).toBe("NO_AUTORIZADO");

    const deEncargada = await verTrabajador(encargada, v.trabajadorId);
    expect(deEncargada).toMatchObject({ cargo: "Vendedora", datosPersonales: null });
    const contador = await actorDemo("demo.contador");
    expect((await verTrabajador(contador, v.trabajadorId))?.datosPersonales?.telefono).toBe(
      "987654321",
    );
    // La vendedora ve su propia asistencia, no la de otras.
    const mia = await miAsistencia(
      v.actor,
      { desde: "2027-03-01", hasta: "2027-03-01" },
      hora("2027-03-02", "09:00"),
    );
    expect(mia?.trabajadorId).toBe(v.trabajadorId);
    const otra = await vendedoraConFicha();
    expect(
      await codigoDe(
        asistenciaDeTrabajador(v.actor, otra.trabajadorId, {
          desde: "2027-03-01",
          hasta: "2027-03-01",
        }),
      ),
    ).toBe("NO_AUTORIZADO");
    // El resumen del contador incluye a la vendedora de TDA2.
    const resumen = await resumenDeAsistencia(
      contador,
      { desde: "2027-03-01", hasta: "2027-03-01", localId: tienda2 },
      hora("2027-03-02", "09:00"),
    );
    expect(resumen.some((r) => r.trabajadorId === v.trabajadorId)).toBe(true);
    expect(
      await codigoDe(resumenDeAsistencia(v.actor, { desde: "2027-03-01", hasta: "2027-03-01" })),
    ).toBe("NO_AUTORIZADO");
  });
  it("las consultas de la ficha: lista, agenda con horario y marcas, y locales del selector", async () => {
    const v = await vendedoraConFicha();
    const ahora = hora("2027-03-02", "09:00");
    await corregirAsistencia(
      admin,
      v.trabajadorId,
      { dia: "2027-03-01", tipo: "entrada", hora: "10:02", motivo: "Olvidó marcar" },
      null,
      ahora,
    );
    const agenda = await agendaDeTrabajador(
      encargada,
      v.trabajadorId,
      { desde: "2027-03-01", hasta: "2027-03-31" },
      ahora,
    );
    expect(agenda.horarios).toHaveLength(1);
    expect(agenda.horarios[0]?.dias).toHaveLength(6);
    expect(agenda.marcas).toMatchObject([
      { tipo: "entrada", origen: "correccion", motivo: "Olvidó marcar", anulada: false },
    ]);
    expect((await listarTrabajadores(encargada, {}, ahora)).map((t) => t.id)).toContain(
      v.trabajadorId,
    );
    expect(
      (await localesParaPersonal(encargada, "personal.horarios", ahora)).map((l) => l.id),
    ).toEqual([tienda2]);
    expect(
      await codigoDe(
        agendaDeTrabajador(
          v.actor,
          (await vendedoraConFicha()).trabajadorId,
          {
            desde: "2027-03-01",
            hasta: "2027-03-31",
          },
          ahora,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
  });
  it("Análisis → Personal: horas presentes desde las marcas, solo admin y gerente", async () => {
    const v = await vendedoraConFicha();
    const ahora = hora("2027-03-04", "09:00");
    for (const [tipo, h] of [
      ["entrada", "10:00"],
      ["salida", "12:00"],
    ] as const) {
      await corregirAsistencia(
        admin,
        v.trabajadorId,
        { dia: "2027-03-03", tipo, hora: h, motivo: "Prueba de análisis" },
        null,
        ahora,
      );
    }
    const gerente = await actorDemo("demo.gerente");
    const r = await reportePersonal(
      gerente,
      { desde: "2027-03-03", hasta: "2027-03-03", localId: tienda2 },
      ahora,
    );
    expect(r.personas.find((p) => p.trabajadorId === v.trabajadorId)).toMatchObject({
      minutosPresente: 120,
    });
    expect(r.franjas.some((f) => f.diaSemana === 3 && f.hora === 10)).toBe(true);
    expect(
      await codigoDe(
        reportePersonal(encargada, { desde: null, hasta: null, localId: null }, ahora),
      ),
    ).toBe("NO_AUTORIZADO");
  });
});
