import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { AFECTACIONES_IGV, sku } from "./catalogo";
import { cliente } from "./clientes";
import { cupon } from "./cupones";
import {
  costo,
  dinero,
  enLista,
  erp,
  idPrimario,
  marcaTiempo,
  numeroLegible,
  tiempos,
} from "./comunes";
import { almacen, local } from "./organizacion";
import { usuario } from "./usuarios";
import {
  aprobacion,
  MOTIVOS_DESCUENTO,
  ORIGENES_PRECIO,
  TIPOS_COMPROBANTE_VENTA,
  venta,
} from "./ventas";

// docs/modulos/pedidos-mensaje.md, sección 11. Las listas repiten las de @aspire/core (pedidos).

export const CANALES_PEDIDO = ["whatsapp", "instagram", "telefono"] as const;
export const ESTADOS_PEDIDO = [
  "nuevo",
  "esperando_pago",
  "pagado",
  "despachado",
  "vencido",
  "cancelado",
] as const;
export const ENTREGAS_PEDIDO = ["despacho", "recojo"] as const;
export const MEDIOS_PAGO_PEDIDO = ["yape", "plin"] as const;
export const CONFIRMACIONES_PAGO = ["manual", "automatico"] as const;
export const ORIGENES_RESERVA = ["pedido_mensaje", "pedido_web"] as const;
export const ESTADOS_RESERVA = ["activa", "consumida", "vencida", "liberada"] as const;

export const pedidoMensajeNumeroSecuencia = erp.sequence("pedido_mensaje_numero_seq", {
  startWith: 1,
});

const creadoPor = () =>
  uuid("created_by")
    .notNull()
    .references(() => usuario.id);
const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);
const lleno = (columna: string) => sql.raw(`btrim(coalesce(${columna}, '')) <> ''`);

/**
 * Pedido armado por WhatsApp, Instagram o teléfono. El total no se guarda: sale de sus líneas y
 * del costo de envío. Un pedido `pagado` o `despachado` no se edita (salvo el despacho) ni se borra.
 */
export const pedidoMensaje = erp.table(
  "pedido_mensaje",
  {
    id: idPrimario(),
    numero: numeroLegible("PM", "pedido_mensaje_numero_seq"),
    canal: text("canal", { enum: CANALES_PEDIDO }).notNull(),
    estado: text("estado", { enum: ESTADOS_PEDIDO }).notNull().default("nuevo"),
    /** Obligatorio desde que pasa a `esperando_pago`. */
    clienteId: uuid("cliente_id").references(() => cliente.id),
    tipoComprobante: char("tipo_comprobante", {
      length: 2,
      enum: TIPOS_COMPROBANTE_VENTA,
    }).notNull(),
    entrega: text("entrega", { enum: ENTREGAS_PEDIDO }).notNull(),
    /** Solo en `recojo`: el local donde la cliente lo recoge. */
    localRecojoId: uuid("local_recojo_id").references(() => local.id),
    /** Un solo almacén de origen por pedido (todas sus líneas). */
    almacenOrigenId: uuid("almacen_origen_id")
      .notNull()
      .references(() => almacen.id),
    nombre: text("nombre").notNull(),
    telefono: text("telefono").notNull(),
    direccion: text("direccion"),
    distrito: text("distrito"),
    /** Con IGV incluido; 0 si es recojo. */
    costoEnvio: dinero("costo_envio").notNull().default("0"),
    /** El cupón del pedido (uno por pedido, cupones.md CU-55). */
    cuponId: uuid("cupon_id").references((): AnyPgColumn => cupon.id),
    /** Descuento del envío por un cupón de envío gratis: todo el costo (cupones.md CU-11). */
    descuentoEnvio: dinero("descuento_envio").notNull().default("0"),
    courier: text("courier"),
    guiaCourier: text("guia_courier"),
    atendidoPor: uuid("atendido_por")
      .notNull()
      .references(() => usuario.id),
    ventaId: uuid("venta_id").references(() => venta.id),
    enviadoAPagoEn: marcaTiempo("enviado_a_pago_en"),
    venceEn: marcaTiempo("vence_en"),
    motivoCancelacion: text("motivo_cancelacion"),
    despachadoPor: refUsuario("despachado_por"),
    despachadoEn: marcaTiempo("despachado_en"),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("pedido_canal_valido", enLista("canal", CANALES_PEDIDO)),
    check("pedido_estado_valido", enLista("estado", ESTADOS_PEDIDO)),
    check("pedido_entrega_valida", enLista("entrega", ENTREGAS_PEDIDO)),
    check("pedido_tipo_comprobante_valido", enLista("tipo_comprobante", TIPOS_COMPROBANTE_VENTA)),
    check("pedido_datos_contacto", sql`btrim(${t.nombre}) <> '' AND btrim(${t.telefono}) <> ''`),
    check("pedido_envio_no_negativo", sql`${t.costoEnvio} >= 0`),
    check(
      "pedido_descuento_envio_por_cupon",
      sql`${t.descuentoEnvio} = 0 OR (${t.cuponId} IS NOT NULL AND ${t.descuentoEnvio} = ${t.costoEnvio})`,
    ),
    // Despacho: dirección y distrito, sin local. Recojo: local y sin envío.
    check(
      "pedido_entrega_segun_tipo",
      sql`CASE ${t.entrega}
        WHEN 'despacho' THEN ${lleno("direccion")} AND ${lleno("distrito")}
          AND ${t.localRecojoId} IS NULL
        ELSE ${t.localRecojoId} IS NOT NULL AND ${t.costoEnvio} = 0
      END`,
    ),
    check(
      "pedido_cliente_desde_pago",
      sql`${t.estado} IN ('nuevo', 'cancelado') OR ${t.clienteId} IS NOT NULL`,
    ),
    check(
      "pedido_reserva_completa",
      sql`${t.estado} NOT IN ('esperando_pago', 'pagado', 'despachado', 'vencido')
        OR (${t.enviadoAPagoEn} IS NOT NULL AND ${t.venceEn} IS NOT NULL)`,
    ),
    check("pedido_vence_despues", sql`${t.venceEn} IS NULL OR ${t.venceEn} > ${t.enviadoAPagoEn}`),
    check(
      "pedido_venta_si_pagado",
      // Un pedido cancelado después de pagarse conserva su venta (y su nota de crédito).
      sql`(${t.estado} IN ('pagado', 'despachado')) = (${t.ventaId} IS NOT NULL) OR ${t.estado} = 'cancelado'`,
    ),
    check(
      "pedido_cancelacion_con_motivo",
      sql`(${t.estado} = 'cancelado') = (${lleno("motivo_cancelacion")})`,
    ),
    check(
      "pedido_despacho_completo",
      sql`(${t.estado} = 'despachado') = (${t.despachadoPor} IS NOT NULL)
        AND (${t.estado} = 'despachado') = (${t.despachadoEn} IS NOT NULL)
        AND (${t.estado} <> 'despachado' OR ${t.entrega} = 'recojo'
          OR (${lleno("courier")} AND ${lleno("guia_courier")}))`,
    ),
    index("pedido_estado_vence").on(t.estado, t.venceEn),
    index("pedido_atendido_por").on(t.atendidoPor),
    index("pedido_cliente").on(t.clienteId),
    index("pedido_almacen_origen").on(t.almacenOrigenId),
    index("pedido_local_recojo").on(t.localRecojoId),
    index("pedido_venta").on(t.ventaId),
    index("pedido_created_by").on(t.createdBy),
    index("pedido_despachado_por").on(t.despachadoPor),
  ],
);

/** Línea del pedido. Solo se arma o cambia mientras el pedido está `nuevo` (un trigger lo exige). */
export const pedidoMensajeLinea = erp.table(
  "pedido_mensaje_linea",
  {
    id: idPrimario(),
    pedidoId: uuid("pedido_id")
      .notNull()
      .references(() => pedidoMensaje.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    precioLista: dinero("precio_lista").notNull(),
    origenPrecio: text("origen_precio", { enum: ORIGENES_PRECIO }).notNull(),
    precioUnitario: dinero("precio_unitario").notNull(),
    descuento: dinero("descuento").notNull().default("0"),
    descuentoMotivo: text("descuento_motivo", { enum: MOTIVOS_DESCUENTO }),
    descuentoMotivoTexto: text("descuento_motivo_texto"),
    descuentoAutorizadoPor: refUsuario("descuento_autorizado_por"),
    /** El cupón que dio el descuento (motivo `cupon`). */
    cuponId: uuid("cupon_id").references((): AnyPgColumn => cupon.id),
    /** Aprobación de la encargada cuando el descuento pasa el tope; bloquea el envío a pago. */
    aprobacionId: uuid("aprobacion_id").references(() => aprobacion.id),
    afectacionIgv: char("afectacion_igv", { length: 2, enum: AFECTACIONES_IGV })
      .notNull()
      .default("10"),
    valorUnitario: costo("valor_unitario").notNull(),
    baseImponible: dinero("base_imponible").notNull(),
    igv: dinero("igv").notNull(),
    total: dinero("total").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("pedido_linea_un_sku").on(t.pedidoId, t.skuId),
    check("pedido_linea_cantidad_positiva", sql`${t.cantidad} > 0`),
    check("pedido_linea_origen_valido", enLista("origen_precio", ORIGENES_PRECIO)),
    check(
      "pedido_linea_motivo_valido",
      sql`${t.descuentoMotivo} IS NULL OR ${enLista("descuento_motivo", MOTIVOS_DESCUENTO)}`,
    ),
    check("pedido_linea_afectacion_valida", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check("pedido_linea_precios_positivos", sql`${t.precioLista} > 0 AND ${t.precioUnitario} > 0`),
    check("pedido_linea_descuento_no_negativo", sql`${t.descuento} >= 0`),
    check(
      "pedido_linea_descuento_con_motivo",
      sql`(${t.descuento} > 0) = (${t.descuentoMotivo} IS NOT NULL)`,
    ),
    check(
      "pedido_linea_motivo_otro_con_texto",
      sql`${t.descuentoMotivo} IS DISTINCT FROM 'otro' OR ${lleno("descuento_motivo_texto")}`,
    ),
    check(
      "pedido_linea_cupon_con_motivo",
      sql`(${t.cuponId} IS NOT NULL) = (${t.descuentoMotivo} IS NOT DISTINCT FROM 'cupon')`,
    ),
    check("pedido_linea_total_positivo", sql`${t.total} > 0`),
    check("pedido_linea_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    index("pedido_linea_sku").on(t.skuId),
    index("pedido_linea_descuento_autorizado_por").on(t.descuentoAutorizadoPor),
    index("pedido_linea_aprobacion").on(t.aprobacionId),
    index("pedido_linea_cupon").on(t.cuponId),
  ],
);

/** Pago confirmado del pedido. Una fila por pedido; el número de operación no se repite. */
export const pedidoMensajePago = erp.table(
  "pedido_mensaje_pago",
  {
    id: idPrimario(),
    pedidoId: uuid("pedido_id")
      .notNull()
      .unique()
      .references(() => pedidoMensaje.id),
    medio: text("medio", { enum: MEDIOS_PAGO_PEDIDO }).notNull(),
    numeroOperacion: text("numero_operacion").notNull().unique(),
    monto: dinero("monto").notNull(),
    pagadoEn: marcaTiempo("pagado_en").notNull(),
    confirmacion: text("confirmacion", { enum: CONFIRMACIONES_PAGO }).notNull().default("manual"),
    /** Nulo solo si la confirmó la pasarela (`automatico`). */
    confirmadoPor: refUsuario("confirmado_por"),
    confirmadoEn: marcaTiempo("confirmado_en").notNull().defaultNow(),
  },
  (t) => [
    check("pedido_pago_medio_valido", enLista("medio", MEDIOS_PAGO_PEDIDO)),
    check("pedido_pago_confirmacion_valida", enLista("confirmacion", CONFIRMACIONES_PAGO)),
    check("pedido_pago_monto_positivo", sql`${t.monto} > 0`),
    check("pedido_pago_operacion_no_vacia", sql`btrim(${t.numeroOperacion}) <> ''`),
    check(
      "pedido_pago_confirma_usuario",
      sql`(${t.confirmacion} = 'manual') = (${t.confirmadoPor} IS NOT NULL)`,
    ),
    index("pedido_pago_confirmado_por").on(t.confirmadoPor),
  ],
);

/** Cada cambio de estado, con quién y cuándo (de ahí salen los tiempos). Solo se inserta. */
export const pedidoMensajeEstado = erp.table(
  "pedido_mensaje_estado",
  {
    id: idPrimario(),
    pedidoId: uuid("pedido_id")
      .notNull()
      .references(() => pedidoMensaje.id),
    estado: text("estado", { enum: ESTADOS_PEDIDO }).notNull(),
    /** Nulo cuando lo hizo el sistema (la tarea que vence las reservas). */
    usuarioId: refUsuario("usuario_id"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("pedido_estado_hist_valido", enLista("estado", ESTADOS_PEDIDO)),
    index("pedido_estado_hist_pedido").on(t.pedidoId, t.createdAt),
    index("pedido_estado_hist_usuario").on(t.usuarioId),
  ],
);

/**
 * Stock apartado para un pedido (compartida con la tienda web, W5). No mueve el kardex ni la
 * existencia: disponible = existencia − reservas activas con `vence_en` en el futuro. Nunca se borra.
 */
export const reservaStock = erp.table(
  "reserva_stock",
  {
    id: idPrimario(),
    origen: text("origen", { enum: ORIGENES_RESERVA }).notNull(),
    /** Id del pedido de su origen (sin clave foránea: depende del origen). */
    origenId: uuid("origen_id").notNull(),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    cantidad: integer("cantidad").notNull(),
    estado: text("estado", { enum: ESTADOS_RESERVA }).notNull().default("activa"),
    venceEn: marcaTiempo("vence_en").notNull(),
    ...tiempos(),
  },
  (t) => [
    check("reserva_origen_valido", enLista("origen", ORIGENES_RESERVA)),
    check("reserva_estado_valido", enLista("estado", ESTADOS_RESERVA)),
    check("reserva_cantidad_positiva", sql`${t.cantidad} > 0`),
    uniqueIndex("reserva_una_activa_por_sku")
      .on(t.origen, t.origenId, t.skuId)
      .where(sql`${t.estado} = 'activa'`),
    index("reserva_almacen_sku").on(t.almacenId, t.skuId),
    index("reserva_origen").on(t.origen, t.origenId),
    index("reserva_sku").on(t.skuId),
    index("reserva_vence")
      .on(t.venceEn)
      .where(sql`${t.estado} = 'activa'`),
  ],
);
