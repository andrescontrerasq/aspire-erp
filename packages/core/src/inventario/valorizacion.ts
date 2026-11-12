// Valorización del inventario (docs/modulos/inventario.md, sección 9). Función pura.
import { aTexto, monto, multiplicar, redondear, sumar, type Monto } from "../dinero";

export interface SaldoValorizable {
  almacenId: string;
  skuId: string;
  cantidad: number;
  /** Sin IGV, con 6 decimales (el promedio de la foto del kardex). */
  costoPromedio: string;
}

export interface LineaValorizada extends SaldoValorizable {
  /** Cantidad × promedio, redondeado a 2. */
  valor: string;
}

export interface ResumenAlmacen {
  almacenId: string;
  skus: number;
  unidades: number;
  valor: string;
}

export interface Valorizacion {
  lineas: LineaValorizada[];
  porAlmacen: ResumenAlmacen[];
  total: { skus: number; unidades: number; valor: string };
}

/**
 * Valoriza cada saldo (cantidad × costo promedio) y suma por almacén. Cada línea se redondea
 * a 2 decimales y los totales suman esas líneas: así el detalle siempre cuadra con el total.
 * Los saldos en cero no cuentan. Los almacenes salen en el orden en que aparecen.
 */
export function valorizar(saldos: readonly SaldoValorizable[]): Valorizacion {
  const lineas: LineaValorizada[] = [];
  const acumulado = new Map<string, { skus: number; unidades: number; valor: Monto }>();
  for (const s of saldos) {
    if (s.cantidad <= 0) continue;
    const valor = redondear(multiplicar(monto(String(s.cantidad)), monto(s.costoPromedio)));
    lineas.push({ ...s, valor: aTexto(valor) });
    const a = acumulado.get(s.almacenId) ?? { skus: 0, unidades: 0, valor: monto("0") };
    acumulado.set(s.almacenId, {
      skus: a.skus + 1,
      unidades: a.unidades + s.cantidad,
      valor: sumar(a.valor, valor),
    });
  }
  const porAlmacen = [...acumulado].map(([almacenId, a]) => ({
    almacenId,
    skus: a.skus,
    unidades: a.unidades,
    valor: aTexto(a.valor),
  }));
  return {
    lineas,
    porAlmacen,
    total: {
      skus: lineas.length,
      unidades: porAlmacen.reduce((t, a) => t + a.unidades, 0),
      valor: aTexto(sumar(...[...acumulado.values()].map((a) => a.valor))),
    },
  };
}
