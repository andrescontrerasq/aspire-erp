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
