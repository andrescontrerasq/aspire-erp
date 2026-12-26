import { sql } from "drizzle-orm";
import { boolean, check, index, integer, text, uuid } from "drizzle-orm/pg-core";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { guiaRemision } from "./guias";
import { usuario } from "./usuarios";
import { comprobante } from "./ventas";

// Envíos a SUNAT: la bitácora y la pausa de la cola, comunes a comprobantes y guías. En su propio
// archivo porque dependen de los dos (en `ventas.ts` harían una importación circular).

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

/** Qué se pidió al proveedor: los cuatro métodos de `ProveedorComprobantes` (core). */
export const OPERACIONES_ENVIO_SUNAT = ["emitir", "consultar", "baja", "consultar_baja"] as const;
/** Quién disparó el intento: el cobro en caja (tope de 5 s), el worker o un reintento a mano. */
export const ORIGENES_ENVIO_SUNAT = ["caja", "worker", "manual"] as const;
/**
 * Qué quedó por hacer tras el intento (migración 0021). `nada`: terminado; `reintentar`,
 * `consultar`, `dar_de_baja` y `consultar_baja`: sigue el worker; el resto detiene el envío hasta
 * un reintento manual (lo listan las pantallas y la conciliación lo omite).
 */
export const SIGUIENTES_ENVIO_SUNAT = [
  "nada",
  "reintentar",
  "consultar",
  "dar_de_baja",
  "consultar_baja",
  "corregir",
  "fuera_de_plazo",
  "pausar_cola",
  "intentos_agotados",
  "correlativo_usado",
  "baja_rechazada",
] as const;
/** Los valores de `siguiente` que detienen el envío. */
export const DETENCIONES_ENVIO_SUNAT = [
  "corregir",
  "fuera_de_plazo",
  "pausar_cola",
  "intentos_agotados",
  "correlativo_usado",
  "baja_rechazada",
] as const;
/** Largo máximo del mensaje guardado (revisión del 2026-11-27 en facturacion.md). */
export const MENSAJE_ENVIO_SUNAT_MAX = 500;

/**
 * Bitácora de cada llamada al proveedor PSE (docs/modulos/facturacion.md, secciones 6 y 7). Solo
 * se inserta. Nunca guarda el token ni la ruta; el mensaje puede repetir el nombre o el documento
 * de la cliente, por eso se lee solo con `comprobantes.ver`.
 */
export const envioSunat = erp.table(
  "envio_sunat",
  {
    id: idPrimario(),
    comprobanteId: uuid("comprobante_id").references(() => comprobante.id),
    /** Desde la 0059: un intento es de un comprobante o de una guía, nunca de los dos. */
    guiaRemisionId: uuid("guia_remision_id").references(() => guiaRemision.id),
    operacion: text("operacion", { enum: OPERACIONES_ENVIO_SUNAT }).notNull(),
    origen: text("origen", { enum: ORIGENES_ENVIO_SUNAT }).notNull(),
    /** Número de intento de esta operación para el comprobante, desde 1. */
    intento: integer("intento").notNull(),
    exito: boolean("exito").notNull(),
    /** Código de Nubefact (`23`, `40`…), de SUNAT (`0`, `2335`…) o del fallo (`timeout`, `red`). */
    codigoRespuesta: text("codigo_respuesta"),
    mensaje: text("mensaje"),
    /** Cuánto tardó la llamada: sirve para ver si el tope de 5 s del cobro alcanza. */
    duracionMs: integer("duracion_ms").notNull(),
    siguiente: text("siguiente", { enum: SIGUIENTES_ENVIO_SUNAT }).notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    /** Quién pidió el reintento manual; nulo para la caja y el worker. */
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    check("envio_sunat_operacion_valida", enLista("operacion", OPERACIONES_ENVIO_SUNAT)),
    check("envio_sunat_origen_valido", enLista("origen", ORIGENES_ENVIO_SUNAT)),
    check("envio_sunat_siguiente_valido", enLista("siguiente", SIGUIENTES_ENVIO_SUNAT)),
    check("envio_sunat_intento_positivo", sql`${t.intento} >= 1`),
    check("envio_sunat_duracion_valida", sql`${t.duracionMs} >= 0`),
    check(
      "envio_sunat_mensaje_corto",
      sql`${t.mensaje} IS NULL OR length(${t.mensaje}) <= ${sql.raw(String(MENSAJE_ENVIO_SUNAT_MAX))}`,
    ),
    check(
      "envio_sunat_manual_con_usuario",
      sql`(${t.origen} = 'manual') = (${t.createdBy} IS NOT NULL)`,
    ),
    check(
      "envio_sunat_un_documento",
      sql`num_nonnulls(${t.comprobanteId}, ${t.guiaRemisionId}) = 1`,
    ),
    // La baja de una guía se hace en el portal de SUNAT: por aquí solo se emite y se consulta.
    check(
      "envio_sunat_operacion_de_guia",
      sql`${t.guiaRemisionId} IS NULL OR ${t.operacion} IN ('emitir', 'consultar')`,
    ),
    index("envio_sunat_guia").on(t.guiaRemisionId, t.createdAt),
    index("envio_sunat_comprobante").on(t.comprobanteId, t.createdAt),
    index("envio_sunat_creado_por").on(t.createdBy),
  ],
);

/**
 * Estado de la cola de envío a SUNAT (docs/modulos/facturacion.md, sección 8, punto 5; E2b). Una
 * sola fila, que se crea la primera vez que el worker pausa. El worker la lee en cada revisión:
 * pausada, no envía nada. «Reanudar» es del admin y queda en la auditoría.
 */
export const colaFacturacion = erp.table(
  "cola_facturacion",
  {
    id: idPrimario(),
    /** Siempre `true` y único: impide una segunda fila. */
    unica: boolean("unica").notNull().default(true).unique(),
    pausada: boolean("pausada").notNull(),
    /** Por qué se pausó (hoy solo `pausar_cola`). Se conserva al reanudar. */
    motivo: text("motivo", { enum: DETENCIONES_ENVIO_SUNAT }),
    /** El comprobante cuya respuesta pausó la cola. */
    comprobanteId: uuid("comprobante_id").references(() => comprobante.id),
    /** O la guía de remisión: la cuenta de Nubefact es la misma (migración 0059). */
    guiaRemisionId: uuid("guia_remision_id").references(() => guiaRemision.id),
    pausadaEn: marcaTiempo("pausada_en"),
    reanudadaEn: marcaTiempo("reanudada_en"),
    reanudadaPor: refUsuario("reanudada_por"),
    ...tiempos(),
  },
  (t) => [
    check("cola_facturacion_una_fila", sql`${t.unica}`),
    check(
      "cola_facturacion_motivo_valido",
      sql`${t.motivo} IS NULL OR ${enLista("motivo", DETENCIONES_ENVIO_SUNAT)}`,
    ),
    check(
      "cola_facturacion_pausa_completa",
      sql`NOT ${t.pausada} OR (${t.motivo} IS NOT NULL AND ${t.pausadaEn} IS NOT NULL)`,
    ),
    check(
      "cola_facturacion_reanudada_con_usuario",
      sql`(${t.reanudadaEn} IS NULL) = (${t.reanudadaPor} IS NULL)`,
    ),
    check(
      "cola_facturacion_un_documento",
      sql`num_nonnulls(${t.comprobanteId}, ${t.guiaRemisionId}) <= 1`,
    ),
    index("cola_facturacion_guia").on(t.guiaRemisionId),
    index("cola_facturacion_comprobante").on(t.comprobanteId),
    index("cola_facturacion_reanudada_por").on(t.reanudadaPor),
  ],
);
