// Campañas del CRM (docs/modulos/crm.md, secciones 13.4 a 13.6; migración 0052): borrador,
// lanzamiento con grupo de control y regalo de puntos, cierre con copia del resultado y medición.
// La audiencia sale de la lista para contactar (reglas 19 a 22); los puntos se abonan con la
// función pública de `puntos`.
import { randomInt } from "node:crypto";
import { obtenerDb } from "@aspire/db";
import {
  clienteContacto,
  crmCampana,
  crmCampanaCliente,
  crmTarea,
  usuario,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, localesPermitidos, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import { ErrorDeNegocio } from "../errores";
import {
  abonarRegaloDeCampana,
  cuentasActivas,
  parametrosPuntosEn,
  puntosCanjeadosEntre,
  regalosDeCampana,
} from "../puntos/servicio";
import { comprasDelCliente, SEGMENTOS_CRM } from "./reglas";
import {
  clientesEnCampanasCruzadas,
  CONTROL_MINIMO,
  CONTROL_PORCENTAJE,
  costoRegalo,
  elegirAsignada,
  finDeMedicion,
  resultadoCampana,
  ROLES_TAREA,
  separarControl,
  validarPuntosRegalo,
  validarVentanaMedicion,
  VENTANA_POR_DEFECTO,
  type GrupoMedido,
  type RolTarea,
} from "./seguimiento";
import {
  esquemaFiltrosContacto,
  filasParaContactar,
  topeRegaloA,
  ventasPorCliente,
  type FilaParaContactar,
} from "./servicio-crm";
import { candidatasTarea, llenarPlantilla } from "./servicio-recordatorios";

const DIA_MS = 24 * 60 * 60 * 1000;
/** Lima no tiene horario de verano: UTC−5 todo el año. */
const LIMA_MS = 5 * 60 * 60 * 1000;

export const MOTIVO_CAMPANA_TERMINO = "La campaña terminó.";

export const esquemaFiltrosCampana = z.object({
  segmentos: z.array(z.enum(SEGMENTOS_CRM)).default([]),
  localId: z.uuid().nullable().default(null),
  canal: z.string().max(20).nullable().default(null),
  tipo: z.enum(["persona", "empresa", "todos"]).default("persona"),
});
export type FiltrosCampana = z.output<typeof esquemaFiltrosCampana>;

export const esquemaCampana = z.object({
  nombre: z.string().trim().min(3).max(80),
  filtros: esquemaFiltrosCampana.default({
    segmentos: [],
    localId: null,
    canal: null,
    tipo: "persona",
  }),
  plantilla: z.string().trim().min(1).max(1000),
  roles: z.array(z.enum(ROLES_TAREA)).min(1),
  venceEl: z.iso.date(),
  puntosRegalo: z.number().int().nullable().default(null),
  ventanaDias: z.number().int().default(VENTANA_POR_DEFECTO),
});
export type DatosCampana = z.input<typeof esquemaCampana>;

type FilaCampana = typeof crmCampana.$inferSelect;

/** El instante en que termina un día de Lima (el comienzo del siguiente). */
function finDelDiaLima(dia: string): Date {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + DIA_MS + LIMA_MS);
}

async function validarCampana(
  db: Ejecutor,
  actor: Actor,
  d: z.output<typeof esquemaCampana>,
  ahora: Date,
): Promise<void> {
  validarVentanaMedicion(d.ventanaDias);
  if (d.venceEl < diaEnLima(ahora)) {
    throw new ErrorDeNegocio("FECHA_INVALIDA", "La fecha límite de las tareas ya pasó.");
  }
  if (d.puntosRegalo !== null) {
    // S21: solo `admin` lanza (y prepara) una campaña con puntos.
    if (actor.rol !== "admin") throw new ErrorNoAutorizado("crm.campanas", "rol");
    validarPuntosRegalo(d.puntosRegalo, await topeRegaloA(db, ahora));
  }
}

async function campanaBloqueada(tx: Ejecutor, id: string): Promise<FilaCampana> {
  const [c] = await tx
    .select()
    .from(crmCampana)
    .where(eq(crmCampana.id, z.uuid().parse(id)))
    .for("update");
  if (!c) throw new ErrorDeNegocio("CAMPANA_NO_EXISTE", "Esa campaña no existe.");
  return c;
}

function exigirBorrador(c: FilaCampana): void {
  if (c.estado !== "borrador") {
    throw new ErrorDeNegocio(
      "CAMPANA_LANZADA",
      "Una campaña lanzada ya no se edita ni se elimina.",
    );
  }
}

// ---------------------------------------------------------------- Borrador (S14 y S15)

export async function crearCampana(
  actor: Actor,
  datos: DatosCampana,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ id: string }> {
  autorizar(actor, "crm.campanas");
  const d = esquemaCampana.parse(datos);
  return obtenerDb().transaction(async (tx) => {
    await validarCampana(tx, actor, d, ahora);
    const [fila] = await tx
      .insert(crmCampana)
      .values({
        nombre: d.nombre,
        filtros: d.filtros,
        plantilla: d.plantilla,
        roles: d.roles,
        venceEl: d.venceEl,
        puntosRegalo: d.puntosRegalo,
        ventanaDias: d.ventanaDias,
        createdBy: actor.id,
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning({ id: crmCampana.id });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "crm_campana",
      entidadId: fila!.id,
      despues: { nombre: d.nombre, puntosRegalo: d.puntosRegalo, ventanaDias: d.ventanaDias },
      ip,
    });
    return { id: fila!.id };
  });
}

export async function editarCampana(
  actor: Actor,
  id: string,
  datos: DatosCampana,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "crm.campanas");
  const d = esquemaCampana.parse(datos);
  await obtenerDb().transaction(async (tx) => {
    const c = await campanaBloqueada(tx, id);
    exigirBorrador(c);
    await validarCampana(tx, actor, d, ahora);
    await tx
      .update(crmCampana)
      .set({
        nombre: d.nombre,
        filtros: d.filtros,
        plantilla: d.plantilla,
        roles: d.roles,
        venceEl: d.venceEl,
        puntosRegalo: d.puntosRegalo,
        ventanaDias: d.ventanaDias,
        updatedAt: ahora,
      })
      .where(eq(crmCampana.id, c.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "crm_campana",
      entidadId: c.id,
      despues: { nombre: d.nombre, puntosRegalo: d.puntosRegalo, ventanaDias: d.ventanaDias },
      ip,
    });
  });
}

/** S15: un borrador se puede eliminar; una campaña lanzada no. */
export async function eliminarCampana(
  actor: Actor,
  id: string,
  ip: string | null = null,
): Promise<void> {
  autorizar(actor, "crm.campanas");
  await obtenerDb().transaction(async (tx) => {
    const c = await campanaBloqueada(tx, id);
    exigirBorrador(c);
    await tx.delete(crmCampana).where(eq(crmCampana.id, c.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "crm_campana",
      entidadId: c.id,
      antes: { nombre: c.nombre },
      ip,
    });
  });
}

// ---------------------------------------------------------------- Audiencia (S3, S14, S18)

interface Audiencia {
  incluidos: FilaParaContactar[];
  /** S18: quedan fuera por estar en otra campaña lanzada cuya medición se cruza. */
  fueraPorOtraCampana: number;
  /** S3: quedan fuera por tener otra tarea de campaña pendiente. */
  fueraPorTareaPendiente: number;
}

async function audienciaDe(
  db: Ejecutor,
  c: Pick<FilaCampana, "id" | "filtros" | "ventanaDias">,
  ahora: Date,
): Promise<Audiencia> {
  const filtros = esquemaFiltrosCampana.parse(c.filtros);
  const filas = await filasParaContactar(
    db,
    "todos",
    esquemaFiltrosContacto.parse({ ...filtros, incluirSinWhatsapp: false, pausaDias: null }),
    ahora,
  );
  const ids = filas.map((f) => f.clienteId);
  if (ids.length === 0) return { incluidos: [], fueraPorOtraCampana: 0, fueraPorTareaPendiente: 0 };

  const [enCampanas, conTarea] = await Promise.all([
    db
      .select({
        campanaId: crmCampana.id,
        lanzadaEn: crmCampana.lanzadaEn,
        ventanaDias: crmCampana.ventanaDias,
        clienteId: crmCampanaCliente.clienteId,
      })
      .from(crmCampanaCliente)
      .innerJoin(crmCampana, eq(crmCampana.id, crmCampanaCliente.campanaId))
      .where(and(inArray(crmCampanaCliente.clienteId, ids), sql`${crmCampana.id} <> ${c.id}`)),
    db
      .select({ clienteId: crmTarea.clienteId })
      .from(crmTarea)
      .where(
        and(
          inArray(crmTarea.clienteId, ids),
          eq(crmTarea.origen, "campana"),
          eq(crmTarea.estado, "pendiente"),
        ),
      ),
  ]);
  const porCampana = new Map<
    string,
    { clientes: string[]; lanzadaEl: string; ventanaDias: number }
  >();
  for (const r of enCampanas) {
    if (r.lanzadaEn === null) continue;
    const g = porCampana.get(r.campanaId) ?? {
      clientes: [],
      lanzadaEl: diaEnLima(r.lanzadaEn),
      ventanaDias: r.ventanaDias,
    };
    g.clientes.push(r.clienteId);
    porCampana.set(r.campanaId, g);
  }
  const cruzados = clientesEnCampanasCruzadas([...porCampana.values()], {
    lanzadaEl: diaEnLima(ahora),
    ventanaDias: c.ventanaDias,
  });
  const pendiente = new Set(conTarea.map((t) => t.clienteId));
  let fueraPorOtraCampana = 0;
  let fueraPorTareaPendiente = 0;
  const incluidos: FilaParaContactar[] = [];
  for (const f of filas) {
    if (cruzados.has(f.clienteId)) fueraPorOtraCampana++;
    else if (pendiente.has(f.clienteId)) fueraPorTareaPendiente++;
    else incluidos.push(f);
  }
  return { incluidos, fueraPorOtraCampana, fueraPorTareaPendiente };
}

export interface PreviaCampana {
  audiencia: number;
  control: number;
  fueraPorOtraCampana: number;
  fueraPorTareaPendiente: number;
  /** Clientes de la audiencia inscritos en puntos (antes de separar el control). */
  inscritos: number;
  /** S20: puntos × valor vigente × inscritos; nulo sin regalo. */
  costoMaximo: string | null;
  valorPunto: string;
}

/** S15 y S20: cuántos clientes entrarían hoy y el costo máximo del regalo, sin crear nada. */
export async function previaCampana(
  actor: Actor,
  id: string,
  ahora: Date = new Date(),
): Promise<PreviaCampana> {
  autorizar(actor, "crm.campanas");
  const db = obtenerDb();
  const [c] = await db
    .select()
    .from(crmCampana)
    .where(eq(crmCampana.id, z.uuid().parse(id)));
  if (!c) throw new ErrorDeNegocio("CAMPANA_NO_EXISTE", "Esa campaña no existe.");
  const a = await audienciaDe(db, c, ahora);
  const ids = a.incluidos.map((f) => f.clienteId);
  const [cuentas, puntos] = await Promise.all([
    cuentasActivas(db, ids),
    parametrosPuntosEn(db, ahora),
  ]);
  const n = ids.length;
  return {
    audiencia: n,
    control: n >= CONTROL_MINIMO ? Math.floor((n * CONTROL_PORCENTAJE) / 100) : 0,
    fueraPorOtraCampana: a.fueraPorOtraCampana,
    fueraPorTareaPendiente: a.fueraPorTareaPendiente,
    inscritos: cuentas.size,
    costoMaximo:
      c.puntosRegalo === null
        ? null
        : costoRegalo({
            puntos: c.puntosRegalo,
            valorPunto: puntos.valorPunto,
            clientes: cuentas.size,
          }),
    valorPunto: puntos.valorPunto,
  };
}

// ---------------------------------------------------------------- Lanzar (S16 a S21)

export interface LanzamientoCampana {
  /** CS-25: falso si ya estaba lanzada (no se creó nada). */
  lanzada: boolean;
  audiencia: number;
  objetivo: number;
  control: number;
  tareas: number;
  regalados: number;
  costo: string | null;
}

/**
 * S16: en una transacción se fija la audiencia, se separa el control, se crean las tareas del
 * objetivo y se abonan los regalos. `azar` es para las pruebas; por defecto, `crypto`.
 */
export async function lanzarCampana(
  actor: Actor,
  id: string,
  ip: string | null = null,
  ahora: Date = new Date(),
  azar: () => number = () => randomInt(0, 2 ** 32) / 2 ** 32,
): Promise<LanzamientoCampana> {
  autorizar(actor, "crm.campanas");
  return obtenerDb().transaction(async (tx) => {
    const c = await campanaBloqueada(tx, id);
    if (c.estado !== "borrador") {
      return {
        lanzada: false,
        audiencia: 0,
        objetivo: 0,
        control: 0,
        tareas: 0,
        regalados: 0,
        costo: null,
      };
    }
    // Lo guardado se valida de nuevo: la fecha límite o el tope pudieron cambiar desde el borrador.
    await validarCampana(
      tx,
      actor,
      esquemaCampana.parse({ ...c, filtros: c.filtros as FiltrosCampana }),
      ahora,
    );

    const a = await audienciaDe(tx, c, ahora);
    const { objetivo, control } = separarControl(a.incluidos, {
      porcentaje: CONTROL_PORCENTAJE,
      minimo: CONTROL_MINIMO,
      azar,
    });
    const fijas = [
      ...objetivo.map((f) => ({ f, grupo: "objetivo" as const })),
      ...control.map((f) => ({ f, grupo: "control" as const })),
    ];
    for (let i = 0; i < fijas.length; i += 500) {
      await tx.insert(crmCampanaCliente).values(
        fijas.slice(i, i + 500).map(({ f, grupo }) => ({
          campanaId: c.id,
          clienteId: f.clienteId,
          grupo,
          segmento: f.segmento,
        })),
      );
    }

    // S19: el regalo, solo a los inscritos del objetivo.
    let regalados: string[] = [];
    let valorPunto: string | null = null;
    if (c.puntosRegalo !== null) {
      valorPunto = (await parametrosPuntosEn(tx, ahora)).valorPunto;
      regalados = await abonarRegaloDeCampana(tx, {
        campanaId: c.id,
        clienteIds: objetivo.map((f) => f.clienteId),
        puntos: c.puntosRegalo,
        usuarioId: actor.id,
        ahora,
      });
    }
    const conRegalo = new Set(regalados);

    // S8: el reparto entre las personas de los roles elegidos.
    const candidatas = await candidatasTarea(tx);
    const roles = c.roles as RolTarea[];
    const motivo = `Campaña: ${c.nombre}`.slice(0, 200);
    const tareas: (typeof crmTarea.$inferInsert)[] = [];
    for (const f of objetivo) {
      const asignada = elegirAsignada({
        canalPrincipal: f.canalPrincipal,
        localPrincipal: f.localPrincipalId,
        roles,
        candidatas,
      });
      const elegida = candidatas.find((k) => k.id === asignada);
      if (elegida) elegida.pendientes++;
      const lleno = llenarPlantilla(c.plantilla, {
        nombre: f.nombre,
        tienda: f.tiendaPrincipal ?? "Aspire",
      });
      // Si la plantilla habla de los puntos, solo la usan quienes los recibieron; el resto lleva
      // el mensaje de su segmento (regla 23).
      const mensaje = c.plantilla.includes("{puntos}")
        ? conRegalo.has(f.clienteId)
          ? lleno.replaceAll("{puntos}", String(c.puntosRegalo))
          : null
        : lleno;
      tareas.push({
        clienteId: f.clienteId,
        asignadaA: asignada,
        localId: f.localPrincipalId,
        origen: "campana",
        campanaId: c.id,
        motivo,
        mensaje,
        venceEl: c.venceEl,
        createdBy: actor.id,
        createdAt: ahora,
        updatedAt: ahora,
      });
    }
    for (let i = 0; i < tareas.length; i += 500) {
      await tx.insert(crmTarea).values(tareas.slice(i, i + 500));
    }

    await tx
      .update(crmCampana)
      .set({
        estado: "lanzada",
        lanzadaEn: ahora,
        lanzadaPor: actor.id,
        valorPunto,
        updatedAt: ahora,
      })
      .where(eq(crmCampana.id, c.id));

    const costo =
      c.puntosRegalo === null || valorPunto === null
        ? null
        : costoRegalo({ puntos: c.puntosRegalo, valorPunto, clientes: regalados.length });
    const resumen = {
      lanzada: true,
      audiencia: fijas.length,
      objetivo: objetivo.length,
      control: control.length,
      tareas: tareas.length,
      regalados: regalados.length,
      costo,
    };
    // S21: cuántos clientes y puntos, sin datos personales.
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "aprobar",
      entidad: "crm_campana",
      entidadId: c.id,
      despues: { ...resumen, puntosRegalo: c.puntosRegalo },
      ip,
    });
    return resumen;
  });
}

// ---------------------------------------------------------------- Medición (S23 a S25)

export interface ResultadoCampanaCrm {
  audiencia: number;
  objetivo: GrupoMedido;
  /** Nulo si no hubo grupo de control (menos de 50, S17). */
  control: GrupoMedido | null;
  /** Puntos porcentuales; nulo sin control. */
  diferencia: string | null;
  desde: string;
  hasta: string;
  contactados: number;
  porResultado: Record<string, number>;
  regalo: {
    puntosPorCliente: number;
    clientes: number;
    puntosAbonados: number;
    /** Del regalo, lo canjeado dentro de la ventana (a lo más lo regalado a cada cliente). */
    puntosCanjeados: number;
    costo: string;
  } | null;
  calculadoEn: string;
}

async function medirCampana(
  db: Ejecutor,
  c: FilaCampana,
  ahora: Date,
): Promise<ResultadoCampanaCrm> {
  const desde = diaEnLima(c.lanzadaEn!);
  const audiencia = await db
    .select({ clienteId: crmCampanaCliente.clienteId, grupo: crmCampanaCliente.grupo })
    .from(crmCampanaCliente)
    .where(eq(crmCampanaCliente.campanaId, c.id));
  const ids = audiencia.map((r) => r.clienteId);
  const [ventas, contactos, regalos] = await Promise.all([
    ventasPorCliente(db, ids),
    db
      .select({ resultado: clienteContacto.resultado, n: sql<number>`count(*)::int` })
      .from(crmTarea)
      .innerJoin(clienteContacto, eq(clienteContacto.id, crmTarea.contactoId))
      .where(and(eq(crmTarea.campanaId, c.id), eq(crmTarea.estado, "hecha")))
      .groupBy(clienteContacto.resultado),
    c.puntosRegalo === null ? null : regalosDeCampana(db, c.id),
  ]);
  const medidos = (grupo: "objetivo" | "control") =>
    audiencia
      .filter((r) => r.grupo === grupo)
      .map((r) => ({
        clienteId: r.clienteId,
        compras: comprasDelCliente(ventas.get(r.clienteId) ?? []),
      }));
  const r = resultadoCampana({
    lanzadaEl: desde,
    ventanaDias: c.ventanaDias,
    objetivo: medidos("objetivo"),
    control: medidos("control"),
  });
  const sinControl = r.control.clientes === 0;

  let regalo: ResultadoCampanaCrm["regalo"] = null;
  if (regalos !== null && c.puntosRegalo !== null) {
    const fin = new Date(Math.min(finDelDiaLima(r.hasta).getTime() - 1, ahora.getTime()));
    const canjeados = await puntosCanjeadosEntre(db, [...regalos.keys()], c.lanzadaEn!, fin);
    let puntosAbonados = 0;
    let puntosCanjeados = 0;
    for (const [clienteId, puntos] of regalos) {
      puntosAbonados += puntos;
      puntosCanjeados += Math.min(puntos, canjeados.get(clienteId) ?? 0);
    }
    regalo = {
      puntosPorCliente: c.puntosRegalo,
      clientes: regalos.size,
      puntosAbonados,
      puntosCanjeados,
      costo: costoRegalo({
        puntos: c.puntosRegalo,
        valorPunto: c.valorPunto ?? "0",
        clientes: regalos.size,
      }),
    };
  }

  return {
    audiencia: audiencia.length,
    objetivo: r.objetivo,
    control: sinControl ? null : r.control,
    diferencia: sinControl ? null : r.diferencia,
    desde,
    hasta: r.hasta,
    contactados: contactos.reduce((s, k) => s + k.n, 0),
    porResultado: Object.fromEntries(contactos.map((k) => [k.resultado, k.n])),
    regalo,
    calculadoEn: ahora.toISOString(),
  };
}

/** Quien ve resultados: `crm.ver`; la encargada, solo campañas de su tienda. */
function autorizarVerCampana(actor: Actor, c: FilaCampana): void {
  const locales = localesPermitidos(actor, "crm.ver");
  if (locales === "todos") return;
  if (locales.length === 0) autorizar(actor, "crm.ver", { localId: "" });
  const localId = esquemaFiltrosCampana.parse(c.filtros).localId;
  if (localId === null || !locales.includes(localId)) {
    throw new ErrorNoAutorizado("crm.ver", "local");
  }
}

/** S24 y S25: el resultado; cerrada, el guardado; lanzada, calculado al consultar. */
export async function resultadoDeCampana(
  actor: Actor,
  id: string,
  ahora: Date = new Date(),
): Promise<ResultadoCampanaCrm | null> {
  const db = obtenerDb();
  const [c] = await db
    .select()
    .from(crmCampana)
    .where(eq(crmCampana.id, z.uuid().parse(id)));
  if (!c) throw new ErrorDeNegocio("CAMPANA_NO_EXISTE", "Esa campaña no existe.");
  autorizarVerCampana(actor, c);
  if (c.estado === "borrador") return null;
  if (c.estado === "cerrada" && c.resultado !== null) return c.resultado as ResultadoCampanaCrm;
  return medirCampana(db, c, ahora);
}

// ---------------------------------------------------------------- Cierre (S15 y S25)

/**
 * La tarea diaria del worker: cierra las campañas lanzadas cuya ventana ya terminó (el día siguiente
 * al último medido), guarda la copia del resultado y descarta sus tareas pendientes.
 */
export async function cerrarCampanasVencidas(
  ahora: Date = new Date(),
): Promise<{ cerradas: number }> {
  const db = obtenerDb();
  const hoy = diaEnLima(ahora);
  const lanzadas = await db
    .select({
      id: crmCampana.id,
      lanzadaEn: crmCampana.lanzadaEn,
      ventanaDias: crmCampana.ventanaDias,
    })
    .from(crmCampana)
    .where(eq(crmCampana.estado, "lanzada"));
  let cerradas = 0;
  for (const l of lanzadas) {
    if (finDeMedicion(diaEnLima(l.lanzadaEn!), l.ventanaDias) >= hoy) continue;
    const hecho = await db.transaction(async (tx) => {
      const c = await campanaBloqueada(tx, l.id);
      if (c.estado !== "lanzada") return false;
      const resultado = await medirCampana(tx, c, ahora);
      await tx
        .update(crmTarea)
        .set({
          estado: "descartada",
          motivoDescarte: MOTIVO_CAMPANA_TERMINO,
          cerradaEn: ahora,
          updatedAt: ahora,
        })
        .where(and(eq(crmTarea.campanaId, c.id), eq(crmTarea.estado, "pendiente")));
      await tx
        .update(crmCampana)
        .set({ estado: "cerrada", cerradaEn: ahora, resultado, updatedAt: ahora })
        .where(eq(crmCampana.id, c.id));
      await registrarAuditoria(tx, {
        usuarioId: null,
        accion: "cerrar",
        entidad: "crm_campana",
        entidadId: c.id,
        despues: { audiencia: resultado.audiencia, diferencia: resultado.diferencia },
        ip: null,
      });
      return true;
    });
    if (hecho) cerradas++;
  }
  return { cerradas };
}

// ---------------------------------------------------------------- Lista

export interface CampanaCrm {
  id: string;
  nombre: string;
  estado: FilaCampana["estado"];
  filtros: FiltrosCampana;
  plantilla: string;
  roles: RolTarea[];
  venceEl: string;
  puntosRegalo: number | null;
  ventanaDias: number;
  lanzadaEn: Date | null;
  lanzadaPorNombre: string | null;
  cerradaEn: Date | null;
  /** Último día que se mide; nulo en borrador. */
  hasta: string | null;
}

export async function listarCampanas(actor: Actor): Promise<CampanaCrm[]> {
  const puedeEditar = localesPermitidos(actor, "crm.campanas") === "todos";
  const locales = localesPermitidos(actor, "crm.ver");
  if (!puedeEditar && locales !== "todos" && locales.length === 0) {
    autorizar(actor, "crm.ver", { localId: "" });
  }
  const filas = await obtenerDb()
    .select({ c: crmCampana, lanzadaPorNombre: usuario.name })
    .from(crmCampana)
    .leftJoin(usuario, eq(usuario.id, crmCampana.lanzadaPor))
    .orderBy(desc(crmCampana.createdAt));
  return filas.flatMap(({ c, lanzadaPorNombre }) => {
    const filtros = esquemaFiltrosCampana.parse(c.filtros);
    const visible =
      puedeEditar ||
      (c.estado !== "borrador" &&
        (locales === "todos" || (filtros.localId !== null && locales.includes(filtros.localId))));
    if (!visible) return [];
    return [
      {
        id: c.id,
        nombre: c.nombre,
        estado: c.estado,
        filtros,
        plantilla: c.plantilla,
        roles: c.roles as RolTarea[],
        venceEl: c.venceEl,
        puntosRegalo: c.puntosRegalo,
        ventanaDias: c.ventanaDias,
        lanzadaEn: c.lanzadaEn,
        lanzadaPorNombre,
        cerradaEn: c.cerradaEn,
        hasta: c.lanzadaEn === null ? null : finDeMedicion(diaEnLima(c.lanzadaEn), c.ventanaDias),
      },
    ];
  });
}

// ---------------------------------------------------------------- Excel (sección 13.10)

const NOMBRE_RESULTADO: Record<string, string> = {
  escrito: "Escrito (sin respuesta aún)",
  respondio: "Respondió",
  no_interesa: "No le interesa",
  numero_equivocado: "Número equivocado",
  no_contactar: "Pidió no recibir mensajes",
};

/** El resultado de una campaña en una hoja, con los mismos números que la pantalla y sin nombres. */
export function hojasResultadoCampana(nombre: string, r: ResultadoCampanaCrm): HojaReporte[] {
  const pct = (v: string | null): CeldaReporte => ({ pct: v });
  const soles = (v: string | null): CeldaReporte => (v === null ? null : { soles: v });
  const grupo = (g: GrupoMedido | null, titulo: string): CeldaReporte[] =>
    g === null
      ? [titulo, "Sin grupo de control (menos de 50 clientes)"]
      : [titulo, g.clientes, g.volvieron, pct(g.tasa), soles(g.venta), soles(g.ventaPorCliente)];
  const filas: CeldaReporte[][] = [
    [`Campaña: ${nombre}`],
    [`Medición del ${r.desde} al ${r.hasta}`],
    [],
    ["Grupo", "Clientes", "Volvieron", "Tasa (%)", "Venta (S/)", "Venta por cliente (S/)"],
    grupo(r.objetivo, "Objetivo"),
    grupo(r.control, "Control"),
    [],
    ["Diferencia (puntos)", r.diferencia === null ? "—" : r.diferencia],
    ["Contactados", r.contactados],
    ...Object.entries(r.porResultado).map(([k, n]): CeldaReporte[] => [
      `  ${NOMBRE_RESULTADO[k] ?? k}`,
      n,
    ]),
  ];
  if (r.regalo) {
    filas.push(
      [],
      ["Puntos de regalo por cliente", r.regalo.puntosPorCliente],
      ["Clientes con regalo", r.regalo.clientes],
      ["Puntos abonados", r.regalo.puntosAbonados],
      ["Puntos canjeados en la ventana", r.regalo.puntosCanjeados],
      ["Costo del regalo (S/)", soles(r.regalo.costo)],
    );
  }
  return [{ nombre: "Resultado", filas }];
}
