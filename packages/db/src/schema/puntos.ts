import { sql } from "drizzle-orm";
import { check, index, integer, numeric, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { cliente } from "./clientes";
import { crmCampana } from "./crm";
import { dinero, enLista, erp, idPrimario, marcaTiempo } from "./comunes";
import { pedidoWeb } from "./pedido-web";
import { pedidoMensaje } from "./pedidos";
import { usuario } from "./usuarios";
import { devolucion, venta } from "./ventas";

// Programa de puntos (docs/modulos/puntos.md, sección 4; migración 0047, aprobada por Andrés el
// 2026-12-15). El saldo nunca se guarda: es la suma de `puntos_movimiento`.

/** Canal de la inscripción (regla 2). */
export const CANALES_INSCRIPCION_PUNTOS = ["tienda", "chat", "web"] as const;

/** Tipos de movimiento, con su signo fijo (salvo el ajuste). Repite `TipoMovimientoPuntos` de core. */
export const TIPOS_MOVIMIENTO_PUNTOS = [
  "gana",
  "revierte",
  "canjea",
  "devuelve_canje",
  "vence",
  "ajuste",
  "retiro",
  // Regalo de una campaña del CRM (crm.md, S19; migración 0052).
  "regalo",
] as const;

/** Estado del canje (reglas 17 y 18). */
export const ESTADOS_CANJE_PUNTOS = ["pedido", "reservado", "aplicado", "liberado"] as const;

/**
 * Parámetros del programa (regla 26), con historial: nunca se editan; cambiarlos cierra el
 * vigente (`vigente_hasta`) y crea otro. Sin filas, core usa los valores por defecto de la spec.
 */
export const puntosParametro = erp.table(
  "puntos_parametro",
  {
    id: idPrimario(),
    puntosPorSol: integer("puntos_por_sol").notNull(),
    valorPunto: numeric("valor_punto", { precision: 14, scale: 4 }).notNull(),
    minimoCanje: integer("minimo_canje").notNull(),
    multiploCanje: integer("multiplo_canje").notNull(),
    topePorcentaje: integer("tope_porcentaje").notNull(),
    diasDisponible: integer("dias_disponible").notNull(),
    diasVencer: integer("dias_vencer").notNull(),
    diasAviso: integer("dias_aviso").notNull(),
    vigenteDesde: marcaTiempo("vigente_desde").notNull().defaultNow(),
    /** Excluido. Nulo = vigente. */
    vigenteHasta: marcaTiempo("vigente_hasta"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
  },
  (t) => [
    check(
      "puntos_parametro_valores",
      sql`${t.puntosPorSol} > 0 AND ${t.valorPunto} > 0 AND ${t.multiploCanje} > 0
        AND ${t.minimoCanje} > 0 AND ${t.minimoCanje} % ${t.multiploCanje} = 0
        AND ${t.topePorcentaje} BETWEEN 1 AND 100 AND ${t.diasDisponible} >= 0
        AND ${t.diasVencer} > 0 AND ${t.diasAviso} > 0 AND ${t.diasAviso} < ${t.diasVencer}`,
    ),
    // PP-5: el múltiplo de canje vale un múltiplo de S/ 0.10 (el canje se reparte en décimos).
    check(
      "puntos_parametro_multiplo_en_decimos",
      sql`mod(${t.valorPunto} * ${t.multiploCanje} * 10, 1) = 0`,
    ),
    check(
      "puntos_parametro_vigencia_ordenada",
      sql`${t.vigenteHasta} IS NULL OR ${t.vigenteDesde} < ${t.vigenteHasta}`,
    ),
    uniqueIndex("puntos_parametro_uno_vigente")
      .on(sql`(true)`)
      .where(sql`${t.vigenteHasta} IS NULL`),
    index("puntos_parametro_desde").on(t.vigenteDesde),
    index("puntos_parametro_created_by_idx").on(t.createdBy),
  ],
);

/**
 * Una cuenta por cliente inscrito (regla 10); su fila es el candado de los canjes (regla 18).
 * Retirarse la marca `retirado_en`; volver a inscribirse la reabre (PP-2).
 */
export const puntosCuenta = erp.table(
  "puntos_cuenta",
  {
    id: idPrimario(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    /** Versión de los términos aceptados en la última inscripción. */
    terminosVersion: text("terminos_version").notNull(),
    inscritoEn: marcaTiempo("inscrito_en").notNull().defaultNow(),
    /** Nulo si se inscribió el cliente en la web. */
    inscritoPor: uuid("inscrito_por").references(() => usuario.id),
    canal: text("canal", { enum: CANALES_INSCRIPCION_PUNTOS }).notNull(),
    retiradoEn: marcaTiempo("retirado_en"),
    /** Cuándo se encoló el último aviso de vencimiento (regla 24). */
    avisoVencimientoEn: marcaTiempo("aviso_vencimiento_en"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("puntos_cuenta_canal_valido", enLista("canal", CANALES_INSCRIPCION_PUNTOS)),
    check(
      "puntos_cuenta_terminos",
      sql`btrim(${t.terminosVersion}) <> '' AND length(${t.terminosVersion}) <= 40`,
    ),
    check("puntos_cuenta_inscrito_por", sql`(${t.canal} = 'web') = (${t.inscritoPor} IS NULL)`),
    uniqueIndex("puntos_cuenta_cliente").on(t.clienteId),
    index("puntos_cuenta_inscrito_por_idx").on(t.inscritoPor),
  ],
);

/**
 * Un canje: código, reserva y aplicación (reglas 17 y 18). El código se guarda solo como hash.
 * Se reserva para un pedido por chat, un pedido web o una venta de caja; al cobrar queda
 * `aplicado` con su venta.
 */
export const puntosCanje = erp.table(
  "puntos_canje",
  {
    id: idPrimario(),
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => puntosCuenta.id),
    puntos: integer("puntos").notNull(),
    /** Soles al valor vigente al pedir el código. */
    monto: dinero("monto").notNull(),
    estado: text("estado", { enum: ESTADOS_CANJE_PUNTOS }).notNull().default("pedido"),
    codigoHash: text("codigo_hash").notNull(),
    intentos: integer("intentos").notNull().default(0),
    venceCodigoEn: marcaTiempo("vence_codigo_en").notNull(),
    /** Cuándo se confirmó el código (pasó a `reservado`); identifica el canje en un pago tardío. */
    reservadoEn: marcaTiempo("reservado_en"),
    pedidoMensajeId: uuid("pedido_mensaje_id").references(() => pedidoMensaje.id),
    pedidoWebId: uuid("pedido_web_id").references(() => pedidoWeb.id),
    ventaId: uuid("venta_id").references(() => venta.id),
    /** Nulo si lo pidió el cliente en la web. */
    createdBy: uuid("created_by").references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("puntos_canje_estado_valido", enLista("estado", ESTADOS_CANJE_PUNTOS)),
    check("puntos_canje_positivo", sql`${t.puntos} > 0 AND ${t.monto} > 0`),
    check("puntos_canje_intentos", sql`${t.intentos} BETWEEN 0 AND 5`),
    check(
      "puntos_canje_reservado_en",
      sql`${t.estado} = 'pedido' OR ${t.reservadoEn} IS NOT NULL OR ${t.estado} = 'liberado'`,
    ),
    check(
      "puntos_canje_un_destino",
      sql`num_nonnulls(${t.pedidoMensajeId}, ${t.pedidoWebId}) <= 1`,
    ),
    check(
      "puntos_canje_aplicado_con_venta",
      sql`(${t.estado} = 'aplicado') = (${t.ventaId} IS NOT NULL)`,
    ),
    index("puntos_canje_cuenta_estado").on(t.cuentaId, t.estado),
    index("puntos_canje_pedido_mensaje").on(t.pedidoMensajeId),
    index("puntos_canje_pedido_web").on(t.pedidoWebId),
    uniqueIndex("puntos_canje_venta").on(t.ventaId),
    index("puntos_canje_created_by_idx").on(t.createdBy),
  ],
);

/**
 * Cada cambio de puntos (solo se inserta; un trigger rechaza UPDATE y DELETE). El signo lo fija
 * el tipo, salvo el ajuste. `disponible_desde` solo cuenta en lo ganado (regla 9).
 */
export const puntosMovimiento = erp.table(
  "puntos_movimiento",
  {
    id: idPrimario(),
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => puntosCuenta.id),
    tipo: text("tipo", { enum: TIPOS_MOVIMIENTO_PUNTOS }).notNull(),
    puntos: integer("puntos").notNull(),
    disponibleDesde: marcaTiempo("disponible_desde").notNull().defaultNow(),
    ventaId: uuid("venta_id").references(() => venta.id),
    devolucionId: uuid("devolucion_id").references(() => devolucion.id),
    canjeId: uuid("canje_id").references(() => puntosCanje.id),
    /** La campaña del regalo (crm.md, S19). */
    campanaId: uuid("campana_id").references(() => crmCampana.id),
    /** Obligatorio en el ajuste (regla 27). */
    motivo: text("motivo"),
    /** Nulo si lo hizo el sistema (vencimiento, pago web). */
    createdBy: uuid("created_by").references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("puntos_movimiento_tipo_valido", enLista("tipo", TIPOS_MOVIMIENTO_PUNTOS)),
    check(
      "puntos_movimiento_signo",
      sql`CASE ${t.tipo}
        WHEN 'gana' THEN ${t.puntos} > 0
        WHEN 'devuelve_canje' THEN ${t.puntos} > 0
        WHEN 'regalo' THEN ${t.puntos} > 0
        WHEN 'ajuste' THEN ${t.puntos} <> 0
        ELSE ${t.puntos} < 0 END`,
    ),
    check(
      "puntos_movimiento_referencias",
      sql`CASE ${t.tipo}
        WHEN 'gana' THEN ${t.ventaId} IS NOT NULL
        WHEN 'canjea' THEN ${t.ventaId} IS NOT NULL AND ${t.canjeId} IS NOT NULL
        WHEN 'revierte' THEN ${t.ventaId} IS NOT NULL
        WHEN 'devuelve_canje' THEN ${t.ventaId} IS NOT NULL AND ${t.canjeId} IS NOT NULL
        WHEN 'regalo' THEN ${t.campanaId} IS NOT NULL
        ELSE ${t.campanaId} IS NULL END`,
    ),
    check(
      "puntos_movimiento_ajuste_con_motivo",
      sql`(${t.tipo} = 'ajuste') = (${t.motivo} IS NOT NULL)
        AND (${t.motivo} IS NULL OR (btrim(${t.motivo}) <> '' AND length(${t.motivo}) <= 300))`,
    ),
    index("puntos_movimiento_cuenta").on(t.cuentaId, t.createdAt),
    index("puntos_movimiento_venta").on(t.ventaId),
    index("puntos_movimiento_devolucion").on(t.devolucionId),
    index("puntos_movimiento_canje").on(t.canjeId),
    // Un regalo por cuenta y campaña (lanzar dos veces no abona dos veces, CS-25).
    uniqueIndex("puntos_movimiento_regalo_una_vez")
      .on(t.cuentaId, t.campanaId)
      .where(sql`${t.tipo} = 'regalo'`),
    index("puntos_movimiento_created_by_idx").on(t.createdBy),
    // Idempotencia: una venta gana y canjea una sola vez.
    uniqueIndex("puntos_movimiento_gana_una_vez")
      .on(t.ventaId)
      .where(sql`${t.tipo} = 'gana'`),
    uniqueIndex("puntos_movimiento_canjea_una_vez")
      .on(t.ventaId)
      .where(sql`${t.tipo} = 'canjea'`),
  ],
);
