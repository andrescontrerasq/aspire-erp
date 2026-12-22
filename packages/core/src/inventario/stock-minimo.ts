// Stock mínimo y reposición (docs/modulos/inventario.md, sección 16). Funciones puras: la única
// definición de mínimo, objetivo, bajo mínimo, faltante, sobrante y la sugerencia de reposición.
// Leer y guardar viven en `servicio-stock-minimo.ts`.
import { ErrorDeNegocio } from "../errores";

/** Tope de sentido común para un mínimo o un máximo (la columna es `integer`). */
export const MAX_STOCK_MINIMO = 99_999;

/** Ventana del filtro «Sin mínimo con ventas» (sección 16.5). */
export const DIAS_VENTAS_SIN_MINIMO = 90;

// ── Validación (16.2 y 16.4) ────────────────────────────────────────────────

/** Mínimo entero mayor que 0; máximo opcional, entero y mayor o igual al mínimo. */
export function validarMinimoMaximo(entrada: { minimo: number; maximo: number | null }): void {
  const { minimo, maximo } = entrada;
  if (!Number.isInteger(minimo) || minimo <= 0) {
    throw new ErrorDeNegocio(
      "STOCK_MINIMO_INVALIDO",
      "El mínimo debe ser un número entero mayor que 0.",
    );
  }
  if (minimo > MAX_STOCK_MINIMO) {
    throw new ErrorDeNegocio(
      "STOCK_MINIMO_INVALIDO",
      `El mínimo no puede pasar de ${String(MAX_STOCK_MINIMO)}.`,
    );
  }
  if (maximo === null) return;
  if (!Number.isInteger(maximo) || maximo <= 0) {
    throw new ErrorDeNegocio(
      "STOCK_MAXIMO_INVALIDO",
      "El máximo debe ser un número entero mayor que 0.",
    );
  }
  if (maximo > MAX_STOCK_MINIMO) {
    throw new ErrorDeNegocio(
      "STOCK_MAXIMO_INVALIDO",
      `El máximo no puede pasar de ${String(MAX_STOCK_MINIMO)}.`,
    );
  }
  if (maximo < minimo) {
    throw new ErrorDeNegocio("STOCK_MAXIMO_MENOR", "El máximo no puede ser menor que el mínimo.");
  }
}

/** El almacén de tránsito no tiene mínimo ni dona (16.2); el de personalización, tampoco. */
export function validarAlmacenParaMinimo(almacen: {
  tipo: "normal" | "transito" | "personalizacion" | "garantia";
}): void {
  if (almacen.tipo === "transito") {
    throw new ErrorDeNegocio(
      "STOCK_MINIMO_TRANSITO",
      "El almacén de tránsito no lleva stock mínimo.",
    );
  }
  if (almacen.tipo === "personalizacion") {
    throw new ErrorDeNegocio(
      "STOCK_MINIMO_PERSONALIZACION",
      "El almacén de personalización no lleva stock mínimo.",
    );
  }
  if (almacen.tipo === "garantia") {
    throw new ErrorDeNegocio(
      "STOCK_MINIMO_GARANTIA",
      "El almacén de garantía no lleva stock mínimo.",
    );
  }
}

// ── Definiciones (16.2) ─────────────────────────────────────────────────────

/** Hasta dónde se repone: el máximo o, sin él, 2 × mínimo (16.11, punto 2). */
export function objetivoDe(minimo: number, maximo: number | null): number {
  return maximo ?? 2 * minimo;
}

/** En camino = transferencias enviadas sin recibir + lo pendiente de órdenes emitidas o parciales. */
export function unidadesEnCamino(entrada: {
  transferenciasEnviadas: readonly number[];
  lineasDeOrden: readonly { cantidad: number; cantidadRecibida: number }[];
}): number {
  const transferido = entrada.transferenciasEnviadas.reduce((s, n) => s + n, 0);
  const pedido = entrada.lineasDeOrden.reduce(
    (s, l) => s + Math.max(0, l.cantidad - l.cantidadRecibida),
    0,
  );
  return transferido + pedido;
}

export interface EstadoMinimo {
  /** `disponible < mínimo`; justo en el mínimo no alerta. */
  bajoMinimo: boolean;
  /** Disponible 0. */
  agotado: boolean;
  objetivo: number;
  /** `max(0, objetivo − disponible − en camino)`. */
  faltante: number;
  /** Bajo mínimo con faltante 0: «bajo mínimo, en camino». */
  cubiertoEnCamino: boolean;
}

/** Estado de un SKU en un almacén. `null` = no alerta: sin mínimo o SKU inactivo. */
export function evaluarMinimo(entrada: {
  minimo: number | null;
  maximo: number | null;
  disponible: number;
  enCamino: number;
  activo: boolean;
}): EstadoMinimo | null {
  if (entrada.minimo === null || !entrada.activo) return null;
  const objetivo = objetivoDe(entrada.minimo, entrada.maximo);
  const bajoMinimo = entrada.disponible < entrada.minimo;
  const faltante = Math.max(0, objetivo - entrada.disponible - entrada.enCamino);
  return {
    bajoMinimo,
    agotado: entrada.disponible <= 0,
    objetivo,
    faltante,
    cubiertoEnCamino: bajoMinimo && faltante === 0,
  };
}

/** Lo que un almacén puede dar sin quedar bajo su mínimo (sin mínimo, cuenta 0). */
export function sobranteDonante(disponible: number, minimo: number | null): number {
  return Math.max(0, disponible - (minimo ?? 0));
}

/** «Sin mínimo con ventas»: lo vendido en un almacén donde ese SKU no tiene mínimo (16.5). */
export function skusSinMinimoConVentas<
  T extends { skuId: string; almacenId: string; unidades: number },
>(ventas: readonly T[], conMinimo: readonly { skuId: string; almacenId: string }[]): T[] {
  const claves = new Set(conMinimo.map((m) => `${m.almacenId}:${m.skuId}`));
  return ventas.filter((v) => v.unidades > 0 && !claves.has(`${v.almacenId}:${v.skuId}`));
}

// ── Sugerencia de reposición (16.3) ─────────────────────────────────────────

/** Un almacén normal (nunca el de tránsito) con los datos de un SKU. */
export interface AlmacenReposicion {
  almacenId: string;
  nombre: string;
  esCentral: boolean;
  minimo: number | null;
  maximo: number | null;
  disponible: number;
  enCamino: number;
}

export interface SkuReposicion {
  skuId: string;
  activo: boolean;
  almacenes: readonly AlmacenReposicion[];
  /** Última compra recibida del SKU, en cualquier almacén. Costo sin IGV, 6 decimales. */
  ultimaCompra: { proveedorId: string; costo: string } | null;
}

export interface TransferenciaSugerida {
  origenAlmacenId: string;
  destinoAlmacenId: string;
  lineas: { skuId: string; cantidad: number }[];
}

export interface LineaCompraSugerida {
  skuId: string;
  almacenDestinoId: string;
  cantidad: number;
  /** Costo sin IGV de la última compra; `null` si nunca se compró. Solo con `costos.ver`. */
  costoReferencia: string | null;
}

export interface CompraSugerida {
  /** `null` = «comprar — sin proveedor»: la persona elige. */
  proveedorId: string | null;
  lineas: LineaCompraSugerida[];
}

export interface SugerenciaReposicion {
  /** Un borrador por par origen → destino. */
  transferencias: TransferenciaSugerida[];
  /** Una orden por proveedor; la de «sin proveedor», al final. */
  compras: CompraSugerida[];
}

interface Necesitado {
  almacen: AlmacenReposicion;
  minimo: number;
  faltante: number;
}

/** Del más necesitado al menos: menor cobertura, mayor faltante, el central y luego por nombre. */
function compararNecesitados(a: Necesitado, b: Necesitado): number {
  // disponible ÷ mínimo sin decimales: a.d / a.m < b.d / b.m ⇔ a.d · b.m < b.d · a.m.
  const cobertura = a.almacen.disponible * b.minimo - b.almacen.disponible * a.minimo;
  if (cobertura !== 0) return cobertura;
  if (a.faltante !== b.faltante) return b.faltante - a.faltante;
  if (a.almacen.esCentral !== b.almacen.esCentral) return a.almacen.esCentral ? -1 : 1;
  return a.almacen.nombre.localeCompare(b.almacen.nombre, "es");
}

/**
 * Qué transferir y qué comprar, SKU por SKU. Transferir antes de comprar: primero el central y
 * luego la tienda con más sobrante; el central se repone solo comprando; lo que falte se compra
 * con destino el almacén al que le falta, al proveedor de la última compra. No guarda nada.
 */
export function sugerirReposicion(skus: readonly SkuReposicion[]): SugerenciaReposicion {
  const transferencias = new Map<string, TransferenciaSugerida>();
  const compras = new Map<string | null, CompraSugerida>();

  for (const s of skus) {
    if (!s.activo) continue;
    const necesitados: Necesitado[] = [];
    for (const a of s.almacenes) {
      const estado = evaluarMinimo({ ...a, activo: true });
      if (a.minimo !== null && estado?.bajoMinimo && estado.faltante > 0) {
        necesitados.push({ almacen: a, minimo: a.minimo, faltante: estado.faltante });
      }
    }
    if (necesitados.length === 0) continue;
    necesitados.sort(compararNecesitados);

    const sobrante = new Map(
      s.almacenes.map((a) => [a.almacenId, sobranteDonante(a.disponible, a.minimo)]),
    );

    for (const n of necesitados) {
      let restante = n.faltante;
      if (!n.almacen.esCentral) {
        while (restante > 0) {
          const donante = elegirDonante(s.almacenes, sobrante, n.almacen.almacenId);
          if (!donante) break;
          const cantidad = Math.min(restante, sobrante.get(donante.almacenId) ?? 0);
          sobrante.set(donante.almacenId, (sobrante.get(donante.almacenId) ?? 0) - cantidad);
          restante -= cantidad;
          const clave = `${donante.almacenId}>${n.almacen.almacenId}`;
          const t = transferencias.get(clave) ?? {
            origenAlmacenId: donante.almacenId,
            destinoAlmacenId: n.almacen.almacenId,
            lineas: [],
          };
          t.lineas.push({ skuId: s.skuId, cantidad });
          transferencias.set(clave, t);
        }
      }
      if (restante > 0) {
        const proveedorId = s.ultimaCompra?.proveedorId ?? null;
        const c = compras.get(proveedorId) ?? { proveedorId, lineas: [] };
        c.lineas.push({
          skuId: s.skuId,
          almacenDestinoId: n.almacen.almacenId,
          cantidad: restante,
          costoReferencia: s.ultimaCompra?.costo ?? null,
        });
        compras.set(proveedorId, c);
      }
    }
  }

  const ordenadas = [...compras.values()].sort(
    (a, b) => Number(a.proveedorId === null) - Number(b.proveedorId === null),
  );
  return { transferencias: [...transferencias.values()], compras: ordenadas };
}

/** El donante con sobrante: el central primero; luego la tienda con más sobrante y por nombre. */
function elegirDonante(
  almacenes: readonly AlmacenReposicion[],
  sobrante: ReadonlyMap<string, number>,
  destinoId: string,
): AlmacenReposicion | null {
  const candidatos = almacenes.filter(
    (a) => a.almacenId !== destinoId && (sobrante.get(a.almacenId) ?? 0) > 0,
  );
  candidatos.sort((a, b) => {
    if (a.esCentral !== b.esCentral) return a.esCentral ? -1 : 1;
    const diferencia = (sobrante.get(b.almacenId) ?? 0) - (sobrante.get(a.almacenId) ?? 0);
    if (diferencia !== 0) return diferencia;
    return a.nombre.localeCompare(b.nombre, "es");
  });
  return candidatos[0] ?? null;
}
