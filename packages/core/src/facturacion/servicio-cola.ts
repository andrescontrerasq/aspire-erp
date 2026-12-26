// Cola de envío a SUNAT pausada y avisos del encabezado (docs/modulos/facturacion.md, sección 8,
// puntos 4 y 5; entrega E2b).
//
// - El worker pausa la cola cuando Nubefact rechaza la cuenta o la configuración (`pausar_cola`) y
//   la lee en cada revisión: pausada, no envía nada. La pausa vive en `cola_facturacion` (una
//   sola fila) para que sobreviva a un reinicio.
// - Reanudar: `comprobantes.reanudar` (solo admin). Queda en la auditoría. Al reanudar, los
//   comprobantes detenidos por la cuenta vuelven solos a la cola (ver `detencion.ts`).
//   **Revisión manual.**
// - Avisos: quien ve la lista de comprobantes (admin, contador y la encargada, en su tienda).
import { obtenerDb } from "@aspire/db";
import { colaFacturacion, comprobante, guiaRemision } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { contarPorRevisar, puedeVerListaComprobantes } from "./servicio-comprobantes";
import { pausarColaEn, type CausaPausa } from "./detencion";
import type { MotivoDetencion } from "./servicio-envio";

export interface EstadoCola {
  pausada: boolean;
  /** Por qué se pausó la última vez (se conserva al reanudar). */
  motivo: MotivoDetencion | null;
  comprobanteId: string | null;
  /** O la guía de remisión que la pausó (13.8). */
  guiaRemisionId: string | null;
  pausadaEn: Date | null;
  reanudadaEn: Date | null;
  reanudadaPor: string | null;
}

const SIN_PAUSA: EstadoCola = {
  pausada: false,
  motivo: null,
  comprobanteId: null,
  guiaRemisionId: null,
  pausadaEn: null,
  reanudadaEn: null,
  reanudadaPor: null,
};

/** El estado de la cola. Sin fila (nunca se pausó), no está pausada. */
export async function leerEstadoCola(): Promise<EstadoCola> {
  const [fila] = await obtenerDb()
    .select({
      pausada: colaFacturacion.pausada,
      motivo: colaFacturacion.motivo,
      comprobanteId: colaFacturacion.comprobanteId,
      guiaRemisionId: colaFacturacion.guiaRemisionId,
      pausadaEn: colaFacturacion.pausadaEn,
      reanudadaEn: colaFacturacion.reanudadaEn,
      reanudadaPor: colaFacturacion.reanudadaPor,
    })
    .from(colaFacturacion);
  return fila ?? SIN_PAUSA;
}

/**
 * La pausan el worker, la caja y el reintento manual (revisión 2026-12-23). Si ya estaba pausada no cambia nada: el primer motivo y la primera hora son
 * los que sirven para revisar. Devuelve si la pausó ahora.
 */
export async function pausarCola(entrada: CausaPausa): Promise<boolean> {
  return obtenerDb().transaction((tx) => pausarColaEn(tx, entrada));
}

/**
 * La reanuda el admin. Si no estaba pausada no hace nada. Devuelve si la reanudó.
 * Lanza `ErrorDeNegocio`: `NO_AUTORIZADO`.
 */
export async function reanudarCola(
  actor: Actor,
  opciones: { ip?: string | null },
): Promise<boolean> {
  autorizar(actor, "comprobantes.reanudar");
  return obtenerDb().transaction(async (tx) => {
    const filas = await tx
      .update(colaFacturacion)
      .set({ pausada: false, reanudadaEn: sql`now()`, reanudadaPor: actor.id })
      .where(eq(colaFacturacion.pausada, true))
      .returning({ id: colaFacturacion.id, motivo: colaFacturacion.motivo });
    const fila = filas[0];
    if (!fila) return false;
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "cola_facturacion",
      entidadId: fila.id,
      antes: { pausada: true, motivo: fila.motivo },
      despues: { pausada: false },
      ip: opciones.ip ?? null,
    });
    return true;
  });
}

export interface AvisosFacturacion {
  porRevisar: number;
  /** La cola pausada, o `null` si envía con normalidad. */
  colaPausada: {
    motivo: MotivoDetencion;
    desde: Date;
    /** Número del documento que la pausó: un comprobante o una guía de remisión. */
    comprobante: string | null;
  } | null;
  puedeReanudar: boolean;
}

/** Los avisos del encabezado; `null` para quien no ve la lista de comprobantes. */
export async function avisosFacturacion(
  actor: Actor,
  opciones: { ahora?: Date } = {},
): Promise<AvisosFacturacion | null> {
  if (!puedeVerListaComprobantes(actor)) return null;
  const [porRevisar, estado] = await Promise.all([
    contarPorRevisar(actor, opciones.ahora),
    leerEstadoCola(),
  ]);
  let colaPausada: AvisosFacturacion["colaPausada"] = null;
  if (estado.pausada && estado.motivo && estado.pausadaEn) {
    let numero: string | null = null;
    const { comprobanteId, guiaRemisionId } = estado;
    if (comprobanteId !== null || guiaRemisionId !== null) {
      const db = obtenerDb();
      const [c] =
        comprobanteId !== null
          ? await db
              .select({ serie: comprobante.serie, correlativo: comprobante.correlativo })
              .from(comprobante)
              .where(eq(comprobante.id, comprobanteId))
          : await db
              .select({ serie: guiaRemision.serie, correlativo: guiaRemision.correlativo })
              .from(guiaRemision)
              .where(eq(guiaRemision.id, guiaRemisionId ?? ""));
      if (c) numero = `${c.serie}-${String(c.correlativo)}`;
    }
    colaPausada = { motivo: estado.motivo, desde: estado.pausadaEn, comprobante: numero };
  }
  return {
    porRevisar,
    colaPausada,
    puedeReanudar: localesPermitidos(actor, "comprobantes.reanudar") === "todos",
  };
}
