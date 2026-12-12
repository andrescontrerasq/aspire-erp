// Lo que leen las rutas de pago de `apps/api` con el rol `aspire_api` (docs/modulos/pago-web.md,
// secciones 3 y 8; entrega 5.1c). Solo columnas que la migración 0040 le da a ese rol
// (`rol-api.integracion.test.ts` las fija): nada de cliente, costos ni almacén.
import { obtenerDb } from "@aspire/db";
import { comprobante, pedidoWeb } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { ErrorDeNegocio } from "../errores";
import { decidirFormularioPago, numeroComprobanteWeb, type ErrorFormularioPago } from "./pago-api";
import type { EstadoPedidoWeb } from "./pedido-web";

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

/**
 * Lo que hace falta para pedir el formulario de pago de un pedido (PG-01, PG-02). Primero el
 * estado (con las columnas que ya tiene `aspire_api`); el total y el correo solo si se puede pagar.
 *
 * **Pendiente de permisos (2026-12-12):** la 0040 no le da a `aspire_api` `SELECT` de
 * `pedido_web.total` ni de `pedido_web.correo` (el correo no se lee por diseño, PW2). Hasta que se
 * decida cómo leerlos (pago-web.md, sección 11), esta lectura falla con «permiso denegado» y la
 * ruta responde 500. El estado (PG-02) sí funciona.
 */
export async function pedidoParaPago(
  numero: string,
  opciones: { ahora?: Date } = {},
): Promise<PedidoParaPago> {
  const ahora = opciones.ahora ?? new Date();
  const db = obtenerDb();
  const [p] = await db
    .select({ id: pedidoWeb.id, estado: pedidoWeb.estado, venceEn: pedidoWeb.venceEn })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, numero));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  const decision = decidirFormularioPago(p, ahora);
  if (decision.tipo === "rechazar") return decision;
  const [montos] = await db
    .select({ total: pedidoWeb.total, correo: pedidoWeb.correo })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.id, p.id));
  if (!montos) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  return { tipo: "pedir", numero, total: montos.total, correo: montos.correo };
}

export interface EstadoPedidoParaTienda {
  numero: string;
  estado: EstadoPedidoWeb;
  /** `B004-00000001`, o nulo si aún no hay venta. */
  comprobante: string | null;
}

/**
 * Estado del pedido para la tienda (PG-15): el estado y el número del comprobante. Sin cliente,
 * montos, costos ni almacén.
 */
export async function estadoPedidoWeb(numero: string): Promise<EstadoPedidoParaTienda> {
  const db = obtenerDb();
  const [p] = await db
    .select({ estado: pedidoWeb.estado, ventaId: pedidoWeb.ventaId })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, numero));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  if (!p.ventaId) return { numero, estado: p.estado, comprobante: null };
  // Una venta tiene una sola boleta o factura; la nota de crédito no lleva `venta_id`.
  const [cpe] = await db
    .select({ serie: comprobante.serie, correlativo: comprobante.correlativo })
    .from(comprobante)
    .where(eq(comprobante.ventaId, p.ventaId));
  return {
    numero,
    estado: p.estado,
    comprobante: cpe ? numeroComprobanteWeb(cpe.serie, cpe.correlativo) : null,
  };
}
