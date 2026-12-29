// Lo que leen las rutas de pago de `apps/api` con el rol `aspire_api` (docs/modulos/pago-web.md,
// secciones 3 y 8; entrega 5.1c). Solo lo que la base le da a ese rol (`rol-api.integracion.test.ts`
// lo fija): el estado y el comprobante por columna (0040), y el total, el correo y el despacho de UN
// pedido por las funciones `SECURITY DEFINER` de la 0041. Nada de cliente, costos ni almacén.
import { obtenerDb } from "@aspire/db";
import { comprobante, pedidoWeb } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { ErrorDeNegocio } from "../errores";
import { decidirFormularioPago, numeroComprobanteWeb, type ErrorFormularioPago } from "./pago-api";
import { ESTADOS_PEDIDO_WEB, type EstadoPedidoWeb } from "./pedido-web";
export type PedidoParaPago =
  | {
      tipo: "pedir";
      numero: string;
      /** El total que guardó el pedido (PG-01: nunca un monto que mande la tienda). */
      total: string;
      /** P17: el único dato de la clienta que va a la pasarela. */
      correo: string;
    }
  | { tipo: "rechazar"; error: ErrorFormularioPago };

function aEstado(texto: string): EstadoPedidoWeb {
  const estado = ESTADOS_PEDIDO_WEB.find((e) => e === texto);
  if (!estado) throw new Error(`Estado de pedido web desconocido: ${texto}`);
  return estado;
}

/**
 * Lo que hace falta para pedir el formulario de pago de un pedido (PG-01, PG-02). Lo lee
 * `erp.pedido_web_para_pago` (migración 0041): el estado y el vencimiento siempre; el total y el
 * correo solo si el pedido espera el pago con la reserva vigente (la API no lee esas columnas).
 */
export async function pedidoParaPago(
  numero: string,
  opciones: { ahora?: Date } = {},
): Promise<PedidoParaPago> {
  const ahora = opciones.ahora ?? new Date();
  const filas = await obtenerDb().execute<{
    estado: string;
    vence_en: string | Date;
    total: string | null;
    correo: string | null;
  }>(sql`select estado, vence_en, total::text as total, correo
    from "erp"."pedido_web_para_pago"(${numero})`);
  const [p] = [...filas];
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  const decision = decidirFormularioPago(
    // Los cobros del pedido se leen desde la entrega RV2 (migración 0062, pago-web.md sección 12).
    { estado: aEstado(p.estado), venceEn: new Date(p.vence_en), cobros: [] },
    ahora,
  );
  if (decision.tipo === "rechazar") return decision;
  // La base ya lo dio por vencido (su reloj llegó a `vence_en`): no entrega el total ni el correo.
  if (p.total === null || p.correo === null) return { tipo: "rechazar", error: "pedido_vencido" };
  return { tipo: "pedir", numero, total: p.total, correo: p.correo };
}

export interface EstadoPedidoParaTienda {
  numero: string;
  estado: EstadoPedidoWeb;
  /** `B004-00000001`, o nulo si aún no hay venta. */
  comprobante: string | null;
  /** Courier y guía, solo de un pedido despachado a domicilio. */
  despacho: { courier: string; guia: string } | null;
}

/** Courier y guía de un pedido despachado a domicilio (`erp.pedido_web_despacho`, 0041). */
async function despachoDe(numero: string): Promise<{ courier: string; guia: string } | null> {
  const filas = await obtenerDb().execute<{ courier: string | null; guia: string | null }>(
    sql`select courier, guia from "erp"."pedido_web_despacho"(${numero})`,
  );
  const [d] = [...filas];
  return d?.courier && d.guia ? { courier: d.courier, guia: d.guia } : null;
}

/**
 * Estado del pedido para la tienda (PG-15): el estado, el número del comprobante y, si salió a
 * domicilio, el courier y la guía. Sin cliente, montos, costos ni almacén.
 */
export async function estadoPedidoWeb(numero: string): Promise<EstadoPedidoParaTienda> {
  const db = obtenerDb();
  const [p] = await db
    .select({ estado: pedidoWeb.estado, ventaId: pedidoWeb.ventaId })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, numero));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  if (!p.ventaId) return { numero, estado: p.estado, comprobante: null, despacho: null };
  // Una venta tiene una sola boleta o factura; la nota de crédito no lleva `venta_id`.
  const [cpe] = await db
    .select({ serie: comprobante.serie, correlativo: comprobante.correlativo })
    .from(comprobante)
    .where(eq(comprobante.ventaId, p.ventaId));
  return {
    numero,
    estado: p.estado,
    comprobante: cpe ? numeroComprobanteWeb(cpe.serie, cpe.correlativo) : null,
    despacho: p.estado === "despachado" ? await despachoDe(numero) : null,
  };
}
