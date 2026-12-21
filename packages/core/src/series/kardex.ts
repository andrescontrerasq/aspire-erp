// La serie y el kardex (docs/modulos/garantias.md, sección 4.2): cada movimiento de un SKU con
// serie lleva tantas series como unidades mueve, y el estado y el almacén de cada serie son el
// resumen de esos movimientos. Esta función pura dice qué deja cada movimiento en una serie; la
// usa solo la función de kardex de core (servicio-series.ts). Se apoya en `siguienteEstadoSerie`.
import { ErrorDeNegocio } from "../errores";
import type { TipoMovimiento } from "../inventario/kardex";
import { siguienteEstadoSerie, type EventoSerie, type UbicacionSerie } from "./reglas";

export type TipoAlmacen = "normal" | "transito" | "personalizacion" | "garantia";

/** Los ingresos que crean la serie (la unidad entra por primera vez a la empresa). */
const INGRESOS_NUEVOS: ReadonlySet<TipoMovimiento> = new Set<TipoMovimiento>([
  "inventario_inicial",
  "ingreso_compra",
  "ajuste_ingreso",
  "ingreso_garantia_proveedor",
]);

export function creaSerie(tipo: TipoMovimiento): boolean {
  return INGRESOS_NUEVOS.has(tipo);
}

function noDisponible(serie: string): never {
  throw new ErrorDeNegocio(
    "SERIE_NO_DISPONIBLE",
    `La serie ${serie} no está disponible en este almacén.`,
  );
}

function enEsteAlmacen(serie: string, actual: UbicacionSerie, almacenId: string): void {
  if (actual.almacenId !== almacenId) noDisponible(serie);
}

function aplicar(actual: UbicacionSerie, evento: EventoSerie): UbicacionSerie["estado"] {
  return siguienteEstadoSerie(actual.estado, evento);
}

/**
 * Dónde queda una serie tras un movimiento de kardex en `almacenId` (de tipo `almacenTipo`).
 * - Ingresos nuevos (compra, ajuste, inventario inicial, reposición del proveedor): la serie no
 *   existe y nace `en_stock` (`SERIE_DUPLICADA` si ya existe).
 * - Venta y salida por garantía (la unidad buena de un cambio): `en_stock` en el almacén → `vendida`.
 * - Devolución o anulación (`ingreso_devolucion`) e `ingreso_garantia`: `vendida` → `en_stock`, o
 *   `en_garantia` si entra al almacén de garantía.
 * - Ajuste de salida: `en_stock` o `en_garantia` en el almacén (o `en_transito` en tránsito, el
 *   faltante de una transferencia) → `baja`.
 * - Salida al proveedor: `en_garantia` en el almacén → `devuelta_proveedor`.
 * - Transferencia: la salida del origen deja la serie `en_transito` sin almacén y el ingreso a
 *   tránsito le pone ese almacén; al recibir, la salida de tránsito la deja en camino y el ingreso
 *   al destino la pone `en_stock`. Ambos pasos van en la misma transacción.
 * Cualquier otra combinación es `SERIE_NO_DISPONIBLE`.
 */
export function ubicacionTrasMovimiento(d: {
  serie: string;
  tipo: TipoMovimiento;
  almacenId: string;
  almacenTipo: TipoAlmacen;
  actual: UbicacionSerie | null;
}): UbicacionSerie {
  const { serie, tipo, almacenId, almacenTipo, actual } = d;
  if (creaSerie(tipo)) {
    siguienteEstadoSerie(actual?.estado ?? null, "ingreso");
    if (almacenTipo === "transito" || almacenTipo === "garantia") noDisponible(serie);
    return { estado: "en_stock", almacenId };
  }
  if (!actual) {
    throw new ErrorDeNegocio("SERIE_NO_DISPONIBLE", `La serie ${serie} no está registrada.`);
  }
  switch (tipo) {
    case "salida_venta":
    case "salida_garantia":
      enEsteAlmacen(serie, actual, almacenId);
      return { estado: aplicar(actual, "venta"), almacenId: null };
    case "ingreso_devolucion":
    case "ingreso_garantia":
      if (almacenTipo === "garantia") {
        return { estado: aplicar(actual, "ingreso_garantia"), almacenId };
      }
      if (tipo === "ingreso_garantia") noDisponible(serie);
      return { estado: aplicar(actual, "devolucion"), almacenId };
    case "ajuste_salida":
      enEsteAlmacen(serie, actual, almacenId);
      if (actual.estado === "en_transito") return { estado: "baja", almacenId: null };
      return { estado: aplicar(actual, "ajuste_salida"), almacenId: null };
    case "salida_garantia_proveedor":
      enEsteAlmacen(serie, actual, almacenId);
      return { estado: aplicar(actual, "salida_garantia_proveedor"), almacenId: null };
    case "salida_transferencia":
      enEsteAlmacen(serie, actual, almacenId);
      if (almacenTipo === "transito") {
        if (actual.estado !== "en_transito") noDisponible(serie);
        return { estado: "en_transito", almacenId: null };
      }
      return { estado: aplicar(actual, "envio_transferencia"), almacenId: null };
    case "ingreso_transferencia":
      if (actual.estado !== "en_transito" || actual.almacenId !== null) noDisponible(serie);
      if (almacenTipo === "transito") return { estado: "en_transito", almacenId };
      if (almacenTipo === "garantia") noDisponible(serie);
      return { estado: aplicar(actual, "recepcion_transferencia"), almacenId };
    // Los ingresos que crean serie ya se atendieron arriba.
    case "inventario_inicial":
    case "ingreso_compra":
    case "ajuste_ingreso":
    case "ingreso_garantia_proveedor":
      return noDisponible(serie);
  }
}
