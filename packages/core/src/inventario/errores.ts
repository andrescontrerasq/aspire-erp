// Errores propios del inventario (docs/modulos/inventario.md).
import { ErrorDeNegocio } from "../errores";

export interface Faltante {
  skuId: string;
  disponible: number;
  solicitado: number;
}

/** Una salida pide más de lo que hay. Lista todos los SKUs que no alcanzan. */
export class StockInsuficiente extends ErrorDeNegocio {
  override readonly name = "StockInsuficiente";
  readonly almacenId: string;
  readonly faltantes: readonly Faltante[];

  constructor(almacenId: string, faltantes: readonly Faltante[]) {
    const detalle = faltantes
      .map((f) => `hay ${f.disponible} y se pidieron ${f.solicitado}`)
      .join("; ");
    super("STOCK_INSUFICIENTE", `Stock insuficiente: ${detalle}.`);
    this.almacenId = almacenId;
    this.faltantes = faltantes;
  }
}

/** Una regla que no cumplen ciertos SKUs (sin costo, con movimientos previos…). Los lista. */
export class ErrorDeSkus extends ErrorDeNegocio {
  override readonly name = "ErrorDeSkus";
  readonly skuIds: readonly string[];

  constructor(codigo: string, mensaje: string, skuIds: readonly string[]) {
    super(codigo, mensaje);
    this.skuIds = skuIds;
  }
}

/** Una toma no se cierra con zonas sin contar. */
export class ZonasPendientes extends ErrorDeNegocio {
  override readonly name = "ZonasPendientes";
  readonly zonas: readonly string[];

  constructor(zonas: readonly string[]) {
    super("ZONAS_PENDIENTES", `Faltan contar estas zonas: ${zonas.join(", ")}.`);
    this.zonas = zonas;
  }
}
