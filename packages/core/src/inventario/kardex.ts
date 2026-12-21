// Kardex y costo promedio ponderado (docs/modulos/inventario.md, sección 4). Funciones puras.
// El servicio (entrega B) lee y bloquea `existencia`, llama a estas funciones y guarda el resultado.
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  redondear,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { StockInsuficiente } from "./errores";
import { compararTexto, validarCantidad } from "./lineas";

/** Decimales de los costos unitarios y del costo promedio (`numeric(14,6)`). */
export const DECIMALES_COSTO = 6;

export type TipoIngreso =
  | "inventario_inicial"
  | "ingreso_compra"
  | "ingreso_devolucion"
  | "ingreso_transferencia"
  | "ajuste_ingreso"
  // Garantías (garantias.md 6.3 y 6.4): la fallada que entra y la buena que repone el proveedor.
  | "ingreso_garantia"
  | "ingreso_garantia_proveedor";

export type TipoSalida =
  | "salida_venta"
  | "salida_transferencia"
  | "ajuste_salida"
  // Garantías: la unidad buena del cambio y la fallada que se lleva el proveedor.
  | "salida_garantia"
  | "salida_garantia_proveedor";

export type TipoMovimiento = TipoIngreso | TipoSalida;

const TIPOS_INGRESO: ReadonlySet<TipoMovimiento> = new Set<TipoIngreso>([
  "inventario_inicial",
  "ingreso_compra",
  "ingreso_devolucion",
  "ingreso_transferencia",
  "ajuste_ingreso",
  "ingreso_garantia",
  "ingreso_garantia_proveedor",
]);

export function esIngreso(tipo: TipoMovimiento): tipo is TipoIngreso {
  return TIPOS_INGRESO.has(tipo);
}

/** Lee un costo sin IGV (texto, cero o más) y lo deja con 6 decimales. */
export function leerCosto(texto: string): Monto {
  const costo = monto(texto);
  if (comparar(costo, monto("0")) < 0) {
    throw new ErrorDeNegocio("COSTO_INVALIDO", `El costo no puede ser negativo: ${texto}.`);
  }
  return redondear(costo, DECIMALES_COSTO);
}

function unidades(cantidad: number): Monto {
  return monto(String(cantidad));
}

/** Saldo de un SKU en un almacén (la fila de `existencia`, o cero si aún no existe). */
export interface Existencia {
  almacenId: string;
  skuId: string;
  cantidad: number;
  /** Sin IGV, con 6 decimales. `null` = nunca tuvo costo en este almacén. */
  costoPromedio: string | null;
}

/** Lo que se pide mover. La cantidad siempre es positiva: el tipo dice si entra o sale. */
export type MovimientoPedido =
  | { tipo: TipoIngreso; cantidad: number; /** Sin IGV. */ costoUnitario: string }
  | { tipo: TipoSalida; cantidad: number };

/** El movimiento listo para guardar en `movimiento_kardex`. */
export interface MovimientoAplicado {
  tipo: TipoMovimiento;
  /** Con signo: positiva entra, negativa sale. */
  cantidad: number;
  /** 6 decimales. En una salida, el promedio vigente. */
  costoUnitario: string;
  /** 2 decimales, con el mismo signo que la cantidad. */
  costoTotal: string;
  saldoCantidad: number;
  saldoCostoPromedio: string;
}

export interface ResultadoMovimiento {
  movimiento: MovimientoAplicado;
  existencia: Existencia;
}

/** Existencia de un SKU que aún no tiene movimientos en el almacén. */
export function existenciaVacia(almacenId: string, skuId: string): Existencia {
  return { almacenId, skuId, cantidad: 0, costoPromedio: null };
}

/** Aplica un movimiento a la existencia: nuevo saldo y nuevo costo promedio. */
export function aplicarMovimiento(
  existencia: Existencia,
  pedido: MovimientoPedido,
): ResultadoMovimiento {
  validarCantidad(pedido.cantidad);
  return "costoUnitario" in pedido
    ? aplicarIngreso(existencia, pedido.tipo, pedido.cantidad, leerCosto(pedido.costoUnitario))
    : aplicarSalida(existencia, pedido.tipo, pedido.cantidad);
}

function aplicarIngreso(
  existencia: Existencia,
  tipo: TipoIngreso,
  cantidad: number,
  costo: Monto,
): ResultadoMovimiento {
  const saldo = existencia.cantidad + cantidad;
  const promedioAnterior = monto(existencia.costoPromedio ?? "0");
  // (saldo × promedio + cantidad × costo) / (saldo + cantidad), sobre el promedio guardado.
  const valor = sumar(
    multiplicar(unidades(existencia.cantidad), promedioAnterior),
    multiplicar(unidades(cantidad), costo),
  );
  const promedio = aTexto(dividir(valor, unidades(saldo)), DECIMALES_COSTO);
  return {
    movimiento: {
      tipo,
      cantidad,
      costoUnitario: aTexto(costo, DECIMALES_COSTO),
      costoTotal: aTexto(multiplicar(unidades(cantidad), costo)),
      saldoCantidad: saldo,
      saldoCostoPromedio: promedio,
    },
    existencia: { ...existencia, cantidad: saldo, costoPromedio: promedio },
  };
}

function aplicarSalida(
  existencia: Existencia,
  tipo: TipoSalida,
  cantidad: number,
): ResultadoMovimiento {
  if (cantidad > existencia.cantidad) {
    throw new StockInsuficiente(existencia.almacenId, [
      { skuId: existencia.skuId, disponible: existencia.cantidad, solicitado: cantidad },
    ]);
  }
  if (existencia.costoPromedio === null) {
    // Con saldo siempre hubo un ingreso, y todo ingreso tiene costo: es un dato corrupto.
    throw new Error(`Existencia con saldo y sin costo promedio (SKU ${existencia.skuId}).`);
  }
  const promedio = leerCosto(existencia.costoPromedio);
  const total = multiplicar(unidades(cantidad), promedio);
  const saldo = existencia.cantidad - cantidad;
  return {
    movimiento: {
      tipo,
      cantidad: -cantidad,
      costoUnitario: aTexto(promedio, DECIMALES_COSTO),
      // Con el signo de la cantidad; sin «-0.00» cuando el costo es cero.
      costoTotal: esCero(redondear(total)) ? "0.00" : `-${aTexto(total)}`,
      saldoCantidad: saldo,
      saldoCostoPromedio: aTexto(promedio, DECIMALES_COSTO),
    },
    existencia: { ...existencia, cantidad: saldo },
  };
}

export interface CostosDeReferencia {
  /** Costo del documento (compra, inventario inicial). */
  costoDocumento: string | null;
  promedioAlmacen: string | null;
  /** Promedio del SKU en otro almacén (el servicio elige el del último movimiento). */
  promedioOtroAlmacen: string | null;
}

/** Costo de un ingreso: el del documento, el promedio del almacén o el de otro almacén. */
export function resolverCostoIngreso(costos: CostosDeReferencia): string {
  const costo = costos.costoDocumento ?? costos.promedioAlmacen ?? costos.promedioOtroAlmacen;
  if (costo === null) {
    throw new ErrorDeNegocio(
      "COSTO_REQUERIDO",
      "Este SKU nunca tuvo costo en ningún almacén: ingresa su costo unitario sin IGV.",
    );
  }
  return aTexto(leerCosto(costo), DECIMALES_COSTO);
}

/** Orden en que se bloquean las filas de `existencia`: sin repetidos y por `sku_id`. */
export function ordenDeBloqueo(skuIds: readonly string[]): string[] {
  return [...new Set(skuIds)].sort(compararTexto);
}

/**
 * Tipo del movimiento que corrige el valor del stock sin mover unidades (importaciones.md,
 * sección 9). Va aparte de `TipoMovimiento` hasta que la migración 0057 lo agregue a la base.
 */
export type TipoAjusteCosto = "ajuste_costo";

export interface MovimientoAjusteCosto {
  tipo: TipoAjusteCosto;
  /** Siempre 0: solo cambia el valor. */
  cantidad: 0;
  /** 2 decimales, con signo: lo que de verdad cambió el valor del stock. */
  costoTotal: string;
  saldoCantidad: number;
  saldoCostoPromedio: string;
}

export interface ResultadoAjusteCosto {
  movimiento: MovimientoAjusteCosto;
  existencia: Existencia;
  /**
   * Lo que no cupo en el stock (2 decimales, con signo; "0.00" casi siempre): un ajuste a la baja
   * mayor que el valor en stock deja el promedio en 0 y el resto va al costo de ventas (paso 6).
   */
  sobrante: string;
}

/**
 * Aplica un ajuste de costo a la existencia: cantidad 0, mismo saldo y nuevo promedio
 * `(saldo × promedio + monto) ÷ saldo`, con 6 decimales. No toca los tipos de movimiento previos.
 */
export function aplicarAjusteCosto(
  existencia: Existencia,
  montoAjuste: string,
): ResultadoAjusteCosto {
  const ajuste = redondear(monto(montoAjuste));
  if (existencia.cantidad <= 0) {
    throw new ErrorDeNegocio(
      "AJUSTE_COSTO_SIN_SALDO",
      `No hay unidades en el almacén para ajustar el costo (SKU ${existencia.skuId}).`,
    );
  }
  if (esCero(ajuste)) {
    throw new ErrorDeNegocio("AJUSTE_COSTO_EN_CERO", "Un ajuste de costo de 0.00 no se registra.");
  }
  if (existencia.costoPromedio === null) {
    throw new Error(`Existencia con saldo y sin costo promedio (SKU ${existencia.skuId}).`);
  }
  const saldo = unidades(existencia.cantidad);
  const valor = multiplicar(saldo, leerCosto(existencia.costoPromedio));
  const nuevoValor = sumar(valor, ajuste);

  let aplicado = ajuste;
  let promedio: string;
  if (comparar(nuevoValor, monto("0")) < 0) {
    aplicado = redondear(valor).negated();
    promedio = aTexto(monto("0"), DECIMALES_COSTO);
  } else {
    promedio = aTexto(dividir(nuevoValor, saldo), DECIMALES_COSTO);
  }
  const sobrante = ajuste.minus(aplicado);
  return {
    movimiento: {
      tipo: "ajuste_costo",
      cantidad: 0,
      costoTotal: esCero(aplicado) ? "0.00" : aTexto(aplicado),
      saldoCantidad: existencia.cantidad,
      saldoCostoPromedio: promedio,
    },
    existencia: { ...existencia, costoPromedio: promedio },
    sobrante: esCero(sobrante) ? "0.00" : aTexto(sobrante),
  };
}
