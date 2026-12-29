// Reglas puras del pago del pedido web (docs/modulos/pago-web.md, aprobada el 2026-12-12).
// Sin base de datos ni HTTP: el worker lee el pedido y el aviso ya verificado, y llama aquí.
import { diaEnLima } from "../acceso/vigencia";
import { aTexto, dividir, monto, multiplicar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { EstadoPedidoWeb, MotivoCancelacionWeb } from "./pedido-web";

// Listas de `pago_pasarela` (migración 0040); repiten las de @aspire/db (listas-db.test.ts).
export const PROVEEDORES_PASARELA = ["simulador", "izipay"] as const;
export type ProveedorPasarela = (typeof PROVEEDORES_PASARELA)[number];
export const TIPOS_PAGO_PASARELA = ["cobro", "devolucion"] as const;
export const ESTADOS_PAGO_PASARELA = [
  "aprobado",
  "rechazado",
  "pendiente",
  "enviada",
  "fallida",
  "hecha_a_mano",
] as const;
export type EstadoPagoPasarela = (typeof ESTADOS_PAGO_PASARELA)[number];
export const RESULTADOS_PAGO_PASARELA = [
  "pagado",
  "repetido",
  "tardio_sin_stock",
  "a_revisar",
  "doble",
  "rechazado",
] as const;
export type ResultadoPagoPasarela = (typeof RESULTADOS_PAGO_PASARELA)[number];

const CIEN = monto("100");
/** Hasta 2 decimales, sin signo: lo que puede cobrar una pasarela. */
const MONTO_COBRABLE = /^\d+(\.\d{1,2})?$/;

function centimosInvalidos(mensaje: string): ErrorDeNegocio {
  return new ErrorDeNegocio("CENTIMOS_INVALIDOS", mensaje);
}

/**
 * Monto en soles a céntimos enteros, exacto (S/ 289.80 → 28980). Lo que se manda a la pasarela
 * y lo que se compara con su aviso. Rechaza negativos y más de 2 decimales: no se redondea.
 */
export function aCentimos(texto: string): number {
  const valor = monto(texto); // MONTO_INVALIDO si no es un número decimal
  if (!MONTO_COBRABLE.test(texto)) {
    throw centimosInvalidos(
      `El monto ${texto} no se puede cobrar: debe ser positivo y con 2 decimales como máximo.`,
    );
  }
  const centimos = multiplicar(valor, CIEN);
  if (!centimos.isInteger() || centimos.greaterThan(Number.MAX_SAFE_INTEGER)) {
    throw centimosInvalidos(`El monto ${texto} no cabe en céntimos.`);
  }
  return centimos.toNumber();
}

/** Céntimos enteros a monto en soles con 2 decimales (28980 → "289.80"). */
export function desdeCentimos(centimos: number): string {
  if (!Number.isSafeInteger(centimos) || centimos < 0) {
    throw centimosInvalidos(`${String(centimos)} no es una cantidad de céntimos válida.`);
  }
  return aTexto(dividir(monto(String(centimos)), CIEN));
}

/** Lo que el worker sabe del pedido al procesar un aviso. */
export interface PedidoParaAviso {
  estado: EstadoPedidoWeb;
  /** Texto: la migración 0040 agrega motivos nuevos (pago_tardio_sin_stock, recojo_vencido…). */
  motivoCancelacion: string | null;
  /** Total con IGV que guardó el pedido, "289.80". */
  total: string;
  venceEn: Date;
  /** Sus datos personales ya se borraron (clientes.md 14.8, C21). */
  anonimizado: boolean;
  /** Transacciones de cobro de este pedido ya registradas en `pago_pasarela`. */
  transaccionesRegistradas: readonly string[];
}

/** El aviso ya verificado por la firma (`@aspire/pasarela`). */
export interface AvisoParaDecidir {
  estado: "aprobado" | "rechazado";
  transaccionId: string;
  montoCentimos: number;
  moneda: string;
}

export type DecisionAviso =
  /** Regla 4: confirmar el pago con la reserva vigente. */
  | { accion: "pagar" }
  /** Regla 2: el mismo aviso otra vez (IPN repetida o respaldo del navegador). No hace nada. */
  | { accion: "repetido" }
  /** Regla 5: se guarda; el pedido sigue esperando el pago (P4). */
  | { accion: "rechazado" }
  /** Regla 3 (P5): no se confirma ni se devuelve solo; lo mira el `admin`. */
  | { accion: "a_revisar"; motivo: "monto" | "moneda" | "estado" | "anonimizado" }
  /** Regla 6: intentar reservar de nuevo; si no alcanza, devolver todo y cancelar. */
  | { accion: "tardio" }
  /** Regla 8 (P6): otra transacción para un pedido ya pagado: se devuelve completa. */
  | { accion: "doble"; devolverCentimos: number };

/** Cancelado por la tienda sin cobro de por medio: un pago que llega después es tardío. */
const CANCELADO_SIN_COBRO: readonly string[] = [
  "abandono",
  "pago_rechazado",
] satisfies readonly MotivoCancelacionWeb[];

/**
 * Qué hacer con un aviso de pago verificado (sección 4). El orden importa: repetido primero
 * (idempotencia), luego el rechazo, luego monto y moneda (P5: con una diferencia no se mueve
 * dinero solo, ni siquiera para un pago doble o tardío), y por último el estado del pedido. Un
 * pedido anonimizado no se confirma (clientes.md, C21): crearía una ficha y un comprobante falsos.
 * `ahora` decide si la reserva sigue vigente: vence en el instante `venceEn`, como
 * `vencerPedidosWeb` (`vence_en <= ahora`), aunque la tarea aún no lo haya marcado.
 */
export function decidirAviso(
  pedido: PedidoParaAviso,
  aviso: AvisoParaDecidir,
  ahora: Date,
): DecisionAviso {
  if (pedido.transaccionesRegistradas.includes(aviso.transaccionId)) return { accion: "repetido" };
  if (aviso.estado === "rechazado") return { accion: "rechazado" };

  const esperado = aCentimos(pedido.total);
  if (aviso.moneda !== "PEN") return { accion: "a_revisar", motivo: "moneda" };
  // Céntimos enteros: la comparación es exacta.
  if (aviso.montoCentimos !== esperado) {
    return { accion: "a_revisar", motivo: "monto" };
  }

  const tardio: DecisionAviso = pedido.anonimizado
    ? { accion: "a_revisar", motivo: "anonimizado" }
    : { accion: "tardio" };

  switch (pedido.estado) {
    case "esperando_pago":
      if (pedido.anonimizado) return tardio;
      return ahora.getTime() < pedido.venceEn.getTime() ? { accion: "pagar" } : tardio;
    case "vencido":
      return tardio;
    case "pagado":
    case "despachado":
      return { accion: "doble", devolverCentimos: aviso.montoCentimos };
    case "cancelado":
      // Otro motivo (cancelado desde el ERP, recojo vencido, tardío sin stock) ya tuvo un cobro
      // y su devolución: la spec no dice qué hacer con un segundo cobro, así que lo mira el admin.
      return pedido.motivoCancelacion !== null &&
        CANCELADO_SIN_COBRO.includes(pedido.motivoCancelacion)
        ? tardio
        : { accion: "a_revisar", motivo: "estado" };
  }
}

/** Días calendario de Lima desde el pago (P12). */
export const DIA_RECORDATORIO_RECOJO_WEB = 5;
export const DIA_CANCELACION_RECOJO_WEB = 7;

/** La hora `hhmm` de Lima del día que está `dias` después del día de `fecha` en Lima. */
function horaEnLimaTrasDias(fecha: Date, dias: number, hhmm: string): Date {
  const [a, m, d] = diaEnLima(fecha).split("-").map(Number) as [number, number, number];
  const dia = new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
  // Lima no tiene horario de verano: siempre -05:00.
  return new Date(`${dia}T${hhmm}:00-05:00`);
}

/** P12 y DW-05: recordatorio del recojo el día 5 a las 10:00 de Lima. */
export function recordatorioRecojoEn(pagadoEn: Date): Date {
  return horaEnLimaTrasDias(pagadoEn, DIA_RECORDATORIO_RECOJO_WEB, "10:00");
}

/** P12 y DW-06: cancelación automática del recojo el día 7 a las 22:00 de Lima. */
export function cancelacionRecojoEn(pagadoEn: Date): Date {
  return horaEnLimaTrasDias(pagadoEn, DIA_CANCELACION_RECOJO_WEB, "22:00");
}

/** DW-06 y DW-07: el recojo no retirado se cancela desde las 22:00 del día 7 (no antes). */
export function recojoVencido(pagadoEn: Date, ahora: Date): boolean {
  return ahora.getTime() >= cancelacionRecojoEn(pagadoEn).getTime();
}
