// Selección y validación de precios (docs/modulos/catalogo.md, sección 4). Funciones puras.
import {
  absoluto,
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  piso,
  redondear,
  redondearHaciaAbajo,
  redondearHaciaArriba,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";

export interface PrecioVigente {
  listaId: string;
  esBase: boolean;
  skuId: string;
  cantidadMinima: number;
  /** Con IGV, como texto ("59.90"). */
  precio: string;
  vigenteDesde: Date;
  /** Exclusivo: en este instante ya rige el precio siguiente. `null` = vigente. */
  vigenteHasta: Date | null;
}

export type OrigenPrecio = "base" | "escala" | "lista_cliente";

export interface PrecioElegido {
  precioUnitario: string;
  origen: OrigenPrecio;
  /** Precio de la lista base desde 1 unidad: se guarda en la línea de venta. */
  precioLista: string;
}

export interface PedidoPrecio {
  precios: readonly PrecioVigente[];
  skuId: string;
  cantidad: number;
  listaClienteId: string | null;
  fecha: Date;
}

/** La escala con la mayor cantidad mínima que no supera la cantidad. */
function escalaPara(filas: readonly PrecioVigente[], cantidad: number): PrecioVigente | undefined {
  let elegida: PrecioVigente | undefined;
  for (const f of filas) {
    if (f.cantidadMinima <= cantidad && (!elegida || f.cantidadMinima > elegida.cantidadMinima)) {
      elegida = f;
    }
  }
  return elegida;
}

/**
 * Precio de una línea: la escala de la lista base y, si el cliente tiene lista con precio
 * para ese SKU y cantidad, el menor de los dos (si empatan, cuenta como precio del cliente).
 */
export function elegirPrecio({
  precios,
  skuId,
  cantidad,
  listaClienteId,
  fecha,
}: PedidoPrecio): PrecioElegido {
  if (!Number.isInteger(cantidad) || cantidad < 1) {
    throw new ErrorDeNegocio("CANTIDAD_INVALIDA", "La cantidad debe ser un entero mayor que cero.");
  }

  const vigentes = precios.filter(
    (p) =>
      p.skuId === skuId &&
      p.vigenteDesde <= fecha &&
      (p.vigenteHasta === null || fecha < p.vigenteHasta),
  );
  const base = vigentes.filter((p) => p.esBase);
  const baseUno = base.find((p) => p.cantidadMinima === 1);
  const escalaBase = escalaPara(base, cantidad);
  if (!baseUno || !escalaBase) {
    throw new ErrorDeNegocio(
      "SIN_PRECIO_BASE",
      "Este SKU no tiene precio en la lista base: no se puede vender.",
    );
  }

  const precioLista = aTexto(monto(baseUno.precio));
  const delBase: PrecioElegido = {
    precioUnitario: aTexto(monto(escalaBase.precio)),
    origen: escalaBase.cantidadMinima > 1 ? "escala" : "base",
    precioLista,
  };

  if (listaClienteId === null) return delBase;
  const escalaCliente = escalaPara(
    vigentes.filter((p) => !p.esBase && p.listaId === listaClienteId),
    cantidad,
  );
  if (!escalaCliente) return delBase;

  return comparar(monto(escalaCliente.precio), monto(escalaBase.precio)) <= 0
    ? { precioUnitario: aTexto(monto(escalaCliente.precio)), origen: "lista_cliente", precioLista }
    : delBase;
}

export interface FilaEscala {
  cantidadMinima: number;
  precio: string;
}

/** Errores de un conjunto de escalas de un SKU en una lista. Lista vacía = todo bien. */
export function validarEscalas(
  filas: readonly FilaEscala[],
  { esBase }: { esBase: boolean },
): string[] {
  const errores: string[] = [];
  const validas: { cantidad: number; precio: Monto }[] = [];
  const vistas = new Set<number>();

  for (const f of filas) {
    if (!Number.isInteger(f.cantidadMinima) || f.cantidadMinima < 1) {
      errores.push(
        `La cantidad mínima debe ser un entero mayor que cero (${String(f.cantidadMinima)}).`,
      );
      continue;
    }
    if (vistas.has(f.cantidadMinima)) {
      errores.push(`La cantidad ${String(f.cantidadMinima)} está repetida.`);
      continue;
    }
    vistas.add(f.cantidadMinima);

    let precio: Monto;
    try {
      precio = monto(f.precio);
    } catch {
      errores.push(`El precio desde ${String(f.cantidadMinima)} unidades no es válido.`);
      continue;
    }
    if (comparar(precio, monto("0")) <= 0) {
      errores.push(`El precio desde ${String(f.cantidadMinima)} unidades debe ser mayor que cero.`);
      continue;
    }
    // catalogo.md, punto 13: así ninguna venta termina en céntimos sueltos.
    if (comparar(redondearHaciaAbajo(precio, 1), precio) !== 0) {
      errores.push(
        `El precio desde ${String(f.cantidadMinima)} unidades (S/ ${f.precio}) debe ser múltiplo de S/ 0.10.`,
      );
      continue;
    }
    validas.push({ cantidad: f.cantidadMinima, precio });
  }

  if (esBase && !vistas.has(1)) errores.push("La lista base necesita el precio desde 1 unidad.");

  validas.sort((a, b) => a.cantidad - b.cantidad);
  for (let i = 1; i < validas.length; i++) {
    const anterior = validas[i - 1];
    const actual = validas[i];
    if (anterior && actual && comparar(actual.precio, anterior.precio) > 0) {
      errores.push(
        `Desde ${String(actual.cantidad)} unidades el precio (S/ ${aTexto(actual.precio)}) no puede ser mayor que desde ${String(anterior.cantidad)} (S/ ${aTexto(anterior.precio)}).`,
      );
    }
  }
  return errores;
}

/**
 * Cambio masivo: sube o baja un porcentaje. Con `a90`, lleva el resultado al .90 más
 * cercano (si queda justo en medio, sube); sin `a90`, lo sube a múltiplo de S/ 0.10
 * (catalogo.md, sección 4). Nunca deja el precio en cero o negativo.
 */
export function aplicarPorcentaje(precio: string, porcentaje: string, a90: boolean): string {
  const cien = monto("100");
  const factor = sumar(monto("1"), dividir(monto(porcentaje), cien));
  let nuevo = redondear(multiplicar(monto(precio), factor));

  if (a90) {
    const entero = piso(nuevo);
    const arriba = sumar(entero, monto("0.90"));
    const abajo = restar(arriba, monto("1"));
    const distArriba = absoluto(restar(arriba, nuevo));
    const distAbajo = absoluto(restar(nuevo, abajo));
    nuevo = comparar(distAbajo, distArriba) < 0 ? abajo : arriba;
  } else {
    nuevo = redondearHaciaArriba(multiplicar(monto(precio), factor), 1);
  }

  if (comparar(nuevo, monto("0")) <= 0) {
    throw new ErrorDeNegocio("PRECIO_INVALIDO", "El precio resultante debe ser mayor que cero.");
  }
  return aTexto(nuevo);
}
