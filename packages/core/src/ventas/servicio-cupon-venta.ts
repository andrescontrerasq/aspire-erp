// El cupón sobre las líneas de una venta de caja o de un pedido por mensaje (docs/modulos/cupones.md,
// secciones 2, 4 y 7). Se llama dentro de la transacción de la venta o del pedido: valida el cupón
// con su candado (`validarCuponEnTransaccion`) y reemplaza los montos de las líneas que participan.
// El uso se registra después, en la misma transacción (`registrarUsoCupon`).
import type { Tx } from "../catalogo/productos";
import {
  lineasParaCupon,
  validarCuponEnTransaccion,
  type CuponValidado,
} from "../cupones/servicio";
import type {
  CanalCupon,
  DocumentoCupon,
  EnvioParaCupon,
  MontosEnvioCupon,
} from "../cupones/tipos";
import { comparar, monto } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import type { AfectacionIgvVenta } from "./montos";
import type { ClienteDeVenta } from "./comprobante";
import type { MotivoDescuentoLinea } from "./motivos-descuento";
import type { LineaPreparada } from "./servicio-lineas";

/** Una línea ya calculada, con el cupón si participa (motivo `cupon`). */
export interface LineaConCupon extends Omit<LineaPreparada, "motivo"> {
  motivo: MotivoDescuentoLinea | null;
  cuponId: string | null;
  /** «Este producto no participa de la promoción» (bajo costo), para mostrarlo en la pantalla. */
  avisoCupon: string | null;
}

export interface CuponEnLineas {
  /** `null` si el cupón no se aplica y no gasta uso (el envío ya era gratis, P7). */
  cupon: {
    id: string;
    codigo: string;
    aprobadoBajoCosto: boolean;
    aprobadoBajoCostoPor: string | null;
  } | null;
  lineas: LineaConCupon[];
  /** La línea de envío con su descuento (envío gratis del chat). */
  envio: MontosEnvioCupon | null;
  descuentoTotal: string;
  aviso: string | null;
}

export function sinCupon(lineas: readonly LineaPreparada[]): LineaConCupon[] {
  return lineas.map((l) => ({ ...l, cuponId: null, avisoCupon: null }));
}

/** El documento con el que se cuentan los usos; «VARIOS» (tipo 0) no tiene (P8). */
export function documentoDeCupon(
  cliente: Pick<ClienteDeVenta, "tipoDocumento" | "numeroDocumento"> | null,
): DocumentoCupon | null {
  if (!cliente || cliente.tipoDocumento === "0") return null;
  return { tipo: cliente.tipoDocumento, numero: cliente.numeroDocumento };
}

/** Lo mínimo de una línea para calcular el cupón: el precio antes del descuento y el motivo manual. */
export interface LineaBaseCupon {
  skuId: string;
  cantidad: number;
  /** Con IGV, antes del descuento. */
  precioUnitario: string;
  afectacionIgv: AfectacionIgvVenta;
  /** Motivo del descuento manual de la línea (`null` si no tiene); `cupon` no cuenta como manual. */
  motivo: string | null;
}

export interface DatosCuponDeLineas {
  codigo: string;
  canal: CanalCupon;
  documento: DocumentoCupon | null;
  ahora: Date;
  /** El almacén de salida: su costo promedio decide el bajo costo. */
  almacenId: string;
  envio: EnvioParaCupon | null;
  excluirPedidoMensajeId?: string;
}

/** Valida el cupón con su candado y calcula su resultado sobre las líneas (sin cambiarlas). */
export async function validarCuponDeLineas(
  tx: Tx,
  lineas: readonly LineaBaseCupon[],
  datos: DatosCuponDeLineas,
): Promise<CuponValidado> {
  const paraCupon = await lineasParaCupon(
    tx,
    lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      afectacionIgv: l.afectacionIgv,
      almacenId: datos.almacenId,
      descuentoManual: l.motivo && l.motivo !== "cupon" ? { motivo: l.motivo } : null,
    })),
  );
  return validarCuponEnTransaccion(tx, {
    codigo: datos.codigo,
    canal: datos.canal,
    ahora: datos.ahora,
    documento: datos.documento,
    lineas: paraCupon,
    envio: datos.envio,
    ...(datos.excluirPedidoMensajeId
      ? { excluirPedidoMensajeId: datos.excluirPedidoMensajeId }
      : {}),
  });
}

/**
 * Vuelve a validar el cupón de un pedido ya guardado (al enviarlo a pago o al reabrirlo, CU-68) y
 * comprueba que da los mismos montos que se guardaron: si el costo o el cupón cambiaron, el pedido
 * no sigue con montos viejos. Devuelve el cupón validado.
 */
export async function revalidarCuponGuardado(
  tx: Tx,
  guardado: {
    cuponId: string;
    codigo: string;
    descuentoEnvio: string;
    lineas: readonly (LineaBaseCupon & { cuponId: string | null; total: string })[];
  },
  datos: DatosCuponDeLineas,
  mensajeSiCambio: string,
): Promise<CuponValidado> {
  const validado = await validarCuponDeLineas(tx, guardado.lineas, datos);
  const { resultado } = validado;
  const igual = (a: string, b: string) => comparar(monto(a), monto(b)) === 0;
  const coincide =
    resultado.aplicado &&
    validado.cupon.id === guardado.cuponId &&
    igual(resultado.envio?.descuento ?? "0", guardado.descuentoEnvio) &&
    guardado.lineas.every((l, i) => {
      const r = resultado.lineas[i];
      const conDescuento =
        r?.participa === true && comparar(monto(r.montos.descuento), monto("0")) > 0;
      return conDescuento
        ? l.cuponId === guardado.cuponId && igual(r.montos.total, l.total)
        : l.cuponId === null;
    });
  if (!coincide) throw new ErrorDeNegocio("CUPON_CAMBIO", mensajeSiCambio);
  return validado;
}

/**
 * Valida el cupón (con candado sobre su fila) y aplica su descuento a las líneas. Una línea que
 * participa pero cuyo descuento redondeado queda en S/ 0.00 no lleva el motivo `cupon` (la base
 * exige descuento > 0 con motivo). Lanza el `ErrorDeNegocio` del cupón tal cual.
 */
export async function aplicarCuponALineas(
  tx: Tx,
  lineas: readonly LineaPreparada[],
  datos: DatosCuponDeLineas,
): Promise<CuponEnLineas> {
  const validado = await validarCuponDeLineas(tx, lineas, datos);
  const { resultado } = validado;
  if (!resultado.aplicado) {
    return {
      cupon: null,
      lineas: sinCupon(lineas),
      envio: null,
      descuentoTotal: "0.00",
      aviso: resultado.aviso,
    };
  }
  const conCupon: LineaConCupon[] = lineas.map((l, i) => {
    const r = exigir(resultado.lineas[i], "Falta el resultado del cupón de una línea.");
    if (!r.participa || comparar(monto(r.montos.descuento), monto("0")) <= 0) {
      return { ...l, cuponId: null, avisoCupon: r.participa ? null : r.aviso };
    }
    return {
      ...l,
      ...r.montos,
      motivo: "cupon",
      motivoTexto: null,
      cuponId: validado.cupon.id,
      avisoCupon: null,
    };
  });
  return {
    cupon: {
      id: validado.cupon.id,
      codigo: validado.cupon.codigo,
      aprobadoBajoCosto: validado.cupon.aprobadoBajoCosto,
      aprobadoBajoCostoPor: validado.aprobadoBajoCostoPor,
    },
    lineas: conCupon,
    envio: resultado.envio,
    descuentoTotal: resultado.descuentoTotal,
    aviso: null,
  };
}
