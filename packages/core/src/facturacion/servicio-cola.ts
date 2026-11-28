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
import { colaFacturacion, comprobante } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { contarPorRevisar, puedeVerListaComprobantes } from "./servicio-comprobantes";
import type { MotivoDetencion } from "./servicio-envio";

export interface EstadoCola {
  pausada: boolean;
  /** Por qué se pausó la última vez (se conserva al reanudar). */
  motivo: MotivoDetencion | null;
  comprobanteId: string | null;
  pausadaEn: Date | null;
  reanudadaEn: Date | null;
  reanudadaPor: string | null;
}

const SIN_PAUSA: EstadoCola = {
  pausada: false,
  motivo: null,
  comprobanteId: null,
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
      pausadaEn: colaFacturacion.pausadaEn,
      reanudadaEn: colaFacturacion.reanudadaEn,
      reanudadaPor: colaFacturacion.reanudadaPor,
    })
    .from(colaFacturacion);
  return fila ?? SIN_PAUSA;
}

/**
 * La pausa el worker. Si ya estaba pausada no cambia nada: el primer motivo y la primera hora son
 * los que sirven para revisar. Devuelve si la pausó ahora.
 */
export async function pausarCola(entrada: {
  comprobanteId: string;
  motivo: MotivoDetencion;
}): Promise<boolean> {
  return obtenerDb().transaction(async (tx) => {
    const filas = await tx
      .insert(colaFacturacion)
      .values({
        pausada: true,
        motivo: entrada.motivo,
        comprobanteId: entrada.comprobanteId,
        pausadaEn: sql`now()`,
      })
      .onConflictDoUpdate({
        target: colaFacturacion.unica,
        set: {
          pausada: true,
          motivo: entrada.motivo,
          comprobanteId: entrada.comprobanteId,
          pausadaEn: sql`now()`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`not ${colaFacturacion.pausada}`,
      })
      .returning({ id: colaFacturacion.id });
    const fila = filas[0];
    if (!fila) return false;
    await registrarAuditoria(tx, {
      usuarioId: null,
      accion: "modificar",
      entidad: "cola_facturacion",
      entidadId: fila.id,
      antes: { pausada: false },
      despues: { pausada: true, motivo: entrada.motivo, comprobanteId: entrada.comprobanteId },
    });
    return true;
  });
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
  colaPausada: { motivo: MotivoDetencion; desde: Date; comprobante: string | null } | null;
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
    if (estado.comprobanteId) {
      const [c] = await obtenerDb()
        .select({ serie: comprobante.serie, correlativo: comprobante.correlativo })
        .from(comprobante)
        .where(eq(comprobante.id, estado.comprobanteId));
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
