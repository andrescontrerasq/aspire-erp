// Reglas puras del pedido web (docs/modulos/pedido-web.md, aprobada el 2026-12-12).
// Sin base de datos ni HTTP: el servicio lee precios, costos, cupón y tarifario, y llama aquí.
import { createHash } from "node:crypto";
import { aplicarCupon, type CuponParaCalculo, type LineaParaCupon } from "../cupones";
import { aTexto, comparar, monto, sumar } from "../dinero";
import { cotizarEnvio, type MotivoCostoEnvio, type ZonaEnvio } from "../envios";
import { ErrorDeNegocio } from "../errores";
import { esRucValido } from "../maestros/validaciones";
import { calcularLineaVenta, desglosarTotal, totalesVenta } from "../ventas/montos";

/** Máximo de unidades de un SKU en un pedido web (PW7): el volumen va por chat o en tienda. */
export const MAX_UNIDADES_POR_SKU_WEB = 10;

/** La reserva web dura 30 minutos (tienda.md 5.3, punto 8). */
export const DURACION_RESERVA_WEB_MS = 30 * 60_000;

export function venceEnPedidoWeb(creadoEn: Date): Date {
  return new Date(creadoEn.getTime() + DURACION_RESERVA_WEB_MS);
}

export const ESTADOS_PEDIDO_WEB = [
  "esperando_pago",
  "pagado",
  "despachado",
  "vencido",
  "cancelado",
] as const;
export type EstadoPedidoWeb = (typeof ESTADOS_PEDIDO_WEB)[number];

export const MOTIVOS_CANCELACION_WEB = [
  "abandono",
  "pago_rechazado",
  // Desde el pago (pago-web.md, sección 7): ya hubo un cobro.
  "pago_tardio_sin_stock",
  "recojo_vencido",
  "cancelado_erp",
] as const;
export type MotivoCancelacionWeb = (typeof MOTIVOS_CANCELACION_WEB)[number];
/** Los que manda la tienda al cancelar un pedido sin pagar (pedido-web.md, regla 12). */
export type MotivoCancelacionTienda = Extract<MotivoCancelacionWeb, "abandono" | "pago_rechazado">;

/** Una línea del pedido web con lo que el cupón necesita saber. */
export interface LineaPedidoWeb extends LineaParaCupon {
  skuId: string;
}

export type EntregaPedidoWeb = { entrega: "despacho"; ubigeo: string } | { entrega: "recojo" };

export interface LineaPedidoWebCalculada {
  skuId: string;
  cantidad: number;
  /** Precio de lista desde 1 unidad, con IGV. */
  precioUnitario: string;
  bruto: string;
  descuento: string;
  total: string;
  baseImponible: string;
  igv: string;
  /** Sin IGV, 6 decimales. */
  valorUnitario: string;
  /** Si el cupón le dio descuento. Si no, «no participa» sin decir por qué (PW8). */
  participaCupon: boolean;
}

export interface EnvioPedidoWeb {
  bruto: string;
  descuento: string;
  /** Lo que paga la clienta. */
  total: string;
  baseImponible: string;
  igv: string;
  motivo: MotivoCostoEnvio;
}

export interface PedidoWebCalculado {
  lineas: LineaPedidoWebCalculada[];
  /** Total de productos con IGV, ya con el cupón. */
  totalProductos: string;
  envio: EnvioPedidoWeb;
  /** Descuento del cupón: el de los productos más el del envío si fue gratis por cupón. */
  descuento: string;
  total: string;
  /** Si el cupón se usó (gasta uso). Falso si no hay cupón o el envío ya era gratis (P7). */
  cuponAplicado: boolean;
  /** Lo que cuesta este uso, para `cupon_uso` (0.00 si no se aplicó). */
  descuentoCupon: string;
}

const CERO = "0.00";

function sinDescuento(l: LineaPedidoWeb): LineaPedidoWebCalculada {
  const m = calcularLineaVenta({
    cantidad: l.cantidad,
    precioUnitario: l.precioUnitario,
    afectacionIgv: l.afectacionIgv,
    descuento: null,
  });
  return {
    skuId: l.skuId,
    cantidad: l.cantidad,
    precioUnitario: l.precioUnitario,
    ...m,
    participaCupon: false,
  };
}

/**
 * Montos del pedido web (regla 2): precio de lista, cupón del canal `web` (céntimo exacto),
 * envío sobre el total de productos ya con el cupón, e IGV por línea. Rechaza con
 * `ErrorDeNegocio` lo que rechazan el cupón (`CUPON_*`) y el envío (`ENVIO_SIN_COBERTURA`).
 */
export function calcularPedidoWeb(datos: {
  lineas: readonly LineaPedidoWeb[];
  cupon: CuponParaCalculo | null;
  entrega: EntregaPedidoWeb;
  zonas: readonly ZonaEnvio[];
  ahora: Date;
}): PedidoWebCalculado {
  const { lineas, cupon, entrega, zonas, ahora } = datos;
  if (lineas.length === 0) throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");

  let calculadas = lineas.map(sinDescuento);
  let cuponEnProductos = false;
  if (cupon !== null && cupon.tipo !== "envio_gratis") {
    const r = aplicarCupon({ cupon, canal: "web", lineas, envio: null });
    if (r.aplicado) {
      calculadas = r.lineas.map((res, i) => {
        const base = calculadas[i];
        if (!base) throw new Error("Línea fuera de rango.");
        return res.participa ? { ...base, ...res.montos, participaCupon: true } : base;
      });
      cuponEnProductos = calculadas.some((l) => l.participaCupon);
    }
  }
  const productos = totalesVenta(calculadas);

  const cotizar = (cuponEnvioGratis: boolean) =>
    cotizarEnvio(
      entrega.entrega === "despacho"
        ? {
            entrega: "despacho",
            ubigeo: entrega.ubigeo,
            totalProductos: productos.total,
            cuponEnvioGratis,
            ahora,
          }
        : { entrega: "recojo", totalProductos: productos.total, cuponEnvioGratis, ahora },
      zonas,
    );
  let cotizacion = cotizar(false);
  let cuponEnEnvio = false;
  if (cupon !== null && cupon.tipo === "envio_gratis") {
    // Valida alcance, compra mínima y que haya envío; P7: si ya es gratis no se aplica.
    const r = aplicarCupon({
      cupon,
      canal: "web",
      lineas,
      envio: { entrega: entrega.entrega, costo: cotizacion.costo },
    });
    if (r.aplicado) {
      cotizacion = cotizar(true);
      cuponEnEnvio = cotizacion.cuponAplicado;
    }
  }

  const { base, igv } = desglosarTotal(monto(cotizacion.costo), "10");
  const envio: EnvioPedidoWeb = {
    bruto: cotizacion.bruto,
    descuento: cotizacion.descuento,
    total: cotizacion.costo,
    baseImponible: aTexto(base),
    igv: aTexto(igv),
    motivo: cotizacion.motivo,
  };
  const descuentoEnvioCupon = cuponEnEnvio ? envio.descuento : CERO;
  const descuento = aTexto(sumar(monto(productos.descuento), monto(descuentoEnvioCupon)));
  const cuponAplicado = cuponEnProductos || cuponEnEnvio;
  return {
    lineas: calculadas,
    totalProductos: productos.total,
    envio,
    descuento,
    total: aTexto(sumar(monto(productos.total), monto(envio.total))),
    cuponAplicado,
    descuentoCupon: cuponAplicado ? descuento : CERO,
  };
}

export interface MontosEsperados {
  lineas: readonly { skuId: string; precioUnitario: string }[];
  envio: string;
  total: string;
}

/** Regla 3 (PW5): precios, envío y total iguales al céntimo; cualquier diferencia no coincide. */
export function compararConEsperado(
  calculado: PedidoWebCalculado,
  esperado: MontosEsperados,
): boolean {
  const igual = (a: string, b: string) => comparar(monto(a), monto(b)) === 0;
  if (!igual(calculado.envio.total, esperado.envio) || !igual(calculado.total, esperado.total)) {
    return false;
  }
  const precios = new Map(calculado.lineas.map((l) => [l.skuId, l.precioUnitario]));
  return esperado.lineas.every((e) => {
    const p = precios.get(e.skuId);
    return p !== undefined && igual(p, e.precioUnitario);
  });
}

/** Cantidades enteras de 1 a 10 por SKU (sumando líneas repetidas del mismo SKU). */
export function validarLineasPedidoWeb(
  lineas: readonly { skuId: string; cantidad: number }[],
): void {
  if (lineas.length === 0) throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  const porSku = new Map<string, number>();
  for (const l of lineas) {
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1) {
      throw new ErrorDeNegocio(
        "CANTIDAD_INVALIDA",
        "La cantidad debe ser un entero mayor que cero.",
      );
    }
    porSku.set(l.skuId, (porSku.get(l.skuId) ?? 0) + l.cantidad);
  }
  if ([...porSku.values()].some((c) => c > MAX_UNIDADES_POR_SKU_WEB)) {
    throw new ErrorDeNegocio(
      "CANTIDAD_MAXIMA_WEB",
      `Máximo ${MAX_UNIDADES_POR_SKU_WEB} unidades por producto`,
    );
  }
}

/** La factura exige RUC válido (dígito verificador); un RUC con boleta también se revisa. */
export function validarDocumentoPedidoWeb(
  documento: { tipo: "dni" | "ce" | "ruc"; numero: string },
  comprobante: "boleta" | "factura",
): void {
  if (comprobante === "factura" && documento.tipo !== "ruc") {
    throw new ErrorDeNegocio("FACTURA_SIN_RUC", "La factura exige el RUC del cliente");
  }
  if (documento.tipo === "ruc" && !esRucValido(documento.numero)) {
    throw new ErrorDeNegocio("RUC_INVALIDO", "El RUC no es válido");
  }
}

// ── Idempotencia (regla 8) ──────────────────────────────────────────────────

function canonico(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(canonico);
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(
      Object.keys(valor)
        .sort()
        .map((k) => [k, canonico((valor as Record<string, unknown>)[k])]),
    );
  }
  return valor;
}

/** SHA-256 del cuerpo con las claves ordenadas: el orden en que llegan no cambia el hash. */
export function hashDeCuerpo(cuerpo: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonico(cuerpo)), "utf8")
    .digest("hex");
}

export interface RespuestaGuardada {
  hashCuerpo: string;
  estadoHttp: number;
  respuesta: unknown;
}

export type DecisionIdempotencia =
  | { tipo: "nueva" }
  | { tipo: "repetir"; estadoHttp: number; respuesta: unknown }
  | { tipo: "reutilizada" };

export function decidirIdempotencia(
  guardada: RespuestaGuardada | null,
  hashCuerpo: string,
): DecisionIdempotencia {
  if (guardada === null) return { tipo: "nueva" };
  if (guardada.hashCuerpo !== hashCuerpo) return { tipo: "reutilizada" };
  return { tipo: "repetir", estadoHttp: guardada.estadoHttp, respuesta: guardada.respuesta };
}

/** Errores de negocio cuya respuesta se repite con la misma clave (PW-34). */
const ERRORES_DE_NEGOCIO = new Set([
  "precio_cambio",
  "sin_stock",
  "sin_almacen_unico",
  "pedido_ya_existe",
  "cupon_invalido",
  "envio_sin_cobertura",
  "sku_no_disponible",
]);

export function debeGuardarRespuesta(estadoHttp: number, error: string | null): boolean {
  if (estadoHttp === 201) return true;
  if (estadoHttp !== 409 && estadoHttp !== 422) return false;
  return error !== null && ERRORES_DE_NEGOCIO.has(error);
}

/** Las claves duran 30 días (PW4). */
export const DURACION_CLAVE_IDEMPOTENCIA_MS = 30 * 24 * 3_600_000;

// ── Cancelar (regla 12) ─────────────────────────────────────────────────────

export type DecisionCancelacion =
  { tipo: "cancelar" } | { tipo: "responder"; estado: "cancelado" | "vencido" };

export function decidirCancelacion(
  pedido: { estado: EstadoPedidoWeb; venceEn: Date },
  ahora: Date,
): DecisionCancelacion {
  switch (pedido.estado) {
    case "cancelado":
      return { tipo: "responder", estado: "cancelado" };
    case "vencido":
      return { tipo: "responder", estado: "vencido" };
    case "pagado":
    case "despachado":
      throw new ErrorDeNegocio(
        "PEDIDO_PAGADO",
        "Este pedido ya se pagó: se anula con nota de crédito",
      );
    case "esperando_pago":
      // El stock ya está libre desde `vence_en`, aunque la tarea del worker no haya corrido.
      return ahora.getTime() >= pedido.venceEn.getTime()
        ? { tipo: "responder", estado: "vencido" }
        : { tipo: "cancelar" };
  }
}
