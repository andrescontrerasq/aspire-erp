// Cobro web «a revisar» (docs/modulos/pago-web.md, sección 12, aprobada el 2026-12-29): qué se le
// dice a la tienda, cuándo se bloquea un segundo pago, con qué resultado se cierra y qué correo
// recibe la clienta. Reglas puras, sin base de datos.
import type { RespuestaEstadoPedido } from "@aspire/contratos";
import type { DatosCorreo } from "@aspire/correo";
import { z } from "zod";
import { ErrorDeNegocio } from "../errores";
import { DIAS_DEVOLUCION_PASARELA } from "./correo";
import type { ResultadoPagoPasarela } from "./pago-web";

/** Cómo cerró el `admin` un cobro «a revisar» (regla 4). */
export const RESOLUCIONES_COBRO = ["devuelto", "atendido"] as const;
export type ResolucionCobro = (typeof RESOLUCIONES_COBRO)[number];

/** Lo que la tienda lee en `pago.estado` de `GET /v1/pedidos/{id}` (regla 8). */
export type EstadoPagoTienda = NonNullable<RespuestaEstadoPedido["pago"]>["estado"];

/** Un cobro de la pasarela, sin monto, motivo ni transacción: no hacen falta para decidir. */
export interface CobroDePedidoWeb {
  estado: "aprobado" | "rechazado";
  /** Nulo mientras el worker no lo procesa. */
  resultado: ResultadoPagoPasarela | null;
  /** Nula si sigue abierto o si se cerró antes de la migración 0062. */
  resolucion: ResolucionCobro | null;
  resueltoEn: Date | null;
}

const sinProcesar = (c: CobroDePedidoWeb) => c.estado === "aprobado" && c.resultado === null;
const enRevision = (c: CobroDePedidoWeb) => c.resultado === "a_revisar" && c.resueltoEn === null;

/**
 * Regla 1: ¿hay un cobro aprobado cuyo dinero sigue con nosotros sin ser la venta del pedido?
 * Mientras lo haya, no se entrega otro formulario. Se miran todos los cobros, no solo el que ve la
 * tienda: uno «devuelto» después no libera el dinero de otro «atendido».
 */
export function hayDineroRetenido(cobros: readonly CobroDePedidoWeb[]): boolean {
  return cobros.some((c) => sinProcesar(c) || enRevision(c) || c.resolucion === "atendido");
}

/**
 * Regla 8: qué pasa con el pago, para mostrarlo en la web. Gana lo que aún se procesa, luego lo
 * que está en revisión y, entre los ya resueltos, el último. Nulo si no hay nada que decir.
 */
export function estadoPagoParaTienda(cobros: readonly CobroDePedidoWeb[]): EstadoPagoTienda | null {
  if (cobros.some(sinProcesar)) return "procesando";
  if (cobros.some(enRevision)) return "en_revision";
  let ultimo: { resolucion: ResolucionCobro; en: number } | null = null;
  for (const c of cobros) {
    if (!c.resolucion || !c.resueltoEn) continue;
    const en = c.resueltoEn.getTime();
    if (!ultimo || en > ultimo.en) ultimo = { resolucion: c.resolucion, en };
  }
  return ultimo?.resolucion ?? null;
}

/** Largo máximo del número de devolución que dio la pasarela (el de una devolución a mano). */
const LARGO_OPERACION = 60;

const esquemaResolucion = z.discriminatedUnion(
  "resolucion",
  [
    z.strictObject({ resolucion: z.literal("devuelto"), operacion: z.string().nullish() }),
    z.strictObject({ resolucion: z.literal("atendido"), operacion: z.null().optional() }),
  ],
  "Elige si ya devolviste el dinero o si lo atendiste de otra forma.",
);

export type ResolucionLeida =
  { resolucion: "devuelto"; operacion: string } | { resolucion: "atendido"; operacion: null };

/**
 * Regla 4: el resultado con que se cierra el cobro. «Devuelto» exige el número de la devolución
 * (RV-P7), porque el correo le dice a la clienta que su dinero va en camino.
 */
export function leerResolucionCobro(entrada: unknown): ResolucionLeida {
  const r = esquemaResolucion.parse(entrada);
  if (r.resolucion === "atendido") return { resolucion: "atendido", operacion: null };
  const operacion = r.operacion?.trim() ?? "";
  if (operacion === "" || operacion.length > LARGO_OPERACION) {
    throw new ErrorDeNegocio(
      "OPERACION_INVALIDA",
      "Escribe el número de la devolución que dio la pasarela.",
    );
  }
  return { resolucion: "devuelto", operacion };
}

/**
 * El correo del cobro (reglas 3, 5 y 6): «en revisión» mientras no tiene resultado y «resuelto»
 * después. Lleva el monto cobrado, no el total del pedido, y nunca la causa ni la transacción.
 */
export function datosCorreoCobro(
  pedido: { nombre: string; numero: string },
  cobro: { monto: string; moneda: string; resolucion: ResolucionCobro | null },
): DatosCorreo {
  const datos = {
    nombre: pedido.nombre,
    numero: pedido.numero,
    monto: cobro.monto,
    moneda: cobro.moneda,
  };
  if (cobro.resolucion === null) return { tipo: "pago_en_revision", datos };
  return {
    tipo: "pago_resuelto",
    datos: { ...datos, resolucion: cobro.resolucion, diasDevolucion: DIAS_DEVOLUCION_PASARELA },
  };
}
