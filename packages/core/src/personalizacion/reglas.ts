// Pedidos de personalización con adelanto (docs/modulos/personalizacion.md, aprobada el
// 2026-12-17). Funciones puras: montos del adelanto y del comprobante final, costo del
// sublimado, estados y líneas. Entran y salen textos con 2 decimales.
import { diaEnLima } from "../acceso/vigencia";
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  piso,
  redondearHaciaArriba,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { desglosarTotal, esMultiploDeDecimos, validarCantidadVenta } from "../ventas/montos";
import { validarPagos, type PagoIngresado, type PagoRegistrado } from "../ventas/pagos";

const CERO = monto("0");
const CIEN = monto("100");
const UNO = monto("1");
const UNO_MAS_IGV = monto("1.18");

/** PZ-P2: el adelanto mínimo es el 50 % del total. */
export const PORCENTAJE_ADELANTO_MINIMO = "50";
/** PZ-P7: aviso de «por recoger» desde los 30 días en `listo`; abandono desde los 60. */
export const DIAS_AVISO_POR_RECOGER = 30;
export const DIAS_PARA_ABANDONO = 60;
/** PZ-P12: fecha prometida por defecto. */
export const DIAS_FECHA_PROMETIDA = 7;
export const MAX_DETALLE = 2000;

const MS_DIA = 24 * 60 * 60 * 1000;

export const ESTADOS_PERSONALIZACION = [
  "registrado",
  "en_taller",
  "listo",
  "entregado",
  "cancelado",
  "abandonado",
] as const;
export type EstadoPersonalizacion = (typeof ESTADOS_PERSONALIZACION)[number];

export const ACCIONES_PERSONALIZACION = [
  "enviar",
  "recibir",
  "rehacer",
  "entregar",
  "cancelar",
  "abandonar",
] as const;
export type AccionPersonalizacion = (typeof ACCIONES_PERSONALIZACION)[number];

const TERMINALES: readonly EstadoPersonalizacion[] = ["entregado", "cancelado", "abandonado"];

// ---------------------------------------------------------------------------------------------
// Adelanto (sección 6.2)

/** 50 % del total, hacia arriba a S/ 0.10 (79.90 → 40.00). */
export function adelantoMinimo(total: string): string {
  const mitad = dividir(multiplicar(monto(total), monto(PORCENTAJE_ADELANTO_MINIMO)), CIEN);
  return aTexto(redondearHaciaArriba(mitad, 1));
}

/** Errores: `ADELANTO_INVALIDO`, `ADELANTO_MENOR_AL_MINIMO`, `ADELANTO_MAYOR_AL_TOTAL`. */
export function validarAdelanto(datos: { total: string; adelanto: string }): void {
  const adelanto = monto(datos.adelanto);
  if (comparar(adelanto, CERO) <= 0 || !esMultiploDeDecimos(adelanto)) {
    throw new ErrorDeNegocio(
      "ADELANTO_INVALIDO",
      "El adelanto debe ser mayor que cero y múltiplo de S/ 0.10.",
    );
  }
  const minimo = adelantoMinimo(datos.total);
  if (comparar(adelanto, monto(minimo)) < 0) {
    throw new ErrorDeNegocio(
      "ADELANTO_MENOR_AL_MINIMO",
      `El adelanto mínimo es S/ ${minimo} (la mitad del total).`,
    );
  }
  if (comparar(adelanto, monto(datos.total)) > 0) {
    throw new ErrorDeNegocio(
      "ADELANTO_MAYOR_AL_TOTAL",
      `El adelanto no puede pasar el total del pedido (S/ ${datos.total}).`,
    );
  }
}

/** PZ-P9: el adelanto no se paga con saldo de nota de crédito (ni por la pasarela web). */
export function validarMediosAdelanto(pagos: readonly PagoIngresado[]): void {
  for (const p of pagos) {
    if (p.medio === "nota_credito" || p.medio === "pasarela") {
      throw new ErrorDeNegocio(
        "MEDIO_NO_PERMITIDO_EN_ADELANTO",
        "El adelanto no se paga con saldo de nota de crédito: usa efectivo, Yape, Plin, tarjeta o transferencia.",
      );
    }
  }
}

export interface MontosComprobante {
  total: string;
  baseImponible: string;
  igv: string;
}

/** PZ-P1: el comprobante de anticipo es una línea gravada por el monto del adelanto. */
export function montosAnticipo(adelanto: string): MontosComprobante {
  const { base, igv } = desglosarTotal(monto(adelanto), "10");
  return { total: aTexto(monto(adelanto)), baseImponible: aTexto(base), igv: aTexto(igv) };
}

export function saldoPedido(total: string, adelanto: string): string {
  return aTexto(restar(monto(total), monto(adelanto)));
}

// ---------------------------------------------------------------------------------------------
// Comprobante final (sección 6.3)

/**
 * Montos del comprobante final: las líneas completas menos el anticipo, campo por campo
 * (base menos base, IGV menos IGV). El total es el saldo que se cobra.
 */
export function montosComprobanteFinal(
  lineas: readonly { total: string; baseImponible: string; igv: string }[],
  anticipo: MontosComprobante,
): MontosComprobante & { totalLineas: string } {
  const suma = (campo: "total" | "baseImponible" | "igv") =>
    sumar(...lineas.map((l) => monto(l[campo])));
  const totalLineas = suma("total");
  if (comparar(monto(anticipo.total), totalLineas) > 0) {
    throw new ErrorDeNegocio(
      "ADELANTO_MAYOR_AL_TOTAL",
      `El anticipo (S/ ${anticipo.total}) pasa el total del pedido (S/ ${aTexto(totalLineas)}).`,
    );
  }
  const total = restar(totalLineas, monto(anticipo.total));
  let base = restar(suma("baseImponible"), monto(anticipo.baseImponible));
  let igv = restar(suma("igv"), monto(anticipo.igv));
  // Con el 100 % adelantado, un céntimo de redondeo podría quedar entre base e IGV: se anula.
  if (esCero(total)) {
    base = CERO;
    igv = CERO;
  }
  return {
    totalLineas: aTexto(totalLineas),
    total: aTexto(total),
    baseImponible: aTexto(base),
    igv: aTexto(igv),
  };
}

/** Pagos del saldo. Con saldo 0.00 (adelanto del 100 %, PZ-P11) no lleva pagos. */
export function validarPagosSaldo(
  saldo: string,
  pagos: readonly PagoIngresado[],
): { pagos: PagoRegistrado[]; vuelto: string } {
  if (esCero(monto(saldo))) {
    if (pagos.length > 0) {
      throw new ErrorDeNegocio("PAGO_EXCEDE", "El pedido ya está pagado: no lleva más pagos.");
    }
    return { pagos: [], vuelto: "0.00" };
  }
  return validarPagos(saldo, pagos);
}

/** El comprobante final es del mismo tipo que el anticipo (boleta con boleta). */
export function validarTipoComprobanteFinal(
  tipoAnticipo: "01" | "03",
  tipoPedido: "01" | "03",
): void {
  if (tipoAnticipo !== tipoPedido) {
    throw new ErrorDeNegocio(
      "TIPO_COMPROBANTE_DISTINTO_AL_ANTICIPO",
      tipoAnticipo === "03"
        ? "El adelanto se cobró con boleta: el saldo también va con boleta."
        : "El adelanto se cobró con factura: el saldo también va con factura.",
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Costo del sublimado y margen (sección 6.4)

/** PZ-P6: con factura, sin IGV (÷ 1.18); sin factura, el monto completo. */
export function costoSublimadoSinIgv(datos: { monto: string; conFactura: boolean }): string {
  const valor = monto(datos.monto);
  if (comparar(valor, CERO) < 0) {
    throw new ErrorDeNegocio("COSTO_INVALIDO", "El costo del sublimado no puede ser negativo.");
  }
  return aTexto(datos.conFactura ? dividir(valor, UNO_MAS_IGV) : valor);
}

/**
 * Reparte el costo entre las líneas de servicio en proporción a su total, en céntimos: se
 * trunca cada parte y los céntimos que faltan van a los mayores restos (con empate, a la
 * primera). Las partes suman el costo exacto.
 */
export function repartirCostoServicios(
  servicios: readonly { total: string }[],
  costo: string,
): string[] {
  if (servicios.length === 0) {
    throw new ErrorDeNegocio("SIN_SERVICIO", "El pedido no tiene servicios de personalización.");
  }
  const totales = servicios.map((s) => monto(s.total));
  const suma = sumar(...totales);
  const centimos = multiplicar(monto(costo), CIEN);
  const partes = totales.map((t, indice) => {
    const exacta = esCero(suma)
      ? dividir(centimos, monto(String(totales.length)))
      : dividir(multiplicar(centimos, t), suma);
    const entera = piso(exacta);
    return { indice, entera, resto: restar(exacta, entera) };
  });
  let faltan: Monto = restar(centimos, sumar(...partes.map((p) => p.entera)));
  const orden = [...partes].sort((a, b) => comparar(b.resto, a.resto) || a.indice - b.indice);
  const extra = new Set<number>();
  for (const p of orden) {
    if (comparar(faltan, CERO) <= 0) break;
    extra.add(p.indice);
    faltan = restar(faltan, UNO);
  }
  return partes.map((p) =>
    aTexto(dividir(sumar(p.entera, extra.has(p.indice) ? UNO : CERO), CIEN)),
  );
}

/** Margen del pedido sin IGV: venta − costo de las prendas − costo del sublimado. */
export function margenPedido(datos: {
  ventaSinIgv: string;
  costoPrendas: string;
  costoSublimado: string;
}): string {
  return aTexto(
    restar(monto(datos.ventaSinIgv), sumar(monto(datos.costoPrendas), monto(datos.costoSublimado))),
  );
}

/** El costo se escribe al recibir del taller y se corrige hasta antes de entregar. */
export function validarCorregirCosto(estado: EstadoPersonalizacion): void {
  if (TERMINALES.includes(estado)) {
    throw new ErrorDeNegocio("PEDIDO_CERRADO", "El pedido ya está cerrado: su costo no cambia.");
  }
  if (estado === "registrado") {
    throw new ErrorDeNegocio(
      "PEDIDO_NO_EN_TALLER",
      "El costo del sublimado se registra cuando el pedido vuelve del taller.",
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Líneas (sección 2)

export type LineaPersonalizacionIngresada =
  | { tipo: "prenda_stock"; skuId: string; cantidad: number; detalle: string | null }
  | { tipo: "prenda_cliente"; descripcion: string; cantidad: number; detalle: string | null }
  | { tipo: "servicio"; tarifaId: string; cantidad: number; detalle: string | null };

/**
 * Errores: `SIN_LINEAS`, `CANTIDAD_INVALIDA`, `FALTA_DESCRIPCION_PRENDA`, `DETALLE_MUY_LARGO`,
 * `SIN_SERVICIO` (sin al menos un servicio no es un pedido de personalización).
 */
export function validarLineasPersonalizacion(
  lineas: readonly LineaPersonalizacionIngresada[],
): void {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos una línea.");
  }
  for (const l of lineas) {
    validarCantidadVenta(l.cantidad);
    if (l.tipo === "prenda_cliente" && l.descripcion.trim() === "") {
      throw new ErrorDeNegocio(
        "FALTA_DESCRIPCION_PRENDA",
        "Describe la prenda que trae la clienta.",
      );
    }
    if (l.detalle !== null && l.detalle.length > MAX_DETALLE) {
      throw new ErrorDeNegocio(
        "DETALLE_MUY_LARGO",
        `El detalle no puede pasar de ${String(MAX_DETALLE)} caracteres.`,
      );
    }
  }
  if (!lineas.some((l) => l.tipo === "servicio")) {
    throw new ErrorDeNegocio(
      "SIN_SERVICIO",
      "Agrega al menos un servicio de personalización (por ejemplo, nombre y número).",
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Estados (sección 4)

const DESTINO: Record<
  AccionPersonalizacion,
  { desde: EstadoPersonalizacion; a: EstadoPersonalizacion }
> = {
  enviar: { desde: "registrado", a: "en_taller" },
  recibir: { desde: "en_taller", a: "listo" },
  rehacer: { desde: "listo", a: "en_taller" },
  entregar: { desde: "listo", a: "entregado" },
  cancelar: { desde: "registrado", a: "cancelado" },
  abandonar: { desde: "listo", a: "abandonado" },
};

/**
 * Valida el paso y devuelve el estado nuevo. Errores: `PEDIDO_CERRADO`, `PEDIDO_NO_LISTO`,
 * `NO_SE_CANCELA_EN_TALLER`, `FALTA_COSTO_SUBLIMADO`, `AUN_NO_SE_ABANDONA`, `TRANSICION_INVALIDA`.
 */
export function validarTransicion(
  estado: EstadoPersonalizacion,
  accion: AccionPersonalizacion,
  contexto: { costoRegistrado?: boolean; listoEn?: Date; ahora?: Date } = {},
): EstadoPersonalizacion {
  if (TERMINALES.includes(estado)) {
    throw new ErrorDeNegocio("PEDIDO_CERRADO", "El pedido ya está cerrado.");
  }
  const paso = DESTINO[accion];
  if (estado !== paso.desde) {
    if (accion === "entregar") {
      throw new ErrorDeNegocio("PEDIDO_NO_LISTO", "El pedido aún no vuelve del taller.");
    }
    if (accion === "cancelar") {
      throw new ErrorDeNegocio(
        "NO_SE_CANCELA_EN_TALLER",
        "El pedido ya se mandó al taller: no se cancela ni se devuelve el adelanto.",
      );
    }
    throw new ErrorDeNegocio(
      "TRANSICION_INVALIDA",
      `No se puede ${accion} un pedido en estado ${estado}.`,
    );
  }
  if (accion === "recibir" && !contexto.costoRegistrado) {
    throw new ErrorDeNegocio(
      "FALTA_COSTO_SUBLIMADO",
      "Registra cuánto cobró el taller antes de marcar el pedido como listo.",
    );
  }
  if (accion === "abandonar") {
    const { listoEn, ahora } = contexto;
    if (!listoEn || !ahora || diasDesde(listoEn, ahora) < DIAS_PARA_ABANDONO) {
      throw new ErrorDeNegocio(
        "AUN_NO_SE_ABANDONA",
        `Un pedido se marca abandonado desde los ${String(DIAS_PARA_ABANDONO)} días listo para recoger.`,
      );
    }
  }
  return paso.a;
}

/** Días de calendario en Lima entre dos momentos (el día de `desde` es el día 0). */
function diasDesde(desde: Date, ahora: Date): number {
  const a = Date.parse(`${diaEnLima(desde)}T00:00:00Z`);
  const b = Date.parse(`${diaEnLima(ahora)}T00:00:00Z`);
  return Math.round((b - a) / MS_DIA);
}

/** PZ-P7: «por recoger» con aviso desde los 30 días en `listo`. */
export function pideAvisoPorRecoger(listoEn: Date, ahora: Date): boolean {
  return diasDesde(listoEn, ahora) >= DIAS_AVISO_POR_RECOGER;
}

/** Atrasado: aún no vuelve del taller y la fecha prometida (día en Lima) ya pasó. */
export function estaAtrasado(
  estado: EstadoPersonalizacion,
  fechaPrometida: string,
  ahora: Date,
): boolean {
  return (estado === "registrado" || estado === "en_taller") && diaEnLima(ahora) > fechaPrometida;
}

/** PZ-P12: hoy (en Lima) + 7 días, `AAAA-MM-DD`. */
export function fechaPrometidaPorDefecto(ahora: Date): string {
  const f = new Date(`${diaEnLima(ahora)}T00:00:00Z`);
  f.setUTCDate(f.getUTCDate() + DIAS_FECHA_PROMETIDA);
  return f.toISOString().slice(0, 10);
}
