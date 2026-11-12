// Reglas de ajustes (docs/modulos/inventario.md, secciones 5 y 6). Funciones puras.
// Quién puede aprobar (y que no sea quien lo creó) lo verifica `autorizar` de acceso.
import { aTexto, comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { ErrorDeSkus, StockInsuficiente, type Faltante } from "./errores";
import { leerCosto, type Existencia, type TipoMovimiento } from "./kardex";
import { sumarPorSku, validarCantidad } from "./lineas";

export type MotivoAjuste =
  | "inventario_inicial"
  | "conteo"
  | "merma"
  | "dañado"
  | "robo"
  | "diferencia_transferencia"
  | "otro";

/** Los que una persona crea a mano. Los demás los generan las tomas y las transferencias. */
export const MOTIVOS_MANUALES = ["merma", "dañado", "robo", "otro"] as const;
export type MotivoManual = (typeof MOTIVOS_MANUALES)[number];

/** Motivos en los que solo salen unidades. */
const SOLO_SALIDA: ReadonlySet<MotivoManual> = new Set<MotivoManual>(["merma", "dañado", "robo"]);

export type EstadoAjuste = "borrador" | "aprobado" | "rechazado";

/** Línea con la diferencia con signo: negativa sale, positiva entra. */
export interface LineaDiferencia {
  skuId: string;
  diferencia: number;
}

export interface AjusteManual {
  motivo: MotivoManual;
  observacion: string;
  lineas: readonly LineaDiferencia[];
}

/** Valida un ajuste creado a mano. Devuelve las líneas con cada SKU una sola vez. */
export function validarAjusteManual(ajuste: AjusteManual): LineaDiferencia[] {
  if (!(MOTIVOS_MANUALES as readonly string[]).includes(ajuste.motivo)) {
    throw new ErrorDeNegocio("MOTIVO_INVALIDO", `Motivo de ajuste inválido: ${ajuste.motivo}.`);
  }
  if (ajuste.motivo === "otro" && ajuste.observacion.trim() === "") {
    throw new ErrorDeNegocio(
      "OBSERVACION_REQUERIDA",
      "Explica el motivo del ajuste en la observación.",
    );
  }
  if (ajuste.lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  for (const { diferencia } of ajuste.lineas) {
    validarDiferencia(diferencia);
    if (diferencia > 0 && SOLO_SALIDA.has(ajuste.motivo)) {
      throw new ErrorDeNegocio(
        "DIFERENCIA_INVALIDA",
        `Un ajuste por ${ajuste.motivo} solo saca unidades.`,
      );
    }
  }
  const totales = sumarPorSku(
    ajuste.lineas,
    (l) => l.skuId,
    (l) => l.diferencia,
  );
  const lineas = [...totales].map(([skuId, diferencia]) => ({ skuId, diferencia }));
  // Dos líneas del mismo SKU que se anulan entre sí no son un ajuste.
  for (const { diferencia } of lineas) validarDiferencia(diferencia);
  return lineas;
}

function validarDiferencia(diferencia: number): void {
  if (!Number.isInteger(diferencia) || diferencia === 0) {
    throw new ErrorDeNegocio(
      "DIFERENCIA_INVALIDA",
      `Diferencia inválida: ${diferencia}. Debe ser un número entero distinto de cero.`,
    );
  }
}

export interface LineaInicial {
  skuId: string;
  cantidad: number;
  /** Sin IGV. `null` = aún sin costo: no se puede aprobar. */
  costoUnitario: string | null;
  costoEstimado: boolean;
}

export type AjusteParaAprobar =
  | {
      estado: EstadoAjuste;
      motivo: MotivoManual | "diferencia_transferencia";
      lineas: readonly LineaDiferencia[];
    }
  | {
      estado: EstadoAjuste;
      motivo: "conteo";
      lineas: readonly { skuId: string; cantidadContada: number }[];
    }
  | { estado: EstadoAjuste; motivo: "inventario_inicial"; lineas: readonly LineaInicial[] };

/** Lo que se guarda en `ajuste_linea` al aprobar. */
export interface LineaAprobada {
  skuId: string;
  cantidadSistema: number;
  cantidadContada: number | null;
  diferencia: number;
}

/**
 * Un movimiento que el servicio aplica con `aplicarMovimiento`. Sin costo en un
 * `ajuste_ingreso`: el servicio lo resuelve con `resolverCostoIngreso`.
 */
export interface MovimientoPlaneado {
  skuId: string;
  tipo: Extract<TipoMovimiento, "inventario_inicial" | "ajuste_ingreso" | "ajuste_salida">;
  cantidad: number;
  costoUnitario?: string;
}

export interface ResultadoAprobacion {
  lineas: LineaAprobada[];
  movimientos: MovimientoPlaneado[];
}

/**
 * Calcula el efecto de aprobar un ajuste con el stock leído en ese momento.
 * `existencias` es del almacén del ajuste, por `skuId`; un SKU ausente no tiene movimientos.
 */
export function calcularAprobacion(
  almacenId: string,
  ajuste: AjusteParaAprobar,
  existencias: ReadonlyMap<string, Existencia>,
): ResultadoAprobacion {
  if (ajuste.estado !== "borrador") {
    throw new ErrorDeNegocio(
      "AJUSTE_NO_PENDIENTE",
      `Este ajuste ya está ${ajuste.estado}: no se puede aprobar.`,
    );
  }
  switch (ajuste.motivo) {
    case "inventario_inicial":
      return aprobarInicial(ajuste.lineas, existencias);
    case "conteo":
      return aprobarConteo(ajuste.lineas, existencias);
    case "merma":
    case "dañado":
    case "robo":
    case "otro":
    case "diferencia_transferencia":
      return aprobarDiferencias(almacenId, ajuste.lineas, existencias);
  }
}

function cantidadSistema(existencias: ReadonlyMap<string, Existencia>, skuId: string): number {
  return existencias.get(skuId)?.cantidad ?? 0;
}

function movimientoDeAjuste(skuId: string, diferencia: number): MovimientoPlaneado {
  return diferencia > 0
    ? { skuId, tipo: "ajuste_ingreso", cantidad: diferencia }
    : { skuId, tipo: "ajuste_salida", cantidad: -diferencia };
}

function aprobarDiferencias(
  almacenId: string,
  lineas: readonly LineaDiferencia[],
  existencias: ReadonlyMap<string, Existencia>,
): ResultadoAprobacion {
  const resultado: ResultadoAprobacion = { lineas: [], movimientos: [] };
  const faltantes: Faltante[] = [];
  for (const { skuId, diferencia } of lineas) {
    validarDiferencia(diferencia);
    const sistema = cantidadSistema(existencias, skuId);
    if (sistema + diferencia < 0) {
      faltantes.push({ skuId, disponible: sistema, solicitado: -diferencia });
    }
    resultado.lineas.push({ skuId, cantidadSistema: sistema, cantidadContada: null, diferencia });
    resultado.movimientos.push(movimientoDeAjuste(skuId, diferencia));
  }
  if (faltantes.length > 0) throw new StockInsuficiente(almacenId, faltantes);
  return resultado;
}

function aprobarConteo(
  lineas: readonly { skuId: string; cantidadContada: number }[],
  existencias: ReadonlyMap<string, Existencia>,
): ResultadoAprobacion {
  const resultado: ResultadoAprobacion = { lineas: [], movimientos: [] };
  for (const { skuId, cantidadContada } of lineas) {
    if (!Number.isInteger(cantidadContada) || cantidadContada < 0) {
      throw new ErrorDeNegocio(
        "CANTIDAD_INVALIDA",
        `Cantidad contada inválida: ${cantidadContada}.`,
      );
    }
    const sistema = cantidadSistema(existencias, skuId);
    const diferencia = cantidadContada - sistema;
    resultado.lineas.push({ skuId, cantidadSistema: sistema, cantidadContada, diferencia });
    if (diferencia !== 0) resultado.movimientos.push(movimientoDeAjuste(skuId, diferencia));
  }
  return resultado;
}

function aprobarInicial(
  lineas: readonly LineaInicial[],
  existencias: ReadonlyMap<string, Existencia>,
): ResultadoAprobacion {
  const vistos = new Set<string>();
  const repetidos: string[] = [];
  for (const { skuId } of lineas) {
    if (vistos.has(skuId)) repetidos.push(skuId);
    vistos.add(skuId);
  }
  if (repetidos.length > 0) {
    throw new ErrorDeSkus(
      "SKU_REPETIDO",
      "Hay SKUs repetidos en el inventario inicial.",
      repetidos,
    );
  }
  // Una fila de existencia, aunque esté en cero, significa que el SKU ya tuvo movimientos aquí.
  const conMovimientos = lineas.filter((l) => existencias.has(l.skuId)).map((l) => l.skuId);
  if (conMovimientos.length > 0) {
    throw new ErrorDeSkus(
      "YA_TIENE_MOVIMIENTOS",
      "Estos SKUs ya tienen movimientos en el almacén: lo que falte o sobre va en un ajuste de conteo.",
      conMovimientos,
    );
  }
  const sinCosto = lineas.filter((l) => l.costoUnitario === null).map((l) => l.skuId);
  if (sinCosto.length > 0) {
    throw new ErrorDeSkus(
      "COSTO_REQUERIDO",
      "Falta el costo de estos SKUs. Si no se conoce, pon un costo estimado.",
      sinCosto,
    );
  }

  const resultado: ResultadoAprobacion = { lineas: [], movimientos: [] };
  for (const { skuId, cantidad, costoUnitario } of lineas) {
    validarCantidad(cantidad);
    resultado.lineas.push({
      skuId,
      cantidadSistema: 0,
      cantidadContada: cantidad,
      diferencia: cantidad,
    });
    resultado.movimientos.push({
      skuId,
      tipo: "inventario_inicial",
      cantidad,
      costoUnitario: costoInicial(costoUnitario ?? ""),
    });
  }
  return resultado;
}

/** Costo del inventario inicial: mayor que cero (si no se sabe, se estima), con 6 decimales. */
function costoInicial(texto: string): string {
  const costo = leerCosto(texto);
  if (comparar(costo, monto("0")) <= 0) {
    throw new ErrorDeNegocio(
      "COSTO_INVALIDO",
      `El costo del inventario inicial debe ser mayor que cero (${texto}). Si no se conoce, estímalo.`,
    );
  }
  return aTexto(costo, 6);
}

export interface CostoIngresado {
  costo: string;
  estimado: boolean;
}

export interface PedidoCostosIniciales {
  lineas: readonly { skuId: string; productoId: string; cantidad: number }[];
  porProducto: ReadonlyMap<string, CostoIngresado>;
  /** Corrección por SKU (por ejemplo, una talla comprada en promoción). Gana sobre el producto. */
  porSku: ReadonlyMap<string, CostoIngresado>;
}

export interface CostosIniciales {
  lineas: LineaInicial[];
  /** SKUs que aún no tienen costo. */
  sinCosto: string[];
}

/** Arma las líneas del inventario inicial con el costo de su producto o de su SKU. */
export function asignarCostosIniciales(pedido: PedidoCostosIniciales): CostosIniciales {
  const lineas: LineaInicial[] = [];
  const sinCosto: string[] = [];
  for (const { skuId, productoId, cantidad } of pedido.lineas) {
    const ingresado = pedido.porSku.get(skuId) ?? pedido.porProducto.get(productoId);
    if (ingresado === undefined) {
      sinCosto.push(skuId);
      lineas.push({ skuId, cantidad, costoUnitario: null, costoEstimado: false });
    } else {
      lineas.push({
        skuId,
        cantidad,
        costoUnitario: costoInicial(ingresado.costo),
        costoEstimado: ingresado.estimado,
      });
    }
  }
  return { lineas, sinCosto };
}
