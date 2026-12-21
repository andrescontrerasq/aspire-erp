// Reglas de transferencias (docs/modulos/inventario.md, sección 8). Funciones puras.
import { ErrorDeNegocio } from "../errores";
import { StockInsuficiente, type Faltante } from "./errores";
import type { Existencia } from "./kardex";
import { sumarPorSku, validarCantidad } from "./lineas";

export type EstadoTransferencia =
  "borrador" | "enviada" | "recibida" | "recibida_con_diferencias" | "anulada";

export type AccionTransferencia = "editar" | "enviar" | "anular" | "recibir";

export interface AlmacenRef {
  id: string;
  tipo: "normal" | "transito" | "personalizacion" | "garantia";
  activo: boolean;
}

export interface LineaCantidad {
  skuId: string;
  cantidad: number;
}

export interface PedidoEnvio {
  origen: AlmacenRef;
  destino: AlmacenRef;
  lineas: readonly LineaCantidad[];
  /** Existencias del origen, por `skuId`. Un SKU ausente no tiene stock. */
  existenciasOrigen: ReadonlyMap<string, Existencia>;
}

/** Valida que la transferencia se pueda enviar. Devuelve las líneas con cada SKU una sola vez. */
export function validarEnvio(pedido: PedidoEnvio): LineaCantidad[] {
  const { origen, destino } = pedido;
  if (origen.id === destino.id) {
    throw new ErrorDeNegocio("MISMO_ALMACEN", "El origen y el destino son el mismo almacén.");
  }
  if (origen.tipo === "transito" || destino.tipo === "transito") {
    throw new ErrorDeNegocio(
      "ALMACEN_TRANSITO",
      "El almacén de tránsito no es origen ni destino: lo usa el sistema mientras la mercadería viaja.",
    );
  }
  if (origen.tipo === "personalizacion" || destino.tipo === "personalizacion") {
    throw new ErrorDeNegocio(
      "ALMACEN_PERSONALIZACION",
      "Las prendas de personalización entran y salen solo con su pedido.",
    );
  }
  // Garantías (garantias.md 6.4): lo del almacén de garantía no se transfiere a uno normal.
  if (origen.tipo === "garantia" || destino.tipo === "garantia") {
    throw new ErrorDeNegocio(
      "ALMACEN_GARANTIA",
      "Lo del almacén de garantía entra y sale solo con su caso.",
    );
  }
  if (!origen.activo || !destino.activo) {
    throw new ErrorDeNegocio("ALMACEN_INACTIVO", "El origen o el destino está desactivado.");
  }
  const lineas = consolidar(pedido.lineas);

  const faltantes: Faltante[] = [];
  for (const { skuId, cantidad } of lineas) {
    const disponible = pedido.existenciasOrigen.get(skuId)?.cantidad ?? 0;
    if (cantidad > disponible) faltantes.push({ skuId, disponible, solicitado: cantidad });
  }
  if (faltantes.length > 0) throw new StockInsuficiente(origen.id, faltantes);
  return lineas;
}

/** Valida las cantidades y junta las líneas del mismo SKU. */
function consolidar(lineas: readonly LineaCantidad[]): LineaCantidad[] {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  for (const linea of lineas) validarCantidad(linea.cantidad);
  const totales = sumarPorSku(
    lineas,
    (l) => l.skuId,
    (l) => l.cantidad,
  );
  return [...totales].map(([skuId, cantidad]) => ({ skuId, cantidad }));
}

const ACCIONES_POR_ESTADO: Record<EstadoTransferencia, readonly AccionTransferencia[]> = {
  borrador: ["editar", "enviar", "anular"],
  enviada: ["recibir"],
  recibida: [],
  recibida_con_diferencias: [],
  anulada: [],
};

const NOMBRE_ESTADO: Record<EstadoTransferencia, string> = {
  borrador: "en borrador",
  enviada: "enviada",
  recibida: "recibida",
  recibida_con_diferencias: "recibida con diferencias",
  anulada: "anulada",
};

/** Rechaza una acción que el estado de la transferencia no permite. */
export function validarAccionTransferencia(
  estado: EstadoTransferencia,
  accion: AccionTransferencia,
): void {
  if (!ACCIONES_POR_ESTADO[estado].includes(accion)) {
    throw new ErrorDeNegocio(
      "ESTADO_TRANSFERENCIA",
      `No se puede ${accion} una transferencia ${NOMBRE_ESTADO[estado]}.`,
    );
  }
}

export interface LineaRecibida {
  skuId: string;
  cantidadEnviada: number;
  /** Nunca mayor que lo enviado: el exceso va a `sobrantes`. */
  cantidadRecibida: number;
  faltante: number;
}

export interface ResultadoRecepcion {
  estado: "recibida" | "recibida_con_diferencias";
  lineas: LineaRecibida[];
  /** Lo que queda en tránsito: va a un ajuste `diferencia_transferencia` en borrador. */
  faltantes: LineaCantidad[];
  /** Lo que llegó de más o no venía: no entra por la transferencia, va a un ajuste aparte. */
  sobrantes: LineaCantidad[];
}

export interface PedidoRecepcion {
  enviadas: readonly { skuId: string; cantidadEnviada: number }[];
  /** Lo escaneado al recibir (recepción ciega): un SKU puede repetirse. */
  lecturas: readonly LineaCantidad[];
}

/** Compara lo escaneado con lo enviado. */
export function calcularRecepcion(pedido: PedidoRecepcion): ResultadoRecepcion {
  if (pedido.lecturas.length === 0) {
    throw new ErrorDeNegocio(
      "RECEPCION_VACIA",
      "No se escaneó nada. Escanea lo que llegó antes de confirmar la recepción.",
    );
  }
  for (const lectura of pedido.lecturas) validarCantidad(lectura.cantidad);
  const leidas = sumarPorSku(
    pedido.lecturas,
    (l) => l.skuId,
    (l) => l.cantidad,
  );

  const lineas: LineaRecibida[] = [];
  const faltantes: LineaCantidad[] = [];
  const sobrantes: LineaCantidad[] = [];
  for (const { skuId, cantidadEnviada } of pedido.enviadas) {
    const leida = leidas.get(skuId) ?? 0;
    const cantidadRecibida = Math.min(leida, cantidadEnviada);
    const faltante = cantidadEnviada - cantidadRecibida;
    lineas.push({ skuId, cantidadEnviada, cantidadRecibida, faltante });
    if (faltante > 0) faltantes.push({ skuId, cantidad: faltante });
    if (leida > cantidadEnviada) sobrantes.push({ skuId, cantidad: leida - cantidadEnviada });
    leidas.delete(skuId);
  }
  // Lo que queda leído no venía en la transferencia.
  for (const [skuId, cantidad] of leidas) sobrantes.push({ skuId, cantidad });

  const conDiferencias = faltantes.length > 0 || sobrantes.length > 0;
  return {
    estado: conDiferencias ? "recibida_con_diferencias" : "recibida",
    lineas,
    faltantes,
    sobrantes,
  };
}
