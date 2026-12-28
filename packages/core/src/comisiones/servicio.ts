// Comisiones contra la base (docs/modulos/comisiones.md, entrega 10.3c, migración 0056): esquema,
// casilla «comisiona», metas, ajustes, cálculo del mes y cierre. Las reglas están en `reglas.ts`.
import { obtenerDb } from "@aspire/db";
import {
  comisionAjuste,
  comisionCierre,
  comisionCierreLinea,
  comisionEsquema,
  comisionMeta,
  comisionTramo,
  devolucion,
  devolucionLinea,
  trabajador,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { rangoLima } from "../auditoria/consulta";
import { aTexto, comparar, monto, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  calcularComision,
  comisiona,
  devolucionResta,
  lineaComisionable,
  siguienteTramo,
  validarCambioDeMeta,
  validarCierre,
  validarEsquema,
  type ComisionCalculada,
  type EsquemaComision,
} from "./reglas";

const mesTexto = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM).");
const soles = z
  .string()
  .trim()
  .regex(/^-?\d{1,12}(\.\d{1,2})?$/, "Monto inválido.");
const porcentaje = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, "Porcentaje inválido.");

function ultimoDia(mes: string): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

function instantesDelMes(mes: string): { inicio: Date; fin: Date } {
  const r = rangoLima(`${mes}-01`, ultimoDia(mes));
  if (!r.desde || !r.hasta) throw new Error("Mes sin rango.");
  return { inicio: r.desde, fin: r.hasta };
}

// ═════════════════════════════════════════════════ Esquema (sección 6)

export const esquemaEntradaComision = z.object({
  vigenteDesde: z.string().regex(/^\d{4}-\d{2}-01$/, "El esquema empieza el día 1 de un mes."),
  tasaBase: porcentaje,
  tramos: z.array(z.object({ desdeCumplimiento: porcentaje, tasa: porcentaje })).max(3),
  factorLiquidacion: z
    .string()
    .trim()
    .regex(/^[01](\.\d{1,4})?$/, "Factor inválido."),
});

/** Un esquema nuevo vale desde un mes que aún no empieza; el primero puede ser el mes en curso. */
export async function guardarEsquema(
  actor: Actor,
  entrada: z.input<typeof esquemaEntradaComision>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<string> {
  autorizar(actor, "comisiones.esquema");
  const d = esquemaEntradaComision.parse(entrada);
  validarEsquema(d);
  return obtenerDb().transaction(async (tx) => {
    const [previo] = await tx
      .select({ id: comisionEsquema.id })
      .from(comisionEsquema)
      .where(isNull(comisionEsquema.anuladoEn))
      .limit(1);
    // El primero puede empezar en el mes en curso; los siguientes, desde el mes que viene.
    const mesHoy = diaEnLima(ahora).slice(0, 7);
    const mesDesde = d.vigenteDesde.slice(0, 7);
    if (previo ? mesDesde <= mesHoy : mesDesde < mesHoy) {
      throw new ErrorDeNegocio(
        "ESQUEMA_EN_EL_PASADO",
        "Un esquema nuevo vale desde el mes siguiente: los meses en curso y pasados conservan el suyo.",
      );
    }
    const [e] = await tx
      .insert(comisionEsquema)
      .values({
        vigenteDesde: d.vigenteDesde,
        tasaBase: d.tasaBase,
        factorLiquidacion: d.factorLiquidacion,
        createdBy: actor.id,
      })
      .onConflictDoNothing()
      .returning({ id: comisionEsquema.id });
    if (!e) {
      throw new ErrorDeNegocio(
        "ESQUEMA_YA_EXISTE",
        "Ya hay un esquema desde ese mes: anúlalo antes o elige otro mes.",
      );
    }
    if (d.tramos.length > 0) {
      await tx
        .insert(comisionTramo)
        .values(d.tramos.map((t, i) => ({ esquemaId: e.id, orden: i + 1, ...t })));
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "comision_esquema",
      entidadId: e.id,
      despues: d,
      ip,
    });
    return e.id;
  });
}

/** Solo un esquema que aún no empieza. */
export async function anularEsquema(
  actor: Actor,
  esquemaId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "comisiones.esquema");
  await obtenerDb().transaction(async (tx) => {
    const [e] = await tx
      .select()
      .from(comisionEsquema)
      .where(eq(comisionEsquema.id, esquemaId))
      .for("update");
    if (!e || e.anuladoEn) throw new ErrorDeNegocio("ESQUEMA_NO_EXISTE", "Ese esquema no existe.");
    if (e.vigenteDesde <= diaEnLima(ahora)) {
      throw new ErrorDeNegocio("ESQUEMA_YA_EMPEZO", "Solo se anula un esquema que aún no empieza.");
    }
    await tx
      .update(comisionEsquema)
      .set({ anuladoEn: ahora, anuladoPor: actor.id })
      .where(eq(comisionEsquema.id, esquemaId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "comision_esquema",
      entidadId: esquemaId,
      ip,
    });
  });
}

/** El esquema vigente en un mes, o nulo si aún no se cargó ninguno. */
export async function esquemaDelMes(
  mes: string,
): Promise<(EsquemaComision & { id: string }) | null> {
  const db = obtenerDb();
  const [e] = await db
    .select()
    .from(comisionEsquema)
    .where(
      and(
        isNull(comisionEsquema.anuladoEn),
        lte(comisionEsquema.vigenteDesde, `${mesTexto.parse(mes)}-01`),
      ),
    )
    .orderBy(desc(comisionEsquema.vigenteDesde))
    .limit(1);
  if (!e) return null;
  return leerEsquema(e);
}

async function leerEsquema(e: typeof comisionEsquema.$inferSelect) {
  const tramos = await obtenerDb()
    .select({ desdeCumplimiento: comisionTramo.desdeCumplimiento, tasa: comisionTramo.tasa })
    .from(comisionTramo)
    .where(eq(comisionTramo.esquemaId, e.id))
    .orderBy(asc(comisionTramo.orden));
  return {
    id: e.id,
    vigenteDesde: e.vigenteDesde,
    tasaBase: monto(e.tasaBase).toString(),
    factorLiquidacion: monto(e.factorLiquidacion).toString(),
    tramos: tramos.map((t) => ({
      desdeCumplimiento: monto(t.desdeCumplimiento).toString(),
      tasa: monto(t.tasa).toString(),
    })),
  };
}

/** Los esquemas (también los anulados), del más nuevo al más viejo, para la pantalla del admin. */
export async function listarEsquemas(actor: Actor) {
  autorizar(actor, "comisiones.esquema");
  const filas = await obtenerDb()
    .select()
    .from(comisionEsquema)
    .orderBy(desc(comisionEsquema.vigenteDesde), desc(comisionEsquema.createdAt));
  return Promise.all(
    filas.map(async (e) => ({ ...(await leerEsquema(e)), anulado: e.anuladoEn !== null })),
  );
}

// ═════════════════════════════════════════════════ Quién comisiona y metas

/** La casilla «comisiona» de la ficha (sección 4). La cambia el admin. */
export async function marcarComisiona(
  actor: Actor,
  trabajadorId: string,
  valor: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "comisiones.esquema");
  await obtenerDb().transaction(async (tx) => {
    const filas = await tx
      .update(trabajador)
      .set({ comisiona: valor, updatedAt: new Date() })
      .where(eq(trabajador.id, trabajadorId))
      .returning({ id: trabajador.id });
    if (filas.length === 0) {
      throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "trabajador",
      entidadId: trabajadorId,
      despues: { comisiona: valor },
      ip,
    });
  });
}

export const esquemaMeta = z.object({
  mes: mesTexto,
  monto: soles,
  motivo: z.string().trim().max(200).nullish(),
});

/** CM-22/CM-23: la encargada hasta fin del mes anterior; después el admin con motivo. */
export async function guardarMeta(
  actor: Actor,
  trabajadorId: string,
  entrada: z.input<typeof esquemaMeta>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const d = esquemaMeta.parse(entrada);
  if (monto(d.monto).lte(0))
    throw new ErrorDeNegocio("META_INVALIDA", "La meta es mayor que cero.");
  const [t] = await obtenerDb().select().from(trabajador).where(eq(trabajador.id, trabajadorId));
  if (!t) throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
  autorizar(actor, "comisiones.metas", { localId: t.localId, ahora });
  if (!comisiona(t)) {
    throw new ErrorDeNegocio("NO_COMISIONA", "Esa persona no está marcada para comisionar.");
  }
  validarCambioDeMeta({
    mes: d.mes,
    hoy: diaEnLima(ahora),
    esAdmin: actor.rol === "admin",
    motivo: d.motivo ?? null,
  });
  await obtenerDb().transaction(async (tx) => {
    const [cerrado] = await tx
      .select({ id: comisionCierre.id })
      .from(comisionCierre)
      .where(eq(comisionCierre.mes, d.mes));
    if (cerrado) throw new ErrorDeNegocio("MES_YA_CERRADO", "Ese mes ya está cerrado.");
    const [antes] = await tx
      .select({ monto: comisionMeta.monto })
      .from(comisionMeta)
      .where(and(eq(comisionMeta.trabajadorId, trabajadorId), eq(comisionMeta.mes, d.mes)));
    const valores = {
      monto: aTexto(monto(d.monto)),
      motivo: d.motivo ?? null,
      updatedAt: ahora,
      updatedBy: actor.id,
    };
    await tx
      .insert(comisionMeta)
      .values({ trabajadorId, mes: d.mes, ...valores, createdBy: actor.id })
      .onConflictDoUpdate({
        target: [comisionMeta.trabajadorId, comisionMeta.mes],
        set: valores,
      });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: antes ? "modificar" : "crear",
      entidad: "comision_meta",
      entidadId: trabajadorId,
      antes: antes ? { mes: d.mes, monto: antes.monto } : undefined,
      despues: { mes: d.mes, monto: valores.monto, motivo: valores.motivo },
      ip,
    });
  });
}

export const esquemaAjuste = z.object({
  mes: mesTexto,
  monto: soles,
  motivo: z.string().trim().min(3).max(200),
});

/** CM-P11: ajuste con motivo en un mes aún abierto. */
export async function agregarAjuste(
  actor: Actor,
  trabajadorId: string,
  entrada: z.input<typeof esquemaAjuste>,
  ip: string | null,
): Promise<string> {
  autorizar(actor, "comisiones.cerrar");
  const d = esquemaAjuste.parse(entrada);
  if (monto(d.monto).isZero()) throw new ErrorDeNegocio("AJUSTE_INVALIDO", "El ajuste no es cero.");
  return obtenerDb().transaction(async (tx) => {
    const [cerrado] = await tx
      .select({ id: comisionCierre.id })
      .from(comisionCierre)
      .where(eq(comisionCierre.mes, d.mes));
    if (cerrado) {
      throw new ErrorDeNegocio(
        "MES_YA_CERRADO",
        "Ese mes ya está cerrado: el ajuste va en un mes abierto.",
      );
    }
    const [a] = await tx
      .insert(comisionAjuste)
      .values({
        trabajadorId,
        mes: d.mes,
        monto: aTexto(monto(d.monto)),
        motivo: d.motivo,
        createdBy: actor.id,
      })
      .returning({ id: comisionAjuste.id });
    if (!a) throw new Error("No se guardó el ajuste.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "comision_ajuste",
      entidadId: a.id,
      despues: { trabajadorId, ...d },
      ip,
    });
    return a.id;
  });
}

// ═════════════════════════════════════════════════ Cálculo (secciones 5 a 7)

export interface ComisionDeVendedora extends ComisionCalculada {
  trabajadorId: string;
  nombres: string;
  localId: string;
  comisionable: string;
  liquidacion: string;
  devoluciones: string;
  devolucionesLiquidacion: string;
  meta: string | null;
  ajustes: string;
  /** Comisión + ajustes. */
  total: string;
}

export interface ComisionesDelMes {
  mes: string;
  estado: "abierto" | "cerrado";
  cerradoEn: Date | null;
  esquema: (EsquemaComision & { id: string }) | null;
  vendedoras: ComisionDeVendedora[];
}

/**
 * El cálculo del mes (estimado si está abierto) para las fichas que comisionan. Sin verificar
 * permisos: lo hacen las consultas públicas.
 */
async function calcularMes(mes: string): Promise<ComisionDeVendedora[]> {
  const esquema = await esquemaDelMes(mes);
  if (!esquema) return [];
  const db = obtenerDb();
  const { inicio, fin } = instantesDelMes(mes);
  const fichas = (
    await db
      .select()
      .from(trabajador)
      .where(
        and(
          eq(trabajador.comisiona, true),
          lte(trabajador.fechaIngreso, ultimoDia(mes)),
          or(isNull(trabajador.fechaCese), gte(trabajador.fechaCese, `${mes}-01`)),
        ),
      )
      .orderBy(asc(trabajador.nombres))
  ).filter(comisiona);
  if (fichas.length === 0) return [];
  const usuarios = fichas.map((f) => f.usuarioId as string);

  const [lineas, devueltas, metas, ajustes] = await Promise.all([
    db
      .select({
        vendedoraId: venta.vendedoraId,
        canal: venta.canal,
        estado: venta.estado,
        tipo: ventaLinea.tipo,
        base: ventaLinea.baseImponible,
        impuestoBolsas: ventaLinea.impuestoBolsas,
        motivo: ventaLinea.descuentoMotivo,
        bajoCosto: ventaLinea.bajoCostoAutorizadoPor,
      })
      .from(ventaLinea)
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .where(
        and(inArray(venta.vendedoraId, usuarios), gte(venta.fecha, inicio), lt(venta.fecha, fin)),
      ),
    db
      .select({
        vendedoraId: venta.vendedoraId,
        canal: venta.canal,
        tipo: ventaLinea.tipo,
        base: devolucionLinea.baseImponible,
        impuestoBolsas: ventaLinea.impuestoBolsas,
        motivo: ventaLinea.descuentoMotivo,
        bajoCosto: ventaLinea.bajoCostoAutorizadoPor,
        fecha: devolucion.fecha,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .where(
        and(
          inArray(venta.vendedoraId, usuarios),
          gte(devolucion.fecha, inicio),
          lt(devolucion.fecha, fin),
        ),
      ),
    db
      .select({ trabajadorId: comisionMeta.trabajadorId, monto: comisionMeta.monto })
      .from(comisionMeta)
      .where(eq(comisionMeta.mes, mes)),
    db
      .select({
        trabajadorId: comisionAjuste.trabajadorId,
        total: sql<string>`sum(${comisionAjuste.monto})::text`,
      })
      .from(comisionAjuste)
      .where(eq(comisionAjuste.mes, mes))
      .groupBy(comisionAjuste.trabajadorId),
  ]);

  return fichas.map((f) => {
    const cero = monto("0");
    let comisionable = cero;
    let liquidacion = cero;
    for (const l of lineas.filter((x) => x.vendedoraId === f.usuarioId)) {
      const c = lineaComisionable({
        tipo: l.tipo,
        canal: l.canal,
        ventaAnulada: l.estado === "anulada",
        conVendedora: true,
        bajoCosto: l.bajoCosto !== null,
        enLiquidacion: l.motivo === "liquidacion",
        esBolsa: comparar(monto(l.impuestoBolsas), cero) > 0,
        base: l.base,
      });
      if (!c) continue;
      comisionable = sumar(comisionable, monto(c.comisionable));
      liquidacion = sumar(liquidacion, monto(c.liquidacion));
    }
    let devoluciones = cero;
    let devolucionesLiquidacion = cero;
    for (const d of devueltas.filter((x) => x.vendedoraId === f.usuarioId)) {
      if (!devolucionResta({ diaDevolucion: diaEnLima(d.fecha), fechaCese: f.fechaCese })) continue;
      const c = lineaComisionable({
        tipo: d.tipo,
        canal: d.canal,
        ventaAnulada: false,
        conVendedora: true,
        bajoCosto: d.bajoCosto !== null,
        enLiquidacion: d.motivo === "liquidacion",
        esBolsa: comparar(monto(d.impuestoBolsas), cero) > 0,
        base: d.base,
      });
      if (!c) continue;
      devoluciones = sumar(devoluciones, monto(c.comisionable));
      devolucionesLiquidacion = sumar(devolucionesLiquidacion, monto(c.liquidacion));
    }
    const meta = metas.find((m) => m.trabajadorId === f.id)?.monto ?? null;
    const calculo = calcularComision({
      comisionable: aTexto(comisionable),
      liquidacion: aTexto(liquidacion),
      devoluciones: aTexto(devoluciones),
      devolucionesLiquidacion: aTexto(devolucionesLiquidacion),
      meta,
      esquema,
    });
    const ajuste = monto(ajustes.find((a) => a.trabajadorId === f.id)?.total ?? "0");
    return {
      trabajadorId: f.id,
      nombres: f.nombres,
      localId: f.localId,
      comisionable: aTexto(comisionable),
      liquidacion: aTexto(liquidacion),
      devoluciones: aTexto(devoluciones),
      devolucionesLiquidacion: aTexto(devolucionesLiquidacion),
      meta,
      ...calculo,
      ajustes: aTexto(ajuste),
      total: aTexto(sumar(monto(calculo.comision), ajuste)),
    };
  });
}

async function cierreDelMes(mes: string) {
  const db = obtenerDb();
  const [c] = await db.select().from(comisionCierre).where(eq(comisionCierre.mes, mes));
  if (!c) return null;
  const lineas = await db
    .select({ l: comisionCierreLinea, nombres: trabajador.nombres, localId: trabajador.localId })
    .from(comisionCierreLinea)
    .innerJoin(trabajador, eq(trabajador.id, comisionCierreLinea.trabajadorId))
    .where(eq(comisionCierreLinea.cierreId, c.id))
    .orderBy(asc(trabajador.nombres));
  const [e] = await db.select().from(comisionEsquema).where(eq(comisionEsquema.id, c.esquemaId));
  return {
    cierre: c,
    esquema: e ? await leerEsquema(e) : null,
    vendedoras: lineas.map(({ l, nombres, localId }) => ({
      trabajadorId: l.trabajadorId,
      nombres,
      localId,
      comisionable: l.comisionable,
      liquidacion: l.liquidacion,
      devoluciones: l.devoluciones,
      devolucionesLiquidacion: l.devolucionesLiquidacion,
      ventaNeta: l.ventaNeta,
      liquidacionNeta: aTexto(monto(l.liquidacion).minus(monto(l.devolucionesLiquidacion))),
      meta: l.meta,
      cumplimiento: l.cumplimiento,
      tasa: monto(l.tasa).toString(),
      comision: l.comision,
      ajustes: l.ajustes,
      total: l.total,
    })),
  };
}

async function delMes(mes: string): Promise<ComisionesDelMes> {
  const cerrado = await cierreDelMes(mes);
  if (cerrado) {
    return {
      mes,
      estado: "cerrado",
      cerradoEn: cerrado.cierre.cerradoEn,
      esquema: cerrado.esquema,
      vendedoras: cerrado.vendedoras,
    };
  }
  return {
    mes,
    estado: "abierto",
    cerradoEn: null,
    esquema: await esquemaDelMes(mes),
    vendedoras: await calcularMes(mes),
  };
}

/** Comisiones del mes de las tiendas que el actor ve (`comisiones.ver`). */
export async function comisionesDelMes(
  actor: Actor,
  entrada: { mes: string; localId?: string | null },
  ahora: Date = new Date(),
): Promise<ComisionesDelMes> {
  const mes = mesTexto.parse(entrada.mes);
  const alcance = localesPermitidos(actor, "comisiones.ver", ahora);
  if (alcance !== "todos" && alcance.length === 0) autorizar(actor, "comisiones.ver", { ahora });
  const r = await delMes(mes);
  return {
    ...r,
    vendedoras: r.vendedoras.filter(
      (v) =>
        (alcance === "todos" || alcance.includes(v.localId)) &&
        (!entrada.localId || v.localId === entrada.localId),
    ),
  };
}

/** «Mi comisión»: la del usuario con sesión, o nulo si no comisiona (CM-26: solo la suya). */
export async function miComision(
  actor: Actor,
  mes: string,
): Promise<
  | (ComisionesDelMes & {
      mia: ComisionDeVendedora | null;
      siguiente: ReturnType<typeof siguienteTramo>;
    })
  | null
> {
  const [t] = await obtenerDb()
    .select({ id: trabajador.id, comisiona: trabajador.comisiona })
    .from(trabajador)
    .where(eq(trabajador.usuarioId, actor.id));
  if (!t?.comisiona) return null;
  const r = await delMes(mesTexto.parse(mes));
  const mia = r.vendedoras.find((v) => v.trabajadorId === t.id) ?? null;
  return {
    ...r,
    vendedoras: [],
    mia,
    siguiente:
      mia && r.esquema && r.estado === "abierto"
        ? siguienteTramo(r.esquema, mia.ventaNeta, mia.meta)
        : null,
  };
}

/** CM-24/CM-25: cierra el mes y guarda el cálculo de cada vendedora. No se reabre. */
export async function cerrarMes(
  actor: Actor,
  mes: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<string> {
  autorizar(actor, "comisiones.cerrar");
  const m = mesTexto.parse(mes);
  const esquema = await esquemaDelMes(m);
  if (!esquema) {
    throw new ErrorDeNegocio("SIN_ESQUEMA", "No hay un esquema de comisión vigente en ese mes.");
  }
  return obtenerDb().transaction(async (tx) => {
    // Un solo cierre a la vez: el candado del mes lo da la restricción única al insertar.
    const [ya] = await tx
      .select({ id: comisionCierre.id })
      .from(comisionCierre)
      .where(eq(comisionCierre.mes, m));
    validarCierre({ mes: m, hoy: diaEnLima(ahora), cerrado: ya !== undefined });
    const lineas = await calcularMes(m);
    const [c] = await tx
      .insert(comisionCierre)
      .values({ mes: m, esquemaId: esquema.id, cerradoEn: ahora, cerradoPor: actor.id })
      .onConflictDoNothing()
      .returning({ id: comisionCierre.id });
    if (!c) throw new ErrorDeNegocio("MES_YA_CERRADO", "Ese mes ya está cerrado.");
    if (lineas.length > 0) {
      await tx.insert(comisionCierreLinea).values(
        lineas.map((l) => ({
          cierreId: c.id,
          trabajadorId: l.trabajadorId,
          comisionable: l.comisionable,
          liquidacion: l.liquidacion,
          devoluciones: l.devoluciones,
          devolucionesLiquidacion: l.devolucionesLiquidacion,
          ventaNeta: l.ventaNeta,
          meta: l.meta,
          cumplimiento: l.cumplimiento,
          tasa: l.tasa,
          comision: l.comision,
          ajustes: l.ajustes,
          total: l.total,
        })),
      );
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cerrar",
      entidad: "comision_cierre",
      entidadId: c.id,
      despues: {
        mes: m,
        vendedoras: lineas.length,
        total: aTexto(sumar(...lineas.map((l) => monto(l.total)))),
      },
      ip,
    });
    return c.id;
  });
}
