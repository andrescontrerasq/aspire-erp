// «Saldos de notas de crédito» y «Devoluciones» en el ERP (docs/modulos/pos.md, pantallas 12 y
// 13, punto 43; entrega C5). Con `reportes.ventas` (la encargada, solo su tienda). Sin costos.
// Un número fijo de consultas, no una por fila.
import type { MotivoDevolucion } from "./devolucion";
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  local,
  sku,
  usuario,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  lte,
  lt,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { rangoLima } from "../auditoria/consulta";
import { aTexto, monto, sumar } from "../dinero";
import { estadoSaldoNota } from "./saldo-nota";

/** Tope de filas de cada lista: acortar el rango de fechas para ver las demás. */
export const LIMITE_REPORTE_DEVOLUCIONES = 300;

const fechaLima = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);

/** Tiendas visibles para `reportes.ventas`; con una tienda ajena lanza `NO_AUTORIZADO`. */
function condicionTiendas(actor: Actor, localId: string | null, ahora: Date): SQL | null {
  const permitidos = localesPermitidos(actor, "reportes.ventas", ahora);
  if (localId) {
    autorizar(actor, "reportes.ventas", { localId, ahora });
    return eq(venta.localId, localId);
  }
  if (permitidos === "todos") return null;
  // Lanza el motivo exacto (rol, inactivo o vencido).
  if (permitidos.length === 0) autorizar(actor, "reportes.ventas", { ahora });
  return inArray(venta.localId, [...permitidos]);
}

/** Escapa `%`, `_` y `\` para buscar el texto tal cual con ILIKE. */
const comoTexto = (texto: string) => `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ---------------------------------------------------------------- Saldos de notas de crédito

export const ESTADOS_SALDO_LISTA = ["vigente", "usada", "vencida"] as const;
export type EstadoSaldoLista = (typeof ESTADOS_SALDO_LISTA)[number];

export const esquemaFiltrosSaldos = z.object({
  /** `null` = todas las tiendas que el actor puede ver. */
  localId: z.uuid().nullable().catch(null),
  estado: z.enum(ESTADOS_SALDO_LISTA).catch("vigente"),
  /** Fechas de calendario de Lima (AAAA-MM-DD), incluidas, sobre la fecha de la devolución. */
  desde: fechaLima,
  hasta: fechaLima,
});
export type FiltrosSaldos = Partial<z.infer<typeof esquemaFiltrosSaldos>>;

export interface SaldoNotaCredito {
  notaCreditoId: string;
  /** «B001-15». */
  numero: string;
  localId: string;
  localNombre: string;
  /** La venta de la que salió la nota. */
  ventaOriginal: string;
  clienteNombre: string;
  fechaDevolucion: Date;
  motivo: MotivoDevolucion;
  total: string;
  venceEn: Date;
  estado: EstadoSaldoLista;
  /** La venta que se pagó con la nota, si se usó. */
  usadaEn: { numero: string; fecha: Date } | null;
}

export interface ResumenSaldos {
  /** Cuántas notas y por cuánto en cada estado, con los mismos filtros de tienda y fechas. */
  totales: Record<EstadoSaldoLista, { cantidad: number; total: string }>;
  notas: SaldoNotaCredito[];
}

/**
 * Notas de crédito con saldo (no las reembolsadas por falla), por estado. Las vigentes, de la
 * que vence antes a la que vence después; las usadas y vencidas, de la más reciente a la más
 * antigua.
 */
export async function listarSaldosNotas(
  actor: Actor,
  filtros: FiltrosSaldos = {},
  ahora = new Date(),
): Promise<ResumenSaldos> {
  const entrada = esquemaFiltrosSaldos.parse({
    localId: filtros.localId ?? null,
    estado: filtros.estado ?? "vigente",
    desde: filtros.desde ?? null,
    hasta: filtros.hasta ?? null,
  });
  const tiendas = condicionTiendas(actor, entrada.localId, ahora);
  const { desde, hasta } = rangoLima(entrada.desde, entrada.hasta);

  const db = obtenerDb();
  const original = alias(comprobante, "original");
  const pago = alias(ventaPago, "pago");
  const usada = exists(
    db
      .select({ uno: sql`1` })
      .from(pago)
      .where(eq(pago.comprobanteId, comprobante.id)),
  );
  const base: SQL[] = [eq(comprobante.tipoDocumento, "07"), isNotNull(devolucion.saldoVenceEn)];
  if (tiendas) base.push(tiendas);
  if (desde) base.push(gte(devolucion.fecha, desde));
  if (hasta) base.push(lt(devolucion.fecha, hasta));

  const porEstado: Record<EstadoSaldoLista, SQL> = {
    usada,
    vencida: and(not(usada), lte(devolucion.saldoVenceEn, ahora)) as SQL,
    vigente: and(not(usada), gt(devolucion.saldoVenceEn, ahora)) as SQL,
  };

  const conteo = await db
    .select({
      estado: sql<EstadoSaldoLista>`case when ${usada} then 'usada' when ${devolucion.saldoVenceEn} <= ${ahora.toISOString()}::timestamptz then 'vencida' else 'vigente' end`,
      cantidad: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${comprobante.total}), 0)::numeric(14,2)::text`,
    })
    .from(comprobante)
    .innerJoin(devolucion, eq(devolucion.id, comprobante.devolucionId))
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .where(and(...base))
    .groupBy(sql`1`);

  const filas = await db
    .select({
      id: comprobante.id,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      total: comprobante.total,
      clienteNombre: comprobante.clienteNombre,
      localId: venta.localId,
      localNombre: local.nombre,
      origSerie: original.serie,
      origCorrelativo: original.correlativo,
      fecha: devolucion.fecha,
      motivo: devolucion.motivo,
      venceEn: devolucion.saldoVenceEn,
    })
    .from(comprobante)
    .innerJoin(devolucion, eq(devolucion.id, comprobante.devolucionId))
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .innerJoin(local, eq(local.id, venta.localId))
    .innerJoin(original, eq(original.id, comprobante.comprobanteReferenciaId))
    .where(and(...base, porEstado[entrada.estado]))
    .orderBy(
      ...(entrada.estado === "vigente"
        ? [asc(devolucion.saldoVenceEn), asc(comprobante.id)]
        : [desc(devolucion.fecha), desc(comprobante.id)]),
    )
    .limit(LIMITE_REPORTE_DEVOLUCIONES);

  // La venta pagada con cada nota usada: el comprobante de esa venta.
  const ids = filas.map((f) => f.id);
  const usos =
    entrada.estado !== "usada" || ids.length === 0
      ? []
      : await db
          .select({
            notaId: ventaPago.comprobanteId,
            serie: comprobante.serie,
            correlativo: comprobante.correlativo,
            fecha: venta.fecha,
          })
          .from(ventaPago)
          .innerJoin(venta, eq(venta.id, ventaPago.ventaId))
          .innerJoin(
            comprobante,
            and(
              eq(comprobante.ventaId, venta.id),
              inArray(comprobante.tipoDocumento, ["01", "03"]),
            ),
          )
          .where(inArray(ventaPago.comprobanteId, ids));

  const totales = Object.fromEntries(
    ESTADOS_SALDO_LISTA.map((e) => {
      const c = conteo.find((x) => x.estado === e);
      return [e, { cantidad: c?.cantidad ?? 0, total: c?.total ?? "0.00" }];
    }),
  ) as ResumenSaldos["totales"];

  const notas = filas.map((f): SaldoNotaCredito => {
    const venceEn = f.venceEn as Date; // filtrado: isNotNull
    const uso = usos.find((u) => u.notaId === f.id);
    const estado = estadoSaldoNota({ venceEn, usada: entrada.estado === "usada" }, ahora);
    return {
      notaCreditoId: f.id,
      numero: `${f.serie}-${String(f.correlativo)}`,
      localId: f.localId,
      localNombre: f.localNombre,
      ventaOriginal: `${f.origSerie}-${String(f.origCorrelativo)}`,
      clienteNombre: f.clienteNombre,
      fechaDevolucion: f.fecha,
      motivo: f.motivo,
      total: f.total,
      venceEn,
      estado: estado === "sin_saldo" ? entrada.estado : estado,
      usadaEn: uso ? { numero: `${uso.serie}-${String(uso.correlativo)}`, fecha: uso.fecha } : null,
    };
  });
  return { totales, notas };
}

// ---------------------------------------------------------------------------- Devoluciones

export const esquemaFiltrosDevoluciones = z.object({
  localId: z.uuid().nullable().catch(null),
  /** Sobre la fecha de la devolución. */
  desde: fechaLima,
  hasta: fechaLima,
  /** Quien atendió la venta original. */
  vendedoraId: z.uuid().nullable().catch(null),
  motivo: z
    .enum(["cambio", "falla", "cancelacion", "recojo_vencido", "anticipo"])
    .nullable()
    .catch(null),
  /** Parte del código del SKU o de la descripción. */
  sku: z
    .string()
    .trim()
    .max(60)
    .transform((s) => (s === "" ? null : s))
    .nullable()
    .catch(null),
});
export type FiltrosDevoluciones = Partial<z.input<typeof esquemaFiltrosDevoluciones>>;

export interface FilaDevolucion {
  devolucionLineaId: string;
  devolucionId: string;
  /** «DV-…». */
  devolucionNumero: string;
  fecha: Date;
  localId: string;
  localNombre: string;
  /** La nota de crédito («B001-15»). */
  notaCreditoId: string | null;
  notaCredito: string | null;
  ventaOriginal: string | null;
  vendedora: string;
  registro: string;
  motivo: MotivoDevolucion;
  codigoSku: string;
  descripcion: string;
  cantidad: number;
  total: string;
  /** Solo por falla: el dinero volvió por este medio. */
  reembolso: boolean;
}

export interface ResumenDevoluciones {
  totales: {
    devoluciones: number;
    unidades: number;
    total: string;
    devolucionesPorFalla: number;
    unidadesPorFalla: number;
  };
  lineas: FilaDevolucion[];
  /** Para el filtro: quienes vendieron algo devuelto en la tienda y las fechas elegidas. */
  vendedoras: { id: string; nombre: string }[];
}

/**
 * Líneas devueltas, de la más reciente a la más antigua, con los totales de todas las que
 * cumplen los filtros (no solo de las que entran en el tope).
 */
export async function listarDevoluciones(
  actor: Actor,
  filtros: FiltrosDevoluciones = {},
  ahora = new Date(),
): Promise<ResumenDevoluciones> {
  const entrada = esquemaFiltrosDevoluciones.parse({
    localId: filtros.localId ?? null,
    desde: filtros.desde ?? null,
    hasta: filtros.hasta ?? null,
    vendedoraId: filtros.vendedoraId ?? null,
    motivo: filtros.motivo ?? null,
    sku: filtros.sku ?? null,
  });
  const tiendas = condicionTiendas(actor, entrada.localId, ahora);
  const { desde, hasta } = rangoLima(entrada.desde, entrada.hasta);

  const db = obtenerDb();
  const nota = alias(comprobante, "nota");
  const original = alias(comprobante, "original");
  const vende = alias(usuario, "vende");
  const registra = alias(usuario, "registra");

  // Tienda y fechas: valen también para la lista de vendedoras del filtro.
  const periodo: SQL[] = [];
  if (tiendas) periodo.push(tiendas);
  if (desde) periodo.push(gte(devolucion.fecha, desde));
  if (hasta) periodo.push(lt(devolucion.fecha, hasta));
  const condiciones = [...periodo];
  if (entrada.vendedoraId) condiciones.push(eq(venta.vendedoraId, entrada.vendedoraId));
  if (entrada.motivo) condiciones.push(eq(devolucion.motivo, entrada.motivo));
  if (entrada.sku) {
    const patron = comoTexto(entrada.sku);
    condiciones.push(
      or(ilike(sku.codigoSku, patron), ilike(comprobanteLinea.descripcion, patron)) as SQL,
    );
  }

  const filas = await db
    .select({
      id: devolucionLinea.id,
      devolucionId: devolucion.id,
      devolucionNumero: devolucion.numero,
      fecha: devolucion.fecha,
      localId: venta.localId,
      localNombre: local.nombre,
      notaId: nota.id,
      notaSerie: nota.serie,
      notaCorrelativo: nota.correlativo,
      origSerie: original.serie,
      origCorrelativo: original.correlativo,
      // La venta web no tiene vendedora (ADR 0021).
      vendedora: sql<string>`coalesce(${vende.name}, 'Tienda web')`,
      registro: registra.name,
      motivo: devolucion.motivo,
      reembolsoMedio: devolucion.reembolsoMedioPago,
      codigoSku: sku.codigoSku,
      descripcion: comprobanteLinea.descripcion,
      cantidad: devolucionLinea.cantidad,
      total: devolucionLinea.total,
    })
    .from(devolucionLinea)
    .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
    .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .innerJoin(local, eq(local.id, venta.localId))
    .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
    .leftJoin(vende, eq(vende.id, venta.vendedoraId))
    .innerJoin(registra, eq(registra.id, devolucion.createdBy))
    .leftJoin(nota, and(eq(nota.devolucionId, devolucion.id), eq(nota.tipoDocumento, "07")))
    .leftJoin(original, eq(original.id, nota.comprobanteReferenciaId))
    // Un SKU no se repite en dos líneas de la misma nota.
    .leftJoin(
      comprobanteLinea,
      and(
        eq(comprobanteLinea.comprobanteId, nota.id),
        eq(comprobanteLinea.skuId, ventaLinea.skuId),
      ),
    )
    .where(and(...condiciones))
    .orderBy(desc(devolucion.fecha), desc(devolucion.id), asc(sku.codigoSku))
    // Una de más: para saber si hay que sumar los totales aparte.
    .limit(LIMITE_REPORTE_DEVOLUCIONES + 1);

  const lineas = filas.slice(0, LIMITE_REPORTE_DEVOLUCIONES).map((f): FilaDevolucion => ({
    devolucionLineaId: f.id,
    devolucionId: f.devolucionId,
    devolucionNumero: f.devolucionNumero,
    fecha: f.fecha,
    localId: f.localId,
    localNombre: f.localNombre,
    notaCreditoId: f.notaId,
    notaCredito: f.notaSerie === null ? null : `${f.notaSerie}-${String(f.notaCorrelativo)}`,
    ventaOriginal: f.origSerie === null ? null : `${f.origSerie}-${String(f.origCorrelativo)}`,
    vendedora: f.vendedora,
    registro: f.registro,
    motivo: f.motivo,
    codigoSku: f.codigoSku,
    descripcion: f.descripcion ?? f.codigoSku,
    cantidad: f.cantidad,
    total: f.total,
    reembolso: f.reembolsoMedio !== null,
  }));

  let totales: ResumenDevoluciones["totales"];
  if (filas.length <= LIMITE_REPORTE_DEVOLUCIONES) {
    const devoluciones = new Set(lineas.map((l) => l.devolucionId));
    const porFalla = lineas.filter((l) => l.motivo === "falla");
    totales = {
      devoluciones: devoluciones.size,
      unidades: lineas.reduce((s, l) => s + l.cantidad, 0),
      total: aTexto(lineas.reduce((s, l) => sumar(s, monto(l.total)), monto("0"))),
      devolucionesPorFalla: new Set(porFalla.map((l) => l.devolucionId)).size,
      unidadesPorFalla: porFalla.reduce((s, l) => s + l.cantidad, 0),
    };
  } else {
    const [t] = await db
      .select({
        devoluciones: sql<number>`count(distinct ${devolucion.id})::int`,
        unidades: sql<number>`coalesce(sum(${devolucionLinea.cantidad}), 0)::int`,
        total: sql<string>`coalesce(sum(${devolucionLinea.total}), 0)::numeric(14,2)::text`,
        devolucionesPorFalla: sql<number>`count(distinct ${devolucion.id}) filter (where ${devolucion.motivo} = 'falla')::int`,
        unidadesPorFalla: sql<number>`coalesce(sum(${devolucionLinea.cantidad}) filter (where ${devolucion.motivo} = 'falla'), 0)::int`,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .innerJoin(venta, eq(venta.id, devolucion.ventaId))
      .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
      .leftJoin(nota, and(eq(nota.devolucionId, devolucion.id), eq(nota.tipoDocumento, "07")))
      .leftJoin(
        comprobanteLinea,
        and(
          eq(comprobanteLinea.comprobanteId, nota.id),
          eq(comprobanteLinea.skuId, ventaLinea.skuId),
        ),
      )
      .where(and(...condiciones));
    totales = t ?? {
      devoluciones: 0,
      unidades: 0,
      total: "0.00",
      devolucionesPorFalla: 0,
      unidadesPorFalla: 0,
    };
  }

  const vendedoras = await db
    .selectDistinct({ id: vende.id, nombre: vende.name })
    .from(devolucion)
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .innerJoin(vende, eq(vende.id, venta.vendedoraId))
    .where(and(...periodo))
    .orderBy(asc(vende.name));

  return { totales, lineas, vendedoras };
}
