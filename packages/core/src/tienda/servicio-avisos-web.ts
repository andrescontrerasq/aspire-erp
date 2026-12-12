// Avisos del pedido web en el encabezado del ERP (docs/modulos/pago-web.md, DW-01, DW-02, DW-04,
// P5, P14; entrega 5.2a). Solo lectura: la pantalla llega con la 5.2b.
//
// - «N pedidos web por despachar», por almacén de salida (despacho) o por local de recojo, solo lo
//   que quien mira puede atender: el central con `pedidos.despachar`, una tienda con
//   `pedidos.despachar_tienda` en su local, un recojo con `pedidos.entregar_recojo` en su local.
// - «Pago a revisar» y «devolución fallida», solo para quien tiene `pagos_web.resolver` (admin).
// Sin datos de la clienta: solo cuántos.
import { obtenerDb } from "@aspire/db";
import { almacen, local, pagoPasarela, pedidoWeb } from "@aspire/db/schema";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { localesPermitidos, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";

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
      .where(
        and(
          eq(pagoPasarela.tipo, "cobro"),
          eq(pagoPasarela.resultado, "a_revisar"),
          isNull(pagoPasarela.resueltoPor),
          sql`not exists (
            select 1 from "erp"."pago_pasarela" "dev"
            where "dev"."tipo" = 'devolucion'
              and "dev"."proveedor" = ${pagoPasarela.proveedor}
              and "dev"."transaccion_id" = ${pagoPasarela.transaccionId}
          )`,
        ),
      );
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
