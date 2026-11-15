// Reglas de la orden de compra y de la recepción (docs/modulos/compras.md, secciones 5 y 6).
// Funciones puras.
import { ErrorDeNegocio } from "../errores";
import { validarCantidadCompra } from "./montos";

export type EstadoOrden =
  | "borrador"
  | "por_liberar"
  | "rechazada"
  | "emitida"
  | "recibida_parcial"
  | "recibida"
  | "cerrada"
  | "anulada";

/** La recepción contra una orden nace `liberada`; la que no tiene orden, `por_liberar`. */
export type EstadoRecepcion = "por_liberar" | "liberada" | "rechazada";

export type AccionOrden =
  | "editar"
  | "enviar_a_liberacion"
  | "retirar_a_borrador"
  | "liberar"
  | "rechazar"
  | "imprimir"
  | "recibir"
  | "cerrar"
  | "anular";

const ESTADOS_POR_ACCION: Record<AccionOrden, readonly EstadoOrden[]> = {
  editar: ["borrador"],
  enviar_a_liberacion: ["borrador"],
  retirar_a_borrador: ["por_liberar"],
  liberar: ["por_liberar"],
  rechazar: ["por_liberar"],
  imprimir: ["emitida", "recibida_parcial", "recibida", "cerrada"],
  recibir: ["emitida", "recibida_parcial"],
  cerrar: ["recibida_parcial"],
  anular: ["borrador", "por_liberar", "emitida"],
};

const NOMBRE_ESTADO: Record<EstadoOrden, string> = {
  borrador: "en borrador",
  por_liberar: "por liberar",
  rechazada: "rechazada",
  emitida: "emitida",
  recibida_parcial: "recibida en parte",
  recibida: "recibida",
  cerrada: "cerrada",
  anulada: "anulada",
};

/** Verifica que la acción se pueda hacer en el estado actual de la orden. */
export function validarAccionOrden(
  estado: EstadoOrden,
  accion: AccionOrden,
  contexto: { tieneRecepciones: boolean },
): void {
  if (!ESTADOS_POR_ACCION[accion].includes(estado)) {
    throw new ErrorDeNegocio(
      "ESTADO_NO_PERMITE",
      `La orden está ${NOMBRE_ESTADO[estado]}: no se puede hacer esto.`,
    );
  }
  if (accion === "anular" && contexto.tieneRecepciones) {
    throw new ErrorDeNegocio(
      "ORDEN_CON_RECEPCIONES",
      "La orden ya tiene mercadería recibida: no se anula. Si el resto no llegará, ciérrala.",
    );
  }
}

export interface LineaCantidadCompra {
  skuId: string;
  cantidad: number;
}

/** Una orden tiene al menos una línea y cada SKU una sola vez (cada línea lleva su precio). */
export function validarLineasOrden(lineas: readonly LineaCantidadCompra[]): void {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  const vistos = new Set<string>();
  for (const { skuId, cantidad } of lineas) {
    validarCantidadCompra(cantidad);
    if (vistos.has(skuId)) {
      throw new ErrorDeNegocio(
        "SKU_REPETIDO",
        "Un producto está en dos líneas. Júntalas en una sola.",
      );
    }
    vistos.add(skuId);
  }
}

export interface AvanceLinea {
  cantidad: number;
  recibido: number;
}

/** Estado de una orden ya emitida según lo recibido en cada línea. */
export function estadoOrdenSegunRecibido(
  lineas: readonly AvanceLinea[],
): "emitida" | "recibida_parcial" | "recibida" {
  for (const { cantidad, recibido } of lineas) {
    if (recibido > cantidad || recibido < 0) {
      // Error de programación: la recepción nunca deja entrar más de lo pedido.
      throw new Error(`Línea con recibido ${recibido} fuera de lo pedido (${cantidad}).`);
    }
  }
  if (lineas.every((l) => l.recibido === 0)) return "emitida";
  return lineas.every((l) => l.recibido === l.cantidad) ? "recibida" : "recibida_parcial";
}

export interface LineaOrdenAvance extends AvanceLinea {
  skuId: string;
}

export interface ResultadoRecepcionCompra {
  /** Lo que entra al stock por esta recepción. */
  entra: LineaCantidadCompra[];
  /** Lo que llegó de más de un SKU de la orden: no entra; se avisa. */
  excedentes: LineaCantidadCompra[];
  /** SKUs que no estaban en la orden: no entran; se avisa. */
  fueraDeOrden: LineaCantidadCompra[];
  estadoOrden: "recibida_parcial" | "recibida";
}

/**
 * Compara lo contado a ciegas con lo pendiente de la orden. Entra lo contado hasta lo
 * pendiente de cada línea; lo demás se separa para avisar.
 */
export function compararRecepcion(
  orden: readonly LineaOrdenAvance[],
  contado: readonly LineaCantidadCompra[],
): ResultadoRecepcionCompra {
  if (contado.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Registra al menos un producto recibido.");
  }
  const totales = new Map<string, number>();
  for (const { skuId, cantidad } of contado) {
    validarCantidadCompra(cantidad);
    totales.set(skuId, (totales.get(skuId) ?? 0) + cantidad);
  }

  const porSku = new Map(orden.map((l) => [l.skuId, l]));
  const entra: LineaCantidadCompra[] = [];
  const excedentes: LineaCantidadCompra[] = [];
  const fueraDeOrden: LineaCantidadCompra[] = [];
  for (const [skuId, cantidad] of totales) {
    const lineaOrden = porSku.get(skuId);
    if (!lineaOrden) {
      fueraDeOrden.push({ skuId, cantidad });
      continue;
    }
    const pendiente = lineaOrden.cantidad - lineaOrden.recibido;
    const recibe = Math.min(cantidad, pendiente);
    if (recibe > 0) entra.push({ skuId, cantidad: recibe });
    if (cantidad > recibe) excedentes.push({ skuId, cantidad: cantidad - recibe });
  }
  if (entra.length === 0) {
    throw new ErrorDeNegocio(
      "NADA_QUE_RECIBIR",
      "Nada de lo registrado está pendiente en esta orden.",
    );
  }

  const recibidoAhora = new Map(entra.map((l) => [l.skuId, l.cantidad]));
  const estado = estadoOrdenSegunRecibido(
    orden.map((l) => ({
      cantidad: l.cantidad,
      recibido: l.recibido + (recibidoAhora.get(l.skuId) ?? 0),
    })),
  );
  return {
    entra,
    excedentes,
    fueraDeOrden,
    estadoOrden: estado === "recibida" ? "recibida" : "recibida_parcial",
  };
}

/** La orden ya pasó por liberación; la compra sin orden se libera antes de entrar al stock. */
export function estadoInicialRecepcion(datos: { conOrden: boolean }): EstadoRecepcion {
  return datos.conOrden ? "liberada" : "por_liberar";
}

/**
 * La nota que queda en la observación de una recepción cuando algo de lo contado no entró
 * (sección 6: lo resuelve compras u operaciones). `null` si entró todo.
 */
export function notaLoQueNoEntro(
  excedentes: readonly LineaCantidadCompra[],
  fueraDeOrden: readonly LineaCantidadCompra[],
  codigoDe: (skuId: string) => string,
): string | null {
  const partes = [
    ...excedentes.map((l) => `${codigoDe(l.skuId)} × ${String(l.cantidad)} de más`),
    ...fueraDeOrden.map((l) => `${codigoDe(l.skuId)} × ${String(l.cantidad)} no está en la orden`),
  ];
  return partes.length === 0
    ? null
    : `No entró (lo resuelve compras u operaciones): ${partes.join("; ")}.`;
}
