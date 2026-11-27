// Qué se hace con los comprobantes de ventas anuladas (facturacion.md, sección 6).
import type { EstadoSunat, FechaLima } from "./tipos";

export interface ComprobantePorBaja {
  id: string;
  tipo: "01" | "03";
  serie: string;
  fechaEmision: FechaLima;
  estadoSunat: EstadoSunat;
  porDarDeBaja: boolean;
}

export interface LoteBaja {
  fechaEmision: FechaLima;
  ids: string[];
}

export interface PlanDeBajas {
  /** Boletas, agrupadas por su fecha de emisión (un resumen diario por fecha). */
  resumenDiario: LoteBaja[];
  /** Facturas, agrupadas por su fecha de emisión. */
  comunicacionBaja: LoteBaja[];
  /** Fuera de plazo o de un mes anterior: se corrige con nota de crédito. */
  conNotaCredito: string[];
  /** Todavía `pendiente` o `enviado`: se espera la respuesta de SUNAT. */
  esperando: string[];
  /** Rechazados o ya de baja: no hay nada que informar. */
  noRequiere: string[];
}

const MS_POR_DIA = 86_400_000;

/** Días de calendario entre dos fechas `AAAA-MM-DD` (sin horas: no depende de la zona). */
function diasEntre(desde: FechaLima, hasta: FechaLima): number {
  return (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / MS_POR_DIA;
}

/** Agrupa por fecha, de la más antigua a la más nueva; dentro de una fecha, en el orden recibido. */
function lotesPorFecha(comprobantes: readonly ComprobantePorBaja[]): LoteBaja[] {
  const porFecha = new Map<FechaLima, string[]>();
  for (const c of comprobantes) {
    const ids = porFecha.get(c.fechaEmision) ?? [];
    ids.push(c.id);
    porFecha.set(c.fechaEmision, ids);
  }
  return [...porFecha.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fechaEmision, ids]) => ({ fechaEmision, ids }));
}

/**
 * Reparte los comprobantes por dar de baja. `diasPlazoBaja` es el plazo vigente (pregunta 2 de
 * la spec); `hoy` es la fecha en Lima.
 */
export function planDeBajas(
  comprobantes: readonly ComprobantePorBaja[],
  opciones: { hoy: FechaLima; diasPlazoBaja: number },
): PlanDeBajas {
  const boletas: ComprobantePorBaja[] = [];
  const facturas: ComprobantePorBaja[] = [];
  const plan: PlanDeBajas = {
    resumenDiario: [],
    comunicacionBaja: [],
    conNotaCredito: [],
    esperando: [],
    noRequiere: [],
  };

  for (const c of comprobantes) {
    if (!c.porDarDeBaja) continue;
    switch (c.estadoSunat) {
      case "pendiente":
      case "enviado":
        plan.esperando.push(c.id);
        continue;
      case "rechazado":
      case "de_baja":
        plan.noRequiere.push(c.id);
        continue;
      case "aceptado":
      case "observado":
        break;
    }
    const deMesAnterior = c.fechaEmision.slice(0, 7) < opciones.hoy.slice(0, 7);
    if (deMesAnterior || diasEntre(c.fechaEmision, opciones.hoy) > opciones.diasPlazoBaja) {
      plan.conNotaCredito.push(c.id);
    } else if (c.tipo === "03") {
      boletas.push(c);
    } else {
      facturas.push(c);
    }
  }

  plan.resumenDiario = lotesPorFecha(boletas);
  plan.comunicacionBaja = lotesPorFecha(facturas);
  return plan;
}
