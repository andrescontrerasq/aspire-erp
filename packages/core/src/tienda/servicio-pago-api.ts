// Lo que leen las rutas de pago de `apps/api` con el rol `aspire_api` (docs/modulos/pago-web.md,
// secciones 3, 8 y 12; entrega 5.1c). Solo lo que la base le da a ese rol (`rol-api.integracion.test.ts`
// lo fija): el estado y el comprobante por columna (0040), y el total, el correo y el despacho de UN
// pedido por las funciones `SECURITY DEFINER` de la 0041, y cómo va cada uno de sus cobros por la de
// la 0062. Nada de cliente, costos ni almacén.
import { obtenerDb } from "@aspire/db";
import { comprobante, pedidoWeb } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { ErrorDeNegocio } from "../errores";
import {
  estadoPagoParaTienda,
  RESOLUCIONES_COBRO,
  type CobroDePedidoWeb,
  type EstadoPagoTienda,
} from "./cobro-a-revisar";
import { decidirFormularioPago, numeroComprobanteWeb, type ErrorFormularioPago } from "./pago-api";
import { RESULTADOS_PAGO_PASARELA } from "./pago-web";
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

const FilaCobro = z.object({
  estado: z.enum(["aprobado", "rechazado"]),
  resultado: z.enum(RESULTADOS_PAGO_PASARELA).nullable(),
  resolucion: z.enum(RESOLUCIONES_COBRO).nullable(),
  resuelto_en: z.coerce.date().nullable(),
});

/** Cómo va cada cobro del pedido (`erp.pedido_web_pago`, 0062): sin monto, motivo ni transacción. */
async function cobrosDelPedido(numero: string): Promise<CobroDePedidoWeb[]> {
  const filas = await obtenerDb().execute(
    sql`select estado, resultado, resolucion, resuelto_en from "erp"."pedido_web_pago"(${numero})`,
  );
  return [...filas].map((f) => {
    const c = FilaCobro.parse(f);
    return {
      estado: c.estado,
      resultado: c.resultado,
      resolucion: c.resolucion,
      resueltoEn: c.resuelto_en,
    };
  });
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
    {
      estado: aEstado(p.estado),
      venceEn: new Date(p.vence_en),
      cobros: await cobrosDelPedido(numero),
    },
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
  /** Un cobro que no es (o aún no es) la venta del pedido (sección 12); nulo si no hay. */
  pago: EstadoPagoTienda | null;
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
 * domicilio, el courier y la guía; y cómo va un cobro «a revisar» (sección 12). Sin cliente,
 * montos, costos ni almacén.
 */
export async function estadoPedidoWeb(numero: string): Promise<EstadoPedidoParaTienda> {
  const db = obtenerDb();
  const [p] = await db
    .select({ estado: pedidoWeb.estado, ventaId: pedidoWeb.ventaId })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, numero));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  const pago = estadoPagoParaTienda(await cobrosDelPedido(numero));
  if (!p.ventaId) return { numero, estado: p.estado, comprobante: null, despacho: null, pago };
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
    pago,
  };
}
