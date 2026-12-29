// Derecho de cancelación del titular (docs/modulos/clientes.md, sección 14; aprobada por Andrés el
// 2026-12-16, Ley 29733 y DS 016-2024-JUS). Reglas puras: el servicio de la entrega 8.4b las llama
// y la función de la base (0053) vuelve a comprobar los bloqueos con la ficha bloqueada.
import { ErrorDeNegocio } from "../errores";
import { aTexto, comparar, monto } from "../dinero";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";
import type { PendienteDeFusion } from "./fusion";

/** C2: por dónde llegó el pedido. */
export const CANALES_SOLICITUD_CANCELACION = ["tienda", "chat", "correo", "web"] as const;
export type CanalSolicitudCancelacion = (typeof CANALES_SOLICITUD_CANCELACION)[number];

export const VERIFICACION_MIN = 5;
export const VERIFICACION_MAX = 300;
/** CA-P2: plazo provisional hasta que lo confirme un abogado (parámetro). */
export const PLAZO_CANCELACION_DIAS_HABILES = 10;
/** C13: lo que hay que escribir para confirmar. */
export const CONFIRMACION_CANCELACION = "ANONIMIZAR";
/** C7: el nombre que queda en la ficha. */
export const NOMBRE_ANONIMIZADO = "Cliente anonimizado";

/** C4: lo abierto que impide anonimizar: lo de la fusión (F6), el dinero de un pedido web y las garantías (C18, C24). */
export type PendienteDeCancelacion =
  PendienteDeFusion | { tipo: "pago_web" | "garantia"; referencia: string };

/** C2: la solicitud se registra con fecha, canal y cómo se verificó al titular. */
export function validarSolicitudCancelacion(
  datos: { canal: CanalSolicitudCancelacion; verificacion: string; recibidaEl: string },
  hoy: string,
): void {
  const texto = datos.verificacion.trim();
  if (!CANALES_SOLICITUD_CANCELACION.includes(datos.canal)) {
    throw new ErrorDeNegocio("SOLICITUD_INVALIDA", "Elige por dónde llegó la solicitud.");
  }
  if (texto.length < VERIFICACION_MIN || texto.length > VERIFICACION_MAX) {
    throw new ErrorDeNegocio(
      "SOLICITUD_INVALIDA",
      `Explica cómo se verificó que es el titular (de ${VERIFICACION_MIN} a ${VERIFICACION_MAX} caracteres).`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.recibidaEl) || datos.recibidaEl > hoy) {
    throw new ErrorDeNegocio("SOLICITUD_INVALIDA", "La fecha en que llegó no puede ser futura.");
  }
}

const dia = (d: string) => new Date(`${d}T12:00:00Z`);
const texto = (d: Date) => d.toISOString().slice(0, 10);
const habil = (d: Date) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;

/**
 * CA-P2: el último día para responder, contando días hábiles (lunes a viernes) desde el día
 * siguiente al que llegó. Los feriados aún no se descuentan: el plazo es un parámetro provisional.
 */
export function venceSolicitudCancelacion(recibidaEl: string, diasHabiles: number): string {
  const d = dia(recibidaEl);
  let quedan = diasHabiles;
  while (quedan > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (habil(d)) quedan--;
  }
  return texto(d);
}

/** C2: días hábiles que quedan hasta el vencimiento (0 si ya pasó). */
export function diasHabilesRestantes(vence: string, hoy: string): number {
  if (hoy >= vence) return 0;
  const d = dia(hoy);
  let n = 0;
  while (texto(d) < vence) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (habil(d)) n++;
  }
  return n;
}

/** C3 (CA-13): vencida = sin atender después del último día. */
export function estadoSolicitudCancelacion(
  s: { vence: string; atendida: boolean },
  hoy: string,
): "atendida" | "pendiente" | "vencida" {
  if (s.atendida) return "atendida";
  return hoy > s.vence ? "vencida" : "pendiente";
}

/** Lo que las reglas necesitan de la ficha. */
export interface FichaParaCancelar {
  tipoDocumento: TipoDocumentoIdentidad;
  anonimizada: boolean;
  /** Si fue absorbida en una fusión: se anonimiza igual (sus datos siguen en la ficha). */
  fusionadaEnId: string | null;
}

/** Bloqueos de C4 a C6 y la confirmación de C13. El permiso (C1) lo revisa el servicio. */
export function validarCancelacion(datos: {
  ficha: FichaParaCancelar;
  pendientes: readonly PendienteDeCancelacion[];
  /** C5: saldo vivo de sus notas de crédito, en soles. */
  saldoNotas: string;
  saldoInformado: boolean;
  confirmacion: string;
}): void {
  if (datos.ficha.tipoDocumento === "0") {
    throw new ErrorDeNegocio("CLIENTE_VARIOS", "El cliente VARIOS no se anonimiza.");
  }
  if (datos.ficha.anonimizada) {
    throw new ErrorDeNegocio("CLIENTE_YA_ANONIMIZADO", "Esta ficha ya se anonimizó.");
  }
  if (datos.pendientes.length > 0) {
    throw new ErrorDeNegocio(
      "CLIENTE_CON_PENDIENTES",
      `Cierra primero lo que está abierto: ${datos.pendientes.map((p) => p.referencia).join("; ")}.`,
    );
  }
  if (comparar(monto(datos.saldoNotas), monto("0")) > 0 && !datos.saldoInformado) {
    throw new ErrorDeNegocio(
      "SALDO_SIN_INFORMAR",
      `Tiene S/ ${aTexto(monto(datos.saldoNotas))} en notas de crédito: confirma que se le informó.`,
    );
  }
  if (datos.confirmacion.trim() !== CONFIRMACION_CANCELACION) {
    throw new ErrorDeNegocio(
      "CONFIRMACION_INVALIDA",
      `Escribe ${CONFIRMACION_CANCELACION} para confirmar: no se puede deshacer.`,
    );
  }
}
