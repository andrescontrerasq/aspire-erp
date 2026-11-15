// Descuento manual con tope por rol y quién lo aprueba (docs/modulos/pos.md, secciones 5 y 7).
// Funciones puras.
import { autorizar, ErrorNoAutorizado, type Actor } from "../acceso";
import { aTexto, comparar, dividir, monto, multiplicar } from "../dinero";
import { ErrorDeNegocio } from "../errores";

const CIEN = monto("100");

/** Lista corta de motivos del descuento manual. `liquidacion` limita el cambio (sección 9). */
export const MOTIVOS_DESCUENTO = [
  "cliente_frecuente",
  "producto_con_falla",
  "ajuste_precio",
  "liquidacion",
  "otro",
] as const;
export type MotivoDescuento = (typeof MOTIVOS_DESCUENTO)[number];

/** Topes de `politica_descuento`, en porcentaje del bruto de la línea. El admin no tiene tope. */
export interface PoliticaDescuento {
  topeVendedora: string;
  topeEncargada: string;
}

export type AprobacionDescuento = "ninguna" | "encargada" | "admin";

function porcentajeExacto(bruto: string, descuento: string) {
  return dividir(multiplicar(monto(descuento), CIEN), monto(bruto));
}

/** Porcentaje real del descuento sobre el bruto, con 2 decimales (2.90 de 59.90 → "4.84"). */
export function porcentajeDescuento(bruto: string, descuento: string): string {
  return aTexto(porcentajeExacto(bruto, descuento));
}

/**
 * Qué aprobación necesita el descuento real de una línea.
 * - Quien vende, sea cual sea su rol, tiene el tope de vendedora.
 * - Por encima y hasta el tope de encargada: otra encargada de la tienda; si quien vende es
 *   la única encargada de la tienda, el admin.
 * - Por encima del tope de encargada: el admin.
 * Se compara el porcentaje exacto, sin redondear (5.001 % ya pasa el 5 %).
 */
export function aprobacionDescuento(datos: {
  bruto: string;
  /** Descuento real (después de subir el total a S/ 0.10). */
  descuento: string;
  politica: PoliticaDescuento;
  /** Si hay en la tienda una encargada activa con PIN distinta de quien vende. */
  hayOtraEncargada: boolean;
}): AprobacionDescuento {
  const porcentaje = porcentajeExacto(datos.bruto, datos.descuento);
  if (comparar(porcentaje, monto(datos.politica.topeVendedora)) <= 0) return "ninguna";
  if (comparar(porcentaje, monto(datos.politica.topeEncargada)) <= 0) {
    return datos.hayOtraEncargada ? "encargada" : "admin";
  }
  return "admin";
}

/** Nadie aprueba lo que pidió (punto 6 de la revisión). */
export function validarQueNoSeaQuienPide(aprobadorId: string, solicitanteId: string): void {
  if (aprobadorId === solicitanteId) {
    throw new ErrorDeNegocio(
      "AUTOAPROBACION",
      "Quien pide la aprobación no puede aprobarla: la aprueba otra persona.",
    );
  }
}

/**
 * Verifica que `aprobador` pueda aprobar lo pedido en la tienda de la venta.
 * `encargada`: `ventas.aprobar` en esa tienda (encargada del local o admin).
 * `admin`: solo el admin. Nadie se aprueba a sí mismo. Lanza `ErrorDeNegocio` si no puede.
 */
export function validarAprobadorDescuento(datos: {
  requerida: Exclude<AprobacionDescuento, "ninguna">;
  aprobador: Actor;
  solicitanteId: string;
  localId: string;
  ahora: Date;
}): void {
  validarQueNoSeaQuienPide(datos.aprobador.id, datos.solicitanteId);
  autorizar(datos.aprobador, "ventas.aprobar", { localId: datos.localId, ahora: datos.ahora });
  if (datos.requerida === "admin" && datos.aprobador.rol !== "admin") {
    throw new ErrorNoAutorizado("ventas.aprobar", "rol");
  }
}
