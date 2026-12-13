// Avisos del pedido web en el encabezado del ERP (docs/modulos/pago-web.md, DW-01, DW-02, DW-04,
// P5, P14; entrega 5.2a). Solo lectura: la pantalla llega con la 5.2b.
//
// - «N pedidos web por despachar», por almacén de salida (despacho) o por local de recojo, solo lo
//   que quien mira puede atender: el central con `pedidos.despachar`, una tienda con
//   `pedidos.despachar_tienda` en su local, un recojo con `pedidos.entregar_recojo` en su local.
// - «Pago a revisar» y «devolución fallida», solo para quien tiene `pagos_web.resolver` (admin).
// Sin datos de la clienta: solo cuántos.
// - `pendientesPagosWeb`: el detalle de esos dos avisos para la pantalla del admin (5.2b).
import { obtenerDb } from "@aspire/db";
import { almacen, local, pagoPasarela, pedidoWeb } from "@aspire/db/schema";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { autorizar, localesPermitidos, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";

/**
 * Un cobro «a revisar» que sigue abierto: sin devolución pedida de su transacción ni cerrado por el
 * admin (`resuelto_por`, 0041). Es la misma condición que cuenta el aviso.
 */
const cobroARevisarAbierto = and(
  eq(pagoPasarela.tipo, "cobro"),
  eq(pagoPasarela.resultado, "a_revisar"),
  isNull(pagoPasarela.resueltoPor),
  sql`not exists (
    select 1 from "erp"."pago_pasarela" "dev"
    where "dev"."tipo" = 'devolucion'
      and "dev"."proveedor" = ${pagoPasarela.proveedor}
      and "dev"."transaccion_id" = ${pagoPasarela.transaccionId}
  )`,
);

export interface PorDespacharWeb {
  /** `despacho`: sale del almacén a domicilio; `recojo`: lo retira la clienta en el local. */
  tipo: "despacho" | "recojo";
  /** El almacén de salida (despacho) o el del local de recojo. */
  almacenId: string;
  localId: string;
  local: string;
  cantidad: number;
}

export interface AvisosPedidosWeb {
  porDespachar: PorDespacharWeb[];
  /** Cobros «a revisar» sin devolución pedida ni cerrados por el admin (P5, P18, 0041). */
  pagosARevisar: number | null;
  /** Devoluciones por la pasarela que fallaron tres veces (DW-09, P14). Nulo si no le toca. */
  devolucionesFallidas: number | null;
}

function puedeEn(alcance: "todos" | readonly string[], localId: string): boolean {
  return alcance === "todos" || alcance.includes(localId);
}

/**
 * Lo que el encabezado avisa del pedido web a este usuario; `null` si no le toca nada (no tiene
 * los permisos o no hay nada pendiente).
 */
export async function avisosPedidosWeb(
  actor: Actor,
  opciones: { ahora?: Date } = {},
): Promise<AvisosPedidosWeb | null> {
  const ahora = opciones.ahora ?? new Date();
  const central = puedeEnAlgunLocal(actor, "pedidos.despachar", ahora);
  const tiendas = localesPermitidos(actor, "pedidos.despachar_tienda", ahora);
  const recojos = localesPermitidos(actor, "pedidos.entregar_recojo", ahora);
  const resolver = puedeEnAlgunLocal(actor, "pagos_web.resolver", ahora);
  const ve = central || tiendas.length > 0 || tiendas === "todos";
  const veRecojos = recojos === "todos" || recojos.length > 0;
  if (!ve && !veRecojos && !resolver) return null;
  const db = obtenerDb();

  const porDespachar: PorDespacharWeb[] = [];
  if (ve || veRecojos) {
    // Despacho: el local del almacén de salida. Recojo: el local de recojo (su almacén es el de
    // salida, crearPedidoWeb lo exige).
    const filas = await db
      .select({
        tipo: pedidoWeb.entrega,
        almacenId: pedidoWeb.almacenOrigenId,
        localId: local.id,
        local: local.nombre,
        tipoLocal: local.tipo,
        cantidad: sql<number>`count(*)::int`,
      })
      .from(pedidoWeb)
      .innerJoin(almacen, eq(almacen.id, pedidoWeb.almacenOrigenId))
      .innerJoin(local, eq(local.id, almacen.localId))
      .where(eq(pedidoWeb.estado, "pagado"))
      .groupBy(pedidoWeb.entrega, pedidoWeb.almacenOrigenId, local.id, local.nombre, local.tipo)
      .orderBy(asc(local.nombre), asc(pedidoWeb.entrega));
    for (const f of filas) {
      const toca =
        f.tipo === "recojo"
          ? puedeEn(recojos, f.localId)
          : f.tipoLocal === "tienda"
            ? puedeEn(tiendas, f.localId)
            : central;
      if (!toca) continue;
      porDespachar.push({
        tipo: f.tipo,
        almacenId: f.almacenId,
        localId: f.localId,
        local: f.local,
        cantidad: f.cantidad,
      });
    }
  }

  let pagosARevisar: number | null = null;
  let devolucionesFallidas: number | null = null;
  if (resolver) {
    // Un cobro «a revisar» deja de avisar cuando se pide su devolución (misma transacción) o
    // cuando el admin lo cierra sin devolver (0041, `resuelto_por`).
    const [revisar] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(pagoPasarela)
      .where(cobroARevisarAbierto);
    const [fallidas] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(pagoPasarela)
      .where(and(eq(pagoPasarela.tipo, "devolucion"), eq(pagoPasarela.estado, "fallida")));
    pagosARevisar = revisar?.n ?? 0;
    devolucionesFallidas = fallidas?.n ?? 0;
  }

  if (porDespachar.length === 0 && !pagosARevisar && !devolucionesFallidas) return null;
  return { porDespachar, pagosARevisar, devolucionesFallidas };
}

/** Un cobro «a revisar» sin resolver, para que el admin decida (P5, P18, CW-10). */
export interface PagoARevisar {
  /** El id del cobro (`pago_pasarela`): es el que recibe `resolverPagoARevisar`. */
  cobroId: string;
  pedidoId: string;
  pedidoNumero: string;
  /** Lo cobrado por la pasarela (`numeric(14,2)` como texto). */
  monto: string;
  moneda: string;
  proveedor: string;
  /** La transacción en la pasarela, para buscarla en su panel. */
  transaccionId: string;
  /** Cuándo llegó el aviso del cobro. */
  recibidoEn: Date;
  /** Por qué quedó a revisar: un código corto (`monto`, `moneda`, `estado` o el error). */
  motivo: string | null;
}

/** Una devolución por la pasarela que falló tres veces (DW-09, P14). */
export interface DevolucionFallida {
  /** El id de la devolución (`pago_pasarela`): es el que recibe `marcarDevolucionHechaAMano`. */
  devolucionId: string;
  pedidoId: string;
  pedidoNumero: string;
  /** Lo que había que devolver (`numeric(14,2)` como texto). */
  monto: string;
  moneda: string;
  proveedor: string;
  /** La transacción del cobro que se devuelve. */
  transaccionId: string;
  intentos: number;
  /** Cuándo falló el último intento. */
  fallidaEn: Date;
  /** El resultado del último intento: código y estado HTTP, sin datos de tarjeta. */
  resultado: string | null;
}

export interface PendientesPagosWeb {
  pagosARevisar: PagoARevisar[];
  devolucionesFallidas: DevolucionFallida[];
}

/**
 * Para la pantalla del admin (5.2b): los cobros «a revisar» sin resolver y las devoluciones por la
 * pasarela `fallida`, los más antiguos primero. Solo `pagos_web.resolver` (lo verifica aquí, en el
 * servidor). Sin datos personales (ni correo, ni nombre, ni documento) ni de tarjeta (ni marca ni
 * dígitos): el número del pedido, el monto, la transacción, la fecha y el motivo o resultado.
 */
export async function pendientesPagosWeb(
  actor: Actor,
  opciones: { ahora?: Date } = {},
): Promise<PendientesPagosWeb> {
  autorizar(actor, "pagos_web.resolver", { ahora: opciones.ahora ?? new Date() });
  const db = obtenerDb();
  const pagosARevisar = await db
    .select({
      cobroId: pagoPasarela.id,
      pedidoId: pedidoWeb.id,
      pedidoNumero: pedidoWeb.numero,
      monto: pagoPasarela.monto,
      moneda: pagoPasarela.moneda,
      proveedor: pagoPasarela.proveedor,
      transaccionId: pagoPasarela.transaccionId,
      recibidoEn: pagoPasarela.recibidoEn,
      motivo: pagoPasarela.ultimoError,
    })
    .from(pagoPasarela)
    .innerJoin(pedidoWeb, eq(pedidoWeb.id, pagoPasarela.pedidoWebId))
    .where(cobroARevisarAbierto)
    .orderBy(asc(pagoPasarela.recibidoEn), asc(pagoPasarela.id));
  const devolucionesFallidas = await db
    .select({
      devolucionId: pagoPasarela.id,
      pedidoId: pedidoWeb.id,
      pedidoNumero: pedidoWeb.numero,
      monto: pagoPasarela.monto,
      moneda: pagoPasarela.moneda,
      proveedor: pagoPasarela.proveedor,
      transaccionId: pagoPasarela.transaccionId,
      intentos: pagoPasarela.intentos,
      fallidaEn: pagoPasarela.updatedAt,
      resultado: pagoPasarela.ultimoError,
    })
    .from(pagoPasarela)
    .innerJoin(pedidoWeb, eq(pedidoWeb.id, pagoPasarela.pedidoWebId))
    .where(and(eq(pagoPasarela.tipo, "devolucion"), eq(pagoPasarela.estado, "fallida")))
    .orderBy(asc(pagoPasarela.updatedAt), asc(pagoPasarela.id));
  return { pagosARevisar, devolucionesFallidas };
}
