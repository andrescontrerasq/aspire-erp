// CRM: lecturas y registro de contactos (docs/modulos/crm.md, secciones 3 a 6; migración 0046).
// Como Análisis, lee las ventas y devoluciones solo para calcular (nunca las escribe); los cambios
// a la ficha del cliente van por las funciones de `clientes`. Los segmentos no se guardan: se
// calculan al consultar con las reglas puras de `./reglas`.
import { obtenerDb } from "@aspire/db";
import {
  categoria,
  cliente,
  clienteContacto,
  crmParametro,
  devolucion,
  devolucionLinea,
  local,
  marca,
  producto,
  sku,
  talla,
  usuario,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, isNull, lte, max, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { esLineaDeIngreso } from "../ventas/montos";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import { margenPorGrupo, tipoParaMargen, type LineaMargen } from "../analisis/reportes";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { marcarTelefonoARevisarEn, retirarMarketingEn } from "../clientes/servicio-ficha";
import { aTexto, monto, multiplicar, redondear } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { REGALO_MAX_POR_DEFECTO } from "./seguimiento";
import {
  clienteEnAlcance,
  comprasDelCliente,
  enlaceWhatsapp,
  enPausaDeContacto,
  esEmpresa,
  indicadoresCliente,
  loQueSueleComprar,
  mensajeWhatsapp,
  ordenarParaContactar,
  PARAMETROS_CRM_POR_DEFECTO,
  parametrosVigentes,
  RESULTADOS_CONTACTO,
  segmentoCliente,
  SEGMENTOS_CRM,
  telefonoWhatsapp,
  validarParametrosCrm,
  validarResultadoContacto,
  type CompraCrm,
  type HabitosCliente,
  type IndicadoresCliente,
  type LineaHabito,
  type ParametrosCrm,
  type ResultadoContacto,
  type SegmentoFicha,
  type VentaCliente,
} from "./reglas";

const POR_PAGINA_CONTACTO = 50;
const DIA_MS = 24 * 60 * 60 * 1000;

function puede(actor: Actor, accion: Accion, localId?: string): boolean {
  try {
    autorizar(actor, accion, localId === undefined ? {} : { localId });
    return true;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return false;
    throw error;
  }
}

/** El alcance de una acción: "todos" o sus locales; sin acción, 403. */
function alcance(actor: Actor, accion: Accion): "todos" | readonly string[] {
  const locales = localesPermitidos(actor, accion);
  if (locales !== "todos" && locales.length === 0) {
    // `autorizar` da el motivo (rol, inactivo o sin locales).
    autorizar(actor, accion, { localId: "" });
  }
  return locales;
}

// ------------------------------------------------------------------------- Parámetros

type FilaParametro = typeof crmParametro.$inferSelect;

function desdeFila(f: FilaParametro): ParametrosCrm {
  return {
    nuevoDias: f.nuevoDias,
    dormidoMinCompras: f.dormidoMinCompras,
    dormidoDias: f.dormidoDias,
    riesgoDesdeDias: f.riesgoDesdeDias,
    riesgoMinCompras: f.riesgoMinCompras,
    frecuenteMinCompras: f.frecuenteMinCompras,
    ventanaDias: f.ventanaDias,
    contactoPausaDias: f.contactoPausaDias,
    plantillas: {
      en_riesgo: f.plantillaEnRiesgo,
      dormido: f.plantillaDormido,
      nuevo: f.plantillaNuevo,
      general: f.plantillaGeneral,
    },
  };
}

/** Regla 17: el juego vigente a la fecha de corte; sin filas, los valores de la spec. */
export async function parametrosA(db: Ejecutor, corte: Date): Promise<ParametrosCrm> {
  const filas = await db.select().from(crmParametro);
  return parametrosVigentes(
    filas.map((f) => ({ ...desdeFila(f), vigenteDesde: f.vigenteDesde })),
    corte,
  );
}

/** S20: el tope de puntos de regalo por cliente y campaña del juego vigente. */
export async function topeRegaloA(db: Ejecutor, corte: Date): Promise<number> {
  const [f] = await db
    .select({ tope: crmParametro.puntosRegaloMax })
    .from(crmParametro)
    .where(lte(crmParametro.vigenteDesde, corte))
    .orderBy(desc(crmParametro.vigenteDesde))
    .limit(1);
  return f?.tope ?? REGALO_MAX_POR_DEFECTO;
}

export interface ParametrosCrmConHistorial {
  vigente: ParametrosCrm;
  /** S20: tope de puntos de regalo por cliente y campaña. */
  puntosRegaloMax: number;
  historial: { vigenteDesde: Date; vigenteHasta: Date | null; creadoPor: string }[];
}

export async function leerParametrosCrm(actor: Actor): Promise<ParametrosCrmConHistorial> {
  autorizar(actor, "crm.parametros");
  const db = obtenerDb();
  const filas = await db
    .select({ fila: crmParametro, creadoPor: usuario.name })
    .from(crmParametro)
    .innerJoin(usuario, eq(usuario.id, crmParametro.createdBy))
    .orderBy(desc(crmParametro.vigenteDesde));
  const vigente = filas.find((f) => f.fila.vigenteHasta === null);
  return {
    vigente: vigente ? desdeFila(vigente.fila) : PARAMETROS_CRM_POR_DEFECTO,
    puntosRegaloMax: vigente?.fila.puntosRegaloMax ?? REGALO_MAX_POR_DEFECTO,
    historial: filas.map((f) => ({
      vigenteDesde: f.fila.vigenteDesde,
      vigenteHasta: f.fila.vigenteHasta,
      creadoPor: f.creadoPor,
    })),
  };
}

const entero = z.number().int();
const esquemaParametros = z.object({
  nuevoDias: entero,
  dormidoMinCompras: entero,
  dormidoDias: entero,
  riesgoDesdeDias: entero,
  riesgoMinCompras: entero,
  frecuenteMinCompras: entero,
  ventanaDias: entero,
  contactoPausaDias: entero,
  /** S20: si no viene, se mantiene el del juego vigente. */
  puntosRegaloMax: entero.min(1).max(10000).optional(),
  plantillas: z.object({
    en_riesgo: z.string(),
    dormido: z.string(),
    nuevo: z.string(),
    general: z.string(),
  }),
});

/** Reglas 17 y 18: cierra el juego vigente y abre otro. Solo `admin` (`crm.parametros`). */
export async function guardarParametrosCrm(
  actor: Actor,
  datos: unknown,
  ip: string | null = null,
): Promise<void> {
  autorizar(actor, "crm.parametros");
  const p = esquemaParametros.parse(datos);
  validarParametrosCrm(p);
  await obtenerDb().transaction(async (tx) => {
    const ahora = new Date();
    // Un solo vigente: se bloquea antes de cerrarlo; dos primeros guardados a la vez chocan con
    // el índice único `crm_parametro_uno_vigente`.
    const [actual] = await tx
      .select({ id: crmParametro.id, puntosRegaloMax: crmParametro.puntosRegaloMax })
      .from(crmParametro)
      .where(isNull(crmParametro.vigenteHasta))
      .for("update");
    const puntosRegaloMax = p.puntosRegaloMax ?? actual?.puntosRegaloMax ?? REGALO_MAX_POR_DEFECTO;
    await tx
      .update(crmParametro)
      .set({ vigenteHasta: ahora })
      .where(isNull(crmParametro.vigenteHasta));
    await tx.insert(crmParametro).values({
      nuevoDias: p.nuevoDias,
      dormidoMinCompras: p.dormidoMinCompras,
      dormidoDias: p.dormidoDias,
      riesgoDesdeDias: p.riesgoDesdeDias,
      riesgoMinCompras: p.riesgoMinCompras,
      frecuenteMinCompras: p.frecuenteMinCompras,
      ventanaDias: p.ventanaDias,
      contactoPausaDias: p.contactoPausaDias,
      plantillaEnRiesgo: p.plantillas.en_riesgo,
      plantillaDormido: p.plantillas.dormido,
      plantillaNuevo: p.plantillas.nuevo,
      plantillaGeneral: p.plantillas.general,
      puntosRegaloMax,
      vigenteDesde: ahora,
      createdBy: actor.id,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "crm_parametro",
      despues: {
        nuevoDias: p.nuevoDias,
        dormidoMinCompras: p.dormidoMinCompras,
        dormidoDias: p.dormidoDias,
        riesgoDesdeDias: p.riesgoDesdeDias,
        riesgoMinCompras: p.riesgoMinCompras,
        frecuenteMinCompras: p.frecuenteMinCompras,
        ventanaDias: p.ventanaDias,
        contactoPausaDias: p.contactoPausaDias,
        puntosRegaloMax,
      },
      ip,
    });
  });
}

// ------------------------------------------------------------------------- Lecturas

/** Ventas de los clientes (reglas 1 a 4), con lo devuelto por nota de crédito. Sin VARIOS. */
export async function ventasPorCliente(
  db: Ejecutor,
  clienteIds: readonly string[] | "todos",
): Promise<Map<string, VentaCliente[]>> {
  const porCliente = new Map<string, VentaCliente[]>();
  if (clienteIds !== "todos" && clienteIds.length === 0) return porCliente;
  const devuelto = db
    .select({
      ventaId: devolucion.ventaId,
      monto: sql<string>`sum(${devolucion.total})`.as("devuelto_monto"),
    })
    .from(devolucion)
    .groupBy(devolucion.ventaId)
    .as("devuelto");
  const filas = await db
    .select({
      ventaId: venta.id,
      clienteId: venta.clienteId,
      fecha: venta.fecha,
      canal: venta.canal,
      localId: venta.localId,
      // Sin el ICBPER, que no es venta (bolsas.md, regla 10).
      total: sql<string>`(${venta.total} - ${venta.impuestoBolsas})::text`,
      estado: venta.estado,
      devuelto: sql<string>`coalesce(${devuelto.monto}, 0)::text`,
    })
    .from(venta)
    .innerJoin(cliente, eq(cliente.id, venta.clienteId))
    .leftJoin(devuelto, eq(devuelto.ventaId, venta.id))
    .where(
      and(
        ne(cliente.tipoDocumento, "0"),
        // El adelanto de personalización no es una compra aparte: cuenta la venta final.
        eq(venta.tipo, "normal"),
        clienteIds === "todos" ? undefined : inArray(venta.clienteId, [...clienteIds]),
      ),
    );
  for (const f of filas) {
    const lista = porCliente.get(f.clienteId) ?? [];
    lista.push({
      ventaId: f.ventaId,
      fecha: f.fecha,
      canal: f.canal,
      localId: f.localId,
      total: f.total,
      devuelto: f.devuelto,
      anulada: f.estado === "anulada",
    });
    porCliente.set(f.clienteId, lista);
  }
  return porCliente;
}

export async function nombresDeLocales(db: Ejecutor): Promise<Map<string, string>> {
  const filas = await db.select({ id: local.id, nombre: local.nombre }).from(local);
  return new Map(filas.map((f) => [f.id, f.nombre]));
}

export interface MargenCliente {
  ventaNeta: string;
  costo: string;
  margen: string;
  margenPct: string | null;
}

export interface ContactoCrm {
  fecha: Date;
  usuario: string;
  segmento: SegmentoFicha;
  resultado: ResultadoContacto;
  nota: string | null;
}

export interface FichaComercial {
  segmento: SegmentoFicha | null;
  indicadores: IndicadoresCliente & {
    /** Nombre de la tienda principal. */
    localPrincipalNombre: string | null;
  };
  habitos: HabitosCliente;
  /** Solo con `crm.ver_margen`. */
  margen: MargenCliente | null;
  /** Solo con `clientes.ver_contacto`. */
  contactos: ContactoCrm[] | null;
  telefonoARevisar: boolean;
}

/** Líneas de producto y servicio de las ventas del cliente y de sus notas, para margen y hábitos. */
async function lineasDelCliente(
  db: Ejecutor,
  clienteId: string,
): Promise<{ margen: LineaMargen[]; habitos: LineaHabito[] }> {
  const devueltas = db
    .select({
      ventaLineaId: devolucionLinea.ventaLineaId,
      cantidad: sql<number>`sum(${devolucionLinea.cantidad})::int`.as("devueltas_cantidad"),
    })
    .from(devolucionLinea)
    .groupBy(devolucionLinea.ventaLineaId)
    .as("devueltas");
  const [ventas, notas] = await Promise.all([
    db
      .select({
        fecha: venta.fecha,
        tipo: ventaLinea.tipo,
        cantidad: ventaLinea.cantidad,
        devueltas: sql<number>`coalesce(${devueltas.cantidad}, 0)`,
        precioLista: ventaLinea.precioLista,
        total: sql<string>`(${ventaLinea.total} - ${ventaLinea.impuestoBolsas})::text`,
        base: ventaLinea.baseImponible,
        descuento: ventaLinea.descuento,
        costo: ventaLinea.costoTotal,
        categoria: categoria.nombre,
        marca: marca.nombre,
        talla: talla.codigo,
        regularizaAnticipo: sql<boolean>`${venta.anticipoVentaId} is not null`,
      })
      .from(ventaLinea)
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .leftJoin(devueltas, eq(devueltas.ventaLineaId, ventaLinea.id))
      .leftJoin(sku, eq(sku.id, ventaLinea.skuId))
      .leftJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(categoria, eq(categoria.id, producto.categoriaId))
      .leftJoin(marca, eq(marca.id, producto.marcaId))
      .leftJoin(talla, eq(talla.id, sku.tallaId))
      .where(
        and(
          eq(venta.clienteId, clienteId),
          eq(venta.estado, "completada"),
          ne(ventaLinea.tipo, "anticipo"),
        ),
      ),
    db
      .select({
        tipo: ventaLinea.tipo,
        cantidad: devolucionLinea.cantidad,
        total: devolucionLinea.total,
        base: devolucionLinea.baseImponible,
        costoUnitario: devolucionLinea.costoUnitario,
        precioLista: ventaLinea.precioLista,
        regularizaAnticipo: sql<boolean>`${venta.anticipoVentaId} is not null`,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .where(
        and(
          eq(venta.clienteId, clienteId),
          eq(venta.estado, "completada"),
          ne(ventaLinea.tipo, "anticipo"),
        ),
      ),
  ]);
  const margen: LineaMargen[] = [
    ...ventas.filter(esLineaDeIngreso).map((v) => ({
      grupo: "cliente",
      tipo: tipoParaMargen(v.tipo, v.regularizaAnticipo),
      documento: "venta" as const,
      cantidad: v.cantidad,
      precioLista: v.precioLista,
      total: v.total,
      base: v.base,
      descuento: v.descuento,
      costo: v.costo,
    })),
    ...notas.filter(esLineaDeIngreso).map((n) => ({
      grupo: "cliente",
      tipo: tipoParaMargen(n.tipo, n.regularizaAnticipo),
      documento: "nota" as const,
      cantidad: n.cantidad,
      precioLista: n.precioLista,
      total: n.total,
      base: n.base,
      descuento: "0.00",
      // Al costo original de la venta (analisis.md, MR-03).
      costo: aTexto(redondear(multiplicar(monto(n.costoUnitario), monto(String(n.cantidad))))),
    })),
  ];
  const habitos: LineaHabito[] = ventas.map((v) => ({
    fecha: v.fecha,
    categoria: v.categoria,
    marca: v.marca,
    talla: v.talla,
    unidadesNetas: v.cantidad - v.devueltas,
    esServicio: v.tipo === "servicio",
  }));
  return { margen, habitos };
}

/** Exige que el cliente esté en el alcance de la acción (CR-P1); 403 si no. */
function exigirAlcance(
  actor: Actor,
  accion: Accion,
  compras: readonly CompraCrm[],
  corte: Date,
): void {
  const locales = alcance(actor, accion);
  if (!clienteEnAlcance(compras, locales, corte)) throw new ErrorNoAutorizado(accion, "local");
}

/** Sección 3 y CR-36 a CR-38: la ficha comercial de un cliente. */
export async function leerFichaComercial(
  actor: Actor,
  id: string,
  corte: Date = new Date(),
): Promise<FichaComercial> {
  const clienteId = z.uuid().parse(id);
  const db = obtenerDb();
  const ficha = await fichaDelCliente(db, clienteId);
  const compras = comprasDelCliente((await ventasPorCliente(db, [clienteId])).get(clienteId) ?? []);
  exigirAlcance(actor, "crm.ver", compras, corte);

  const [parametros, locales, lineas] = await Promise.all([
    parametrosA(db, corte),
    nombresDeLocales(db),
    lineasDelCliente(db, clienteId),
  ]);
  const indicadores = indicadoresCliente(compras, corte);

  let margen: MargenCliente | null = null;
  if (puede(actor, "crm.ver_margen")) {
    const m = margenPorGrupo(lineas.margen).get("cliente");
    margen = {
      ventaNeta: m?.ventaNeta ?? "0.00",
      costo: m?.costo ?? "0.00",
      margen: m?.margen ?? "0.00",
      margenPct: m?.margenPct ?? null,
    };
  }

  let contactos: ContactoCrm[] | null = null;
  if (puede(actor, "clientes.ver_contacto")) {
    const filas = await db
      .select({
        fecha: clienteContacto.createdAt,
        usuario: usuario.name,
        segmento: clienteContacto.segmento,
        resultado: clienteContacto.resultado,
        nota: clienteContacto.nota,
      })
      .from(clienteContacto)
      .innerJoin(usuario, eq(usuario.id, clienteContacto.usuarioId))
      .where(eq(clienteContacto.clienteId, clienteId))
      .orderBy(desc(clienteContacto.createdAt), desc(clienteContacto.id));
    contactos = filas;
  }

  return {
    segmento: segmentoCliente(compras, corte, parametros, ficha.activo),
    indicadores: {
      ...indicadores,
      localPrincipalNombre:
        indicadores.localPrincipal === null
          ? null
          : (locales.get(indicadores.localPrincipal) ?? null),
    },
    habitos: loQueSueleComprar(lineas.habitos, corte),
    margen,
    contactos,
    telefonoARevisar: ficha.telefono !== null && ficha.telefonoEquivocado === ficha.telefono,
  };
}

async function fichaDelCliente(
  db: Ejecutor,
  clienteId: string,
): Promise<typeof cliente.$inferSelect> {
  const [fila] = await db
    .select()
    .from(cliente)
    .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")));
  if (!fila) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  return fila;
}

/**
 * En la caja (`crm.ver_en_caja`, en la tienda de la caja del equipo): solo el segmento y lo que
 * suele comprar (CR-39). `null` para VARIOS o si el rol no lo ve (la caja sigue igual).
 */
export async function leerClienteCrmEnCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  id: string,
  corte: Date = new Date(),
): Promise<{ segmento: SegmentoFicha | null; habitos: HabitosCliente } | null> {
  const { localId } = await exigirCajaDelEquipo(obtenerDb(), tokenEquipo);
  if (!puede(actor, "crm.ver_en_caja", localId)) return null;
  const clienteId = z.uuid().parse(id);
  const db = obtenerDb();
  const [ficha] = await db
    .select({ activo: cliente.activo })
    .from(cliente)
    .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")));
  if (!ficha) return null;
  const [ventas, parametros, lineas] = await Promise.all([
    ventasPorCliente(db, [clienteId]),
    parametrosA(db, corte),
    lineasDelCliente(db, clienteId),
  ]);
  const compras = comprasDelCliente(ventas.get(clienteId) ?? []);
  return {
    segmento: segmentoCliente(compras, corte, parametros, ficha.activo),
    habitos: loQueSueleComprar(lineas.habitos, corte),
  };
}

// ---------------------------------------------------------------- Resumen por segmento

export interface ResumenSegmentos {
  total: number;
  porSegmento: Record<SegmentoFicha, { clientes: number; compradoUltimoAnio: string }>;
  porLocal: { localId: string; nombre: string; porSegmento: Record<SegmentoFicha, number> }[];
  porCanal: { canal: string; porSegmento: Record<SegmentoFicha, number> }[];
}

function cerosPorSegmento(): Record<SegmentoFicha, number> {
  return { nuevo: 0, dormido: 0, en_riesgo: 0, frecuente: 0, ocasional: 0, sin_compras: 0 };
}

/** Sección 6, Análisis → Clientes: cuántos hay por segmento, tienda y canal. */
export async function resumenSegmentos(
  actor: Actor,
  corte: Date = new Date(),
): Promise<ResumenSegmentos> {
  const locales = alcance(actor, "crm.ver");
  const db = obtenerDb();
  const [clientes, ventas, parametros, nombres] = await Promise.all([
    db
      .select({ id: cliente.id })
      .from(cliente)
      .where(and(eq(cliente.activo, true), ne(cliente.tipoDocumento, "0"))),
    ventasPorCliente(db, "todos"),
    parametrosA(db, corte),
    nombresDeLocales(db),
  ]);
  const porSegmento = Object.fromEntries(
    [...SEGMENTOS_CRM, "sin_compras"].map((s) => [s, { clientes: 0, comprado: monto("0") }]),
  ) as Record<SegmentoFicha, { clientes: number; comprado: ReturnType<typeof monto> }>;
  const porLocal = new Map<string, Record<SegmentoFicha, number>>();
  const porCanal = new Map<string, Record<SegmentoFicha, number>>();
  let total = 0;
  for (const c of clientes) {
    const compras = comprasDelCliente(ventas.get(c.id) ?? []);
    if (!clienteEnAlcance(compras, locales, corte)) continue;
    // Una ficha sin compras no tiene tienda: la encargada no la ve (CR-P1).
    if (locales !== "todos" && compras.length === 0) continue;
    const segmento = segmentoCliente(compras, corte, parametros, true);
    if (segmento === null) continue;
    total++;
    const s = porSegmento[segmento];
    s.clientes++;
    for (const compra of compras) {
      if (corte.getTime() - compra.fecha.getTime() <= 365 * DIA_MS) {
        s.comprado = s.comprado.plus(monto(compra.neto));
      }
    }
    const i = indicadoresCliente(compras, corte);
    if (i.localPrincipal !== null) {
      const fila = porLocal.get(i.localPrincipal) ?? cerosPorSegmento();
      fila[segmento]++;
      porLocal.set(i.localPrincipal, fila);
    }
    if (i.canalPrincipal !== null) {
      const fila = porCanal.get(i.canalPrincipal) ?? cerosPorSegmento();
      fila[segmento]++;
      porCanal.set(i.canalPrincipal, fila);
    }
  }
  return {
    total,
    porSegmento: Object.fromEntries(
      Object.entries(porSegmento).map(([k, v]) => [
        k,
        { clientes: v.clientes, compradoUltimoAnio: aTexto(v.comprado) },
      ]),
    ) as ResumenSegmentos["porSegmento"],
    porLocal: [...porLocal.entries()]
      .map(([localId, fila]) => ({
        localId,
        nombre: nombres.get(localId) ?? "",
        porSegmento: fila,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    porCanal: [...porCanal.entries()]
      .map(([canal, fila]) => ({ canal, porSegmento: fila }))
      .sort((a, b) => a.canal.localeCompare(b.canal)),
  };
}

// ---------------------------------------------------------------- Lista para contactar

export const esquemaFiltrosContacto = z.object({
  segmentos: z.array(z.enum(SEGMENTOS_CRM)).default([]),
  localId: z.uuid().nullable().default(null),
  canal: z.string().max(20).nullable().default(null),
  tipo: z.enum(["persona", "empresa", "todos"]).default("persona"),
  incluirSinWhatsapp: z.boolean().default(false),
  /** Regla 20: sin contactar en los últimos N días; nulo = el parámetro vigente. */
  pausaDias: z.number().int().min(0).max(365).nullable().default(null),
  pagina: z.number().int().min(1).default(1),
});
export type FiltrosContacto = z.input<typeof esquemaFiltrosContacto>;

export interface FilaParaContactar {
  clienteId: string;
  nombre: string;
  segmento: SegmentoFicha;
  totalComprado: string;
  numeroCompras: number;
  ultimaCompra: Date | null;
  tiendaPrincipal: string | null;
  localPrincipalId: string | null;
  canalPrincipal: string | null;
  ultimoContacto: Date | null;
  /** Nulo si el teléfono no sirve para WhatsApp (regla 22). */
  enlaceWhatsapp: string | null;
  mensaje: string;
}

export interface ListaParaContactar {
  filas: FilaParaContactar[];
  /** Las tiendas que el usuario puede filtrar. */
  locales: { id: string; nombre: string }[];
  total: number;
  pagina: number;
  porPagina: number;
}

/** Sección 4: la lista para contactar (`crm.contactar`). */
export async function listarParaContactar(
  actor: Actor,
  filtros: FiltrosContacto = {},
  corte: Date = new Date(),
): Promise<ListaParaContactar> {
  const locales = alcance(actor, "crm.contactar");
  const f = esquemaFiltrosContacto.parse(filtros);
  const db = obtenerDb();
  const [ordenadas, nombres] = await Promise.all([
    filasParaContactar(db, locales, f, corte),
    nombresDeLocales(db),
  ]);
  const inicio = (f.pagina - 1) * POR_PAGINA_CONTACTO;
  return {
    filas: ordenadas.slice(inicio, inicio + POR_PAGINA_CONTACTO),
    locales: [...nombres.entries()]
      .filter(([id]) => locales === "todos" || locales.includes(id))
      .map(([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    total: ordenadas.length,
    pagina: f.pagina,
    porPagina: POR_PAGINA_CONTACTO,
  };
}

/**
 * Reglas 19 a 22: todas las filas de la lista para contactar, ordenadas, sin paginar. La usan la
 * lista y la audiencia de una campaña (S14), que no pasan por la pantalla.
 */
export async function filasParaContactar(
  db: Ejecutor,
  locales: "todos" | readonly string[],
  f: z.output<typeof esquemaFiltrosContacto>,
  corte: Date,
): Promise<FilaParaContactar[]> {
  const [candidatos, parametros, nombres] = await Promise.all([
    db
      .select({
        id: cliente.id,
        nombre: cliente.nombre,
        tipoDocumento: cliente.tipoDocumento,
        numeroDocumento: cliente.numeroDocumento,
        telefono: cliente.telefono,
        ultimoContacto: max(clienteContacto.createdAt),
      })
      .from(cliente)
      .leftJoin(clienteContacto, eq(clienteContacto.clienteId, cliente.id))
      .where(
        and(
          eq(cliente.activo, true),
          eq(cliente.aceptaMarketing, true),
          sql`${cliente.telefonoEquivocado} IS DISTINCT FROM ${cliente.telefono}`,
          ne(cliente.tipoDocumento, "0"),
        ),
      )
      .groupBy(cliente.id),
    parametrosA(db, corte),
    nombresDeLocales(db),
  ]);
  const ventas = await ventasPorCliente(
    db,
    candidatos.map((c) => c.id),
  );
  const pausa = f.pausaDias ?? parametros.contactoPausaDias;

  const filas: FilaParaContactar[] = [];
  for (const c of candidatos) {
    const empresa = esEmpresa(c.tipoDocumento, c.numeroDocumento);
    if (f.tipo === "persona" && empresa) continue;
    if (f.tipo === "empresa" && !empresa) continue;
    if (!f.incluirSinWhatsapp && telefonoWhatsapp(c.telefono) === null) continue;
    if (pausa > 0 && enPausaDeContacto(c.ultimoContacto, corte, pausa)) continue;
    const compras = comprasDelCliente(ventas.get(c.id) ?? []);
    if (compras.length === 0) continue;
    if (!clienteEnAlcance(compras, locales, corte)) continue;
    const segmento = segmentoCliente(compras, corte, parametros, true);
    if (segmento === null || segmento === "sin_compras") continue;
    if (f.segmentos.length > 0 && !f.segmentos.includes(segmento)) continue;
    const i = indicadoresCliente(compras, corte);
    if (f.localId !== null && i.localPrincipal !== f.localId) continue;
    if (f.canal !== null && i.canalPrincipal !== f.canal) continue;
    const tienda = i.localPrincipal === null ? null : (nombres.get(i.localPrincipal) ?? null);
    const mensaje = mensajeWhatsapp(parametros.plantillas, segmento, {
      nombre: c.nombre,
      tienda: tienda ?? "Aspire",
    });
    filas.push({
      clienteId: c.id,
      nombre: c.nombre,
      segmento,
      totalComprado: i.totalComprado,
      numeroCompras: i.numeroCompras,
      ultimaCompra: i.ultimaCompra,
      tiendaPrincipal: tienda,
      localPrincipalId: i.localPrincipal,
      canalPrincipal: i.canalPrincipal,
      ultimoContacto: c.ultimoContacto,
      enlaceWhatsapp: enlaceWhatsapp(c.telefono, mensaje),
      mensaje,
    });
  }
  return ordenarParaContactar(filas);
}

// ----------------------------------------------------------------- Registrar contacto

export const esquemaContacto = z.object({
  clienteId: z.uuid(),
  resultado: z.enum(RESULTADOS_CONTACTO),
  nota: z.string().max(2000).nullable().default(null),
  /** La tienda desde la que escribe (encargada); nulo para quien ve todas. */
  localId: z.uuid().nullable().default(null),
});
export type DatosContactoCrm = z.input<typeof esquemaContacto>;

/** Reglas 24 a 26 (CR-31 y CR-32): registra el contacto y sus efectos en una transacción. */
export async function registrarContacto(
  actor: Actor,
  datos: DatosContactoCrm,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ id: string }> {
  const d = esquemaContacto.parse(datos);
  const { resultado, nota } = validarResultadoContacto({ resultado: d.resultado, nota: d.nota });
  const locales = alcance(actor, "crm.contactar");
  if (d.localId !== null && locales !== "todos" && !locales.includes(d.localId)) {
    throw new ErrorNoAutorizado("crm.contactar", "local");
  }
  return obtenerDb().transaction(async (tx) => {
    const compras = await comprasParaContacto(tx, d.clienteId);
    if (!clienteEnAlcance(compras, locales, ahora)) {
      throw new ErrorNoAutorizado("crm.contactar", "local");
    }
    return registrarContactoEn(tx, actor.id, { ...d, resultado, nota }, ip, ahora, compras);
  });
}

/** Bloquea la ficha (activa, no VARIOS) y lee sus compras (reglas 1 a 4). */
export async function comprasParaContacto(tx: Ejecutor, clienteId: string): Promise<CompraCrm[]> {
  const [ficha] = await tx
    .select({ id: cliente.id, activo: cliente.activo })
    .from(cliente)
    .where(and(eq(cliente.id, clienteId), ne(cliente.tipoDocumento, "0")))
    .for("update");
  if (!ficha) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  if (!ficha.activo) {
    throw new ErrorDeNegocio("CLIENTE_INACTIVO", "Ese cliente está desactivado.");
  }
  return comprasDelCliente((await ventasPorCliente(tx, [clienteId])).get(clienteId) ?? []);
}

/**
 * Reglas 24 a 26 dentro de una transacción ya abierta, sin permisos (los verifica quien llama:
 * la lista para contactar o el cierre de una tarea, sección 13, S4). `compras` viene de
 * `comprasParaContacto`, que ya bloqueó la ficha.
 */
export async function registrarContactoEn(
  tx: Ejecutor,
  usuarioId: string,
  d: {
    clienteId: string;
    resultado: ResultadoContacto;
    nota: string | null;
    localId: string | null;
  },
  ip: string | null,
  ahora: Date,
  compras: readonly CompraCrm[],
): Promise<{ id: string; segmento: string }> {
  const segmento =
    segmentoCliente([...compras], ahora, await parametrosA(tx, ahora), true) ?? "sin_compras";
  const [fila] = await tx
    .insert(clienteContacto)
    .values({
      clienteId: d.clienteId,
      usuarioId,
      localId: d.localId,
      segmento,
      resultado: d.resultado,
      nota: d.nota,
      createdAt: ahora,
    })
    .returning({ id: clienteContacto.id });
  if (d.resultado === "no_contactar") await retirarMarketingEn(tx, usuarioId, d.clienteId, ip);
  if (d.resultado === "numero_equivocado") {
    await marcarTelefonoARevisarEn(tx, usuarioId, d.clienteId, ip);
  }
  if (!fila) throw new ErrorDeNegocio("INVARIANTE_ROTA", "No se guardó el contacto.");
  return { id: fila.id, segmento };
}

/** Para las pantallas: si el usuario ve algo del CRM. */
export function accesoCrm(actor: Actor): {
  ver: boolean;
  margen: boolean;
  contactar: boolean;
  parametros: boolean;
} {
  const algun = (a: Accion) => {
    const l = localesPermitidos(actor, a);
    return l === "todos" || l.length > 0;
  };
  return {
    ver: algun("crm.ver"),
    margen: puede(actor, "crm.ver_margen"),
    contactar: algun("crm.contactar") && puede(actor, "clientes.ver_contacto"),
    parametros: puede(actor, "crm.parametros"),
  };
}
