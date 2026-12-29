// Cola del correo transaccional (docs/modulos/correo.md, aprobada el 2026-12-12): listas y reglas
// puras. El cuerpo no se guarda (regla 5): se arma al enviar con los datos del pedido, aquí, y la
// plantilla de `@aspire/correo` lo convierte en HTML y texto.
import type { DatosCorreo, LineaPedido } from "@aspire/correo";
import { aTexto, monto, restar, sumar } from "../dinero";
import { cancelacionRecojoEn } from "./pago-web";

// Repiten las de @aspire/db (correo.ts; listas-db.test.ts lo revisa).
export const TIPOS_CORREO = [
  "pedido_confirmado",
  "comprobante",
  "pedido_despachado",
  "listo_para_recoger",
  "recordatorio_recojo",
  "pedido_cancelado",
  "alerta_tienda",
  "codigo_verificacion",
  "codigo_puntos",
  "terminos_puntos",
  "aviso_vencimiento_puntos",
  "pago_en_revision",
  "pago_resuelto",
] as const;
export type TipoCorreoCola = (typeof TIPOS_CORREO)[number];
export const ESTADOS_CORREO = ["pendiente", "enviado", "fallido"] as const;
export type EstadoCorreo = (typeof ESTADOS_CORREO)[number];

/** Los correos de un cobro «a revisar» (pago-web.md, sección 12): uno de cada uno por cobro. */
export type TipoCorreoCobro = Extract<TipoCorreoCola, "pago_en_revision" | "pago_resuelto">;

/**
 * Los correos a la clienta del pedido web (las alertas van al equipo; el código de «Mis compras»
 * no es de un pedido; los de un cobro «a revisar» son del cobro).
 */
export type TipoCorreoPedido = Exclude<
  TipoCorreoCola,
  | "alerta_tienda"
  | "codigo_verificacion"
  | "codigo_puntos"
  | "terminos_puntos"
  | "aviso_vencimiento_puntos"
  | TipoCorreoCobro
>;

/**
 * Lo que la clienta lee si la tienda de recojo no tiene su horario guardado: se dice sin inventar
 * horas (recojo-tienda.md, 2.2).
 */
export const HORARIO_RECOJO = "El horario de atención de la tienda";

/**
 * En cuántos días ve la clienta la devolución a su tarjeta (correo «pedido cancelado»). Depende
 * de su banco; pendiente de confirmar con Izipay (entrega 5.1d).
 */
export const DIAS_DEVOLUCION_PASARELA = 15;

/** El pedido como lo lee el worker al enviar un correo. Sin costos ni almacén. */
export interface PedidoParaCorreo {
  numero: string;
  nombre: string;
  tipoDocumento: string;
  numeroDocumento: string;
  entrega: "despacho" | "recojo";
  direccion: string | null;
  referencia: string | null;
  /** El local de recojo, con su horario si lo tiene guardado. */
  local: { nombre: string; direccion: string; horario: string | null } | null;
  lineas: (LineaPedido & { descuento: string })[];
  costoEnvio: string;
  descuentoEnvio: string;
  total: string;
  pagadoEn: Date | null;
  motivoCancelacion: string | null;
  /** Solo si salió a domicilio: courier o motorizado, guía y el plazo de la zona (DW-01). */
  despacho?: { courier: string; guia: string; plazo: string } | null;
}

const MOTIVOS_CORREO = {
  pago_tardio_sin_stock: "pago_tardio_sin_stock",
  recojo_vencido: "recojo_vencido",
  cancelado_erp: "cancelado_desde_erp",
} as const;

/**
 * Los datos de la plantilla de cada correo de la clienta, a partir del pedido. Lanza si el tipo
 * no tiene lo que necesita (un recojo sin local, un cancelado sin motivo de cobro).
 */
export function datosCorreoPedido(tipo: TipoCorreoPedido, p: PedidoParaCorreo): DatosCorreo {
  const recojo = () => {
    if (!p.local || !p.pagadoEn) {
      throw new Error(`El correo ${tipo} necesita el local de recojo y la hora del pago.`);
    }
    return {
      nombre: p.nombre,
      numero: p.numero,
      local: p.local.nombre,
      direccion: p.local.direccion,
      horario: p.local.horario ?? HORARIO_RECOJO,
      fechaLimite: cancelacionRecojoEn(p.pagadoEn),
    };
  };
  switch (tipo) {
    case "pedido_confirmado": {
      const descuento = sumar(monto("0"), ...p.lineas.map((l) => monto(l.descuento)));
      const envio = restar(monto(p.costoEnvio), monto(p.descuentoEnvio));
      return {
        tipo,
        datos: {
          nombre: p.nombre,
          numero: p.numero,
          lineas: p.lineas.map((l) => ({
            nombre: l.nombre,
            talla: l.talla,
            color: l.color,
            cantidad: l.cantidad,
            precioUnitario: l.precioUnitario,
            total: l.total,
          })),
          descuento: aTexto(descuento),
          envio: aTexto(envio),
          total: p.total,
          entrega:
            p.entrega === "despacho"
              ? {
                  tipo: "domicilio",
                  direccion: [p.direccion, p.referencia].filter(Boolean).join(" · "),
                }
              : {
                  tipo: "recojo",
                  local: p.local?.nombre ?? "",
                  direccion: p.local?.direccion ?? "",
                  horario: p.local?.horario ?? HORARIO_RECOJO,
                },
          documento: { tipo: p.tipoDocumento, numero: p.numeroDocumento },
        },
      };
    }
    case "listo_para_recoger":
      return { tipo, datos: recojo() };
    case "recordatorio_recojo":
      return { tipo, datos: recojo() };
    case "pedido_cancelado": {
      const motivo =
        p.motivoCancelacion && p.motivoCancelacion in MOTIVOS_CORREO
          ? MOTIVOS_CORREO[p.motivoCancelacion as keyof typeof MOTIVOS_CORREO]
          : null;
      if (!motivo) throw new Error("El correo de cancelación es solo para un pedido ya cobrado.");
      return {
        tipo,
        datos: {
          nombre: p.nombre,
          numero: p.numero,
          motivo,
          montoDevuelto: p.total,
          diasDevolucion: DIAS_DEVOLUCION_PASARELA,
        },
      };
    }
    case "pedido_despachado": {
      if (!p.despacho) throw new Error("El correo de despacho necesita el courier y la guía.");
      return {
        tipo,
        datos: {
          nombre: p.nombre,
          numero: p.numero,
          transportista: p.despacho.courier,
          guia: p.despacho.guia,
          plazo: p.despacho.plazo,
        },
      };
    }
    case "comprobante":
      // Llega con el comprobante aceptado (CO-07).
      throw new Error(`El correo ${tipo} aún no se arma desde el pedido.`);
  }
}
