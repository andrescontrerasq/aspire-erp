// Reglas de las tomas de inventario con conteo ciego (docs/modulos/inventario.md, sección 7).
// Funciones puras.
import { ErrorDeNegocio } from "../errores";
import { ZonasPendientes } from "./errores";
import { compararTexto, sumarPorSku } from "./lineas";

export type TipoToma = "inicial" | "completa" | "ciclica";

/** Solo en la toma cíclica. Entra un SKU de cualquiera de las categorías o de las marcas. */
export interface AlcanceToma {
  categoriaIds: readonly string[];
  marcaIds: readonly string[];
}

export interface PedidoAperturaToma {
  tipo: TipoToma;
  alcance: AlcanceToma | null;
  zonas: readonly string[];
  /** Si el almacén ya tiene una toma abierta. */
  hayTomaAbierta: boolean;
}

export const MAX_LARGO_ZONA = 40;
/** Tope de una cantidad escrita a mano: atrapa un código escaneado en el campo de cantidad. */
export const MAX_CANTIDAD_LECTURA = 999;

/** Valida la apertura. Devuelve los nombres de zona limpios (sin espacios de más). */
export function validarAperturaToma(pedido: PedidoAperturaToma): string[] {
  if (pedido.hayTomaAbierta) {
    throw new ErrorDeNegocio(
      "TOMA_ABIERTA",
      "Este almacén ya tiene una toma abierta. Ciérrala o anúlala antes de abrir otra.",
    );
  }
  if (pedido.tipo === "ciclica") {
    const { alcance } = pedido;
    if (alcance === null || (alcance.categoriaIds.length === 0 && alcance.marcaIds.length === 0)) {
      throw new ErrorDeNegocio(
        "ALCANCE_REQUERIDO",
        "Elige al menos una categoría o una marca para la toma cíclica.",
      );
    }
  } else if (pedido.alcance !== null) {
    throw new ErrorDeNegocio(
      "ALCANCE_NO_APLICA",
      "La toma completa y la inicial cuentan todo el almacén: no llevan alcance.",
    );
  }
  if (pedido.zonas.length === 0) {
    throw new ErrorDeNegocio("SIN_ZONAS", "Crea al menos una zona para contar.");
  }

  const zonas = pedido.zonas.map((z) => z.trim());
  const vistas = new Set<string>();
  for (const zona of zonas) {
    if (zona === "" || zona.length > MAX_LARGO_ZONA) {
      throw new ErrorDeNegocio(
        "ZONA_INVALIDA",
        `Cada zona necesita un nombre de 1 a ${MAX_LARGO_ZONA} caracteres.`,
      );
    }
    const clave = zona.toLocaleLowerCase("es-PE");
    if (vistas.has(clave)) {
      throw new ErrorDeNegocio("ZONA_REPETIDA", `La zona «${zona}» está repetida.`);
    }
    vistas.add(clave);
  }
  return zonas;
}

export interface SkuEnToma {
  id: string;
  /** Su categoría y la categoría padre. */
  categoriaIds: readonly string[];
  marcaId: string | null;
}

export function estaEnAlcance(sku: SkuEnToma, alcance: AlcanceToma | null): boolean {
  if (alcance === null) return true;
  return (
    sku.categoriaIds.some((id) => alcance.categoriaIds.includes(id)) ||
    (sku.marcaId !== null && alcance.marcaIds.includes(sku.marcaId))
  );
}

export type Ronda = "conteo" | "recuento";

export interface PedidoLectura {
  /** El SKU del código escaneado; `null` si el código no existe. */
  sku: SkuEnToma | null;
  cantidad: number;
  alcance: AlcanceToma | null;
  ronda: Ronda;
  /** En el recuento, solo se leen estos SKUs. */
  skusEnRecuento: ReadonlySet<string>;
}

/** Valida una lectura antes de guardarla. No se suma si no pasa. */
export function validarLectura(pedido: PedidoLectura): void {
  const { sku, cantidad } = pedido;
  if (sku === null) {
    throw new ErrorDeNegocio("CODIGO_DESCONOCIDO", "Este código no es de ningún producto.");
  }
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD_LECTURA) {
    throw new ErrorDeNegocio(
      "CANTIDAD_INVALIDA",
      `La cantidad va de 1 a ${MAX_CANTIDAD_LECTURA}. ¿Se escaneó un código en el campo de cantidad?`,
    );
  }
  if (!estaEnAlcance(sku, pedido.alcance)) {
    throw new ErrorDeNegocio("FUERA_DE_ALCANCE", "Este producto no entra en esta toma.");
  }
  if (pedido.ronda === "recuento" && !pedido.skusEnRecuento.has(sku.id)) {
    throw new ErrorDeNegocio(
      "NO_REQUIERE_RECUENTO",
      "Este producto cuadró en el conteo: no hace falta recontarlo.",
    );
  }
}

export interface Lectura {
  skuId: string;
  cantidad: number;
}

export interface ResultadoConteo {
  skuId: string;
  sistema: number;
  conteo: number;
  /** Tuvo movimientos durante la toma. */
  movido: boolean;
  requiereRecuento: boolean;
}

export interface PedidoCierreConteo {
  tipo: TipoToma;
  zonas: readonly { nombre: string; estado: "pendiente" | "contada" }[];
  /** Stock del sistema de los SKUs del alcance con saldo, por `skuId`. */
  sistema: ReadonlyMap<string, number>;
  /** Lecturas de la ronda de conteo, de todas las zonas. */
  lecturas: readonly Lectura[];
  /** SKUs del alcance que tuvieron movimientos desde que se abrió la toma. */
  movidos: ReadonlySet<string>;
}

function sumarLecturas(lecturas: readonly Lectura[]): Map<string, number> {
  return sumarPorSku(
    lecturas,
    (l) => l.skuId,
    (l) => l.cantidad,
  );
}

/** Compara lo contado con el sistema. Ordenado por `skuId`. */
export function cerrarConteo(pedido: PedidoCierreConteo): ResultadoConteo[] {
  const pendientes = pedido.zonas.filter((z) => z.estado !== "contada").map((z) => z.nombre);
  if (pendientes.length > 0) throw new ZonasPendientes(pendientes);

  const contado = sumarLecturas(pedido.lecturas);
  // Un SKU con stock que no se escaneó en ninguna zona cuenta como 0.
  const skuIds = [...new Set([...pedido.sistema.keys(), ...contado.keys()])].sort(compararTexto);
  return skuIds.map((skuId) => {
    const sistema = pedido.sistema.get(skuId) ?? 0;
    const conteo = contado.get(skuId) ?? 0;
    const movido = pedido.movidos.has(skuId);
    // En la toma inicial el sistema está vacío: todo diferiría, así que no hay recuento.
    const requiereRecuento = pedido.tipo !== "inicial" && (conteo !== sistema || movido);
    return { skuId, sistema, conteo, movido, requiereRecuento };
  });
}

export interface ResultadoFinal extends ResultadoConteo {
  recuento: number | null;
  final: number;
}

export interface PedidoCierreToma {
  tipo: TipoToma;
  resultados: readonly ResultadoConteo[];
  lecturasRecuento: readonly Lectura[];
  recuentoTerminado: boolean;
}

export interface CierreToma {
  resultados: ResultadoFinal[];
  /** Líneas del ajuste `conteo` (completa y cíclica). Vacío: no hace falta ajuste. */
  lineasConteo: { skuId: string; cantidadContada: number }[];
  /** Líneas del ajuste `inventario_inicial` (toma inicial), aún sin costo. */
  lineasInicial: { skuId: string; cantidad: number }[];
}

/** Cierra la toma: manda el recuento y arma las líneas del ajuste. */
export function cerrarToma(pedido: PedidoCierreToma): CierreToma {
  const hayRecuento = pedido.resultados.some((r) => r.requiereRecuento);
  if (hayRecuento && !pedido.recuentoTerminado) {
    throw new ErrorDeNegocio(
      "RECUENTO_PENDIENTE",
      "Falta terminar el recuento de los productos que no cuadraron.",
    );
  }

  const recontado = sumarLecturas(pedido.lecturasRecuento);
  const resultados: ResultadoFinal[] = pedido.resultados.map((r) => {
    // En el recuento también es ciego: lo que no se reescaneó cuenta como 0.
    const recuento = r.requiereRecuento ? (recontado.get(r.skuId) ?? 0) : null;
    return { ...r, recuento, final: recuento ?? r.conteo };
  });

  if (pedido.tipo === "inicial") {
    return {
      resultados,
      lineasConteo: [],
      lineasInicial: resultados
        .filter((r) => r.final > 0)
        .map((r) => ({ skuId: r.skuId, cantidad: r.final })),
    };
  }
  return {
    resultados,
    // Lo que se movió va aunque cuadre: la diferencia real se calcula al aprobar.
    lineasConteo: resultados
      .filter((r) => r.final !== r.sistema || r.movido)
      .map((r) => ({ skuId: r.skuId, cantidadContada: r.final })),
    lineasInicial: [],
  };
}
