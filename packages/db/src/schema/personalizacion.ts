import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sku } from "./catalogo";
import { cliente } from "./clientes";
import { proveedor } from "./compras";
import { dinero, enLista, erp, idPrimario, marcaTiempo, numeroLegible, tiempos } from "./comunes";
import { local } from "./organizacion";
import { usuario } from "./usuarios";
import { comprobante, MOTIVOS_DESCUENTO, ORIGENES_PRECIO, venta } from "./ventas";

// docs/modulos/personalizacion.md, sección 7 (migración 0054). Las listas repiten las de
// @aspire/core (personalizacion/reglas.ts); una prueba de core revisa que coincidan.

export const ESTADOS_PERSONALIZACION = [
  "registrado",
  "en_taller",
  "listo",
  "entregado",
  "cancelado",
  "abandonado",
] as const;
export const TIPOS_LINEA_PERSONALIZACION = ["prenda_stock", "prenda_cliente", "servicio"] as const;

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

export const pedidoPersonalizacionNumeroSecuencia = erp.sequence(
  "pedido_personalizacion_numero_seq",
  { startWith: 1 },
);

/** Servicios de personalización con precio fijo (PZ-P5). Se desactivan, no se borran. */
export const personalizacionTarifa = erp.table(
  "personalizacion_tarifa",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull(),
    /** Con IGV, múltiplo de S/ 0.10. */
    precio: dinero("precio").notNull(),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("personalizacion_tarifa_nombre", sql`length(btrim(${t.nombre})) BETWEEN 3 AND 80`),
    check(
      "personalizacion_tarifa_precio",
      sql`${t.precio} > 0 AND ${t.precio} * 10 = trunc(${t.precio} * 10)`,
    ),
    uniqueIndex("personalizacion_tarifa_nombre_unico").on(sql`lower(btrim(${t.nombre}))`),
  ],
);

/**
 * Pedido de personalización. Se guarda al cobrar el adelanto (sección 4): nace `registrado` con
 * su venta de anticipo. Los cambios de estado quedan en `pedido_personalizacion_evento`.
 */
export const pedidoPersonalizacion = erp.table(
  "pedido_personalizacion",
  {
    id: idPrimario(),
    numero: numeroLegible("PZ", "pedido_personalizacion_numero_seq"),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    estado: text("estado", { enum: ESTADOS_PERSONALIZACION }).notNull().default("registrado"),
    /** Día en Lima. */
    fechaPrometida: date("fecha_prometida").notNull(),
    atendioId: refUsuario("atendio_id").notNull(),
    /** Total del pedido con IGV (la suma de sus líneas). */
    total: dinero("total").notNull(),
    adelanto: dinero("adelanto").notNull(),
    ventaAnticipoId: uuid("venta_anticipo_id")
      .notNull()
      .references(() => venta.id),
    tallerId: uuid("taller_id").references(() => proveedor.id),
    enviadoEn: marcaTiempo("enviado_en"),
    /** Lo que cobró el taller (con IGV si dio factura) y el costo sin IGV que va al margen. */
    costoSublimadoMonto: dinero("costo_sublimado_monto"),
    costoConFactura: boolean("costo_con_factura"),
    costoSublimado: dinero("costo_sublimado"),
    tallerComprobante: text("taller_comprobante"),
    listoEn: marcaTiempo("listo_en"),
    ventaFinalId: uuid("venta_final_id").references(() => venta.id),
    entregadoEn: marcaTiempo("entregado_en"),
    notaCreditoId: uuid("nota_credito_id").references(() => comprobante.id),
    cerradoEn: marcaTiempo("cerrado_en"),
    cerradoPor: refUsuario("cerrado_por"),
    motivoCierre: text("motivo_cierre"),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("pedido_personalizacion_estado_valido", enLista("estado", ESTADOS_PERSONALIZACION)),
    check(
      "pedido_personalizacion_montos",
      sql`${t.total} > 0 AND ${t.adelanto} > 0 AND ${t.adelanto} <= ${t.total}
        AND ${t.adelanto} * 2 >= ${t.total}`,
    ),
    check(
      "pedido_personalizacion_costo",
      sql`(${t.costoSublimado} IS NULL) = (${t.costoSublimadoMonto} IS NULL)
        AND (${t.costoSublimado} IS NULL) = (${t.costoConFactura} IS NULL)
        AND (${t.costoSublimado} IS NULL OR (${t.costoSublimado} >= 0 AND ${t.costoSublimadoMonto} >= 0))`,
    ),
    check(
      "pedido_personalizacion_en_taller",
      sql`${t.estado} IN ('registrado', 'cancelado')
        OR (${t.tallerId} IS NOT NULL AND ${t.enviadoEn} IS NOT NULL)`,
    ),
    check(
      "pedido_personalizacion_listo",
      sql`${t.estado} NOT IN ('listo', 'entregado', 'abandonado')
        OR (${t.costoSublimado} IS NOT NULL AND ${t.listoEn} IS NOT NULL)`,
    ),
    check(
      "pedido_personalizacion_entregado",
      sql`(${t.estado} = 'entregado') = (${t.ventaFinalId} IS NOT NULL)
        AND (${t.estado} = 'entregado') = (${t.entregadoEn} IS NOT NULL)`,
    ),
    check(
      "pedido_personalizacion_cierre",
      sql`(${t.estado} IN ('cancelado', 'abandonado')) = (${t.cerradoEn} IS NOT NULL)
        AND (${t.cerradoEn} IS NULL) = (${t.cerradoPor} IS NULL)
        AND (${t.cerradoEn} IS NULL OR btrim(coalesce(${t.motivoCierre}, '')) <> '')`,
    ),
    uniqueIndex("pedido_personalizacion_anticipo_unico").on(t.ventaAnticipoId),
    uniqueIndex("pedido_personalizacion_final_unica")
      .on(t.ventaFinalId)
      .where(sql`${t.ventaFinalId} IS NOT NULL`),
    index("pedido_personalizacion_local_estado").on(t.localId, t.estado),
    index("pedido_personalizacion_cliente").on(t.clienteId),
    index("pedido_personalizacion_taller").on(t.tallerId),
  ],
);

/** Líneas del pedido: no cambian después de registrar (salvo el detalle de texto). */
export const pedidoPersonalizacionLinea = erp.table(
  "pedido_personalizacion_linea",
  {
    id: idPrimario(),
    pedidoId: uuid("pedido_id")
      .notNull()
      .references(() => pedidoPersonalizacion.id),
    orden: integer("orden").notNull(),
    tipo: text("tipo", { enum: TIPOS_LINEA_PERSONALIZACION }).notNull(),
    skuId: uuid("sku_id").references(() => sku.id),
    tarifaId: uuid("tarifa_id").references(() => personalizacionTarifa.id),
    /** La prenda que trae la clienta. */
    descripcion: text("descripcion"),
    cantidad: integer("cantidad").notNull(),
    precioLista: dinero("precio_lista"),
    /** De dónde salió el precio (la venta final lo copia). La prenda de la clienta no tiene. */
    origenPrecio: text("origen_precio", { enum: ORIGENES_PRECIO }),
    precioUnitario: dinero("precio_unitario"),
    descuento: dinero("descuento").notNull().default("0"),
    descuentoMotivo: text("descuento_motivo", { enum: MOTIVOS_DESCUENTO }),
    descuentoMotivoTexto: text("descuento_motivo_texto"),
    descuentoAutorizadoPor: refUsuario("descuento_autorizado_por"),
    /** Con IGV. La prenda de la clienta no se cobra: total 0. */
    total: dinero("total").notNull(),
    /** Nombres y números («10 RIVERA, 7 SOTO…»). */
    detalle: text("detalle"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("pedido_personalizacion_linea_tipo_valido", enLista("tipo", TIPOS_LINEA_PERSONALIZACION)),
    check(
      "pedido_personalizacion_linea_segun_tipo",
      sql`CASE ${t.tipo}
        WHEN 'prenda_stock' THEN ${t.skuId} IS NOT NULL AND ${t.tarifaId} IS NULL
          AND ${t.descripcion} IS NULL AND ${t.precioUnitario} > 0 AND ${t.total} > 0
          AND ${t.precioLista} > 0 AND ${t.origenPrecio} IS NOT NULL
        WHEN 'prenda_cliente' THEN ${t.skuId} IS NULL AND ${t.tarifaId} IS NULL
          AND btrim(coalesce(${t.descripcion}, '')) <> '' AND ${t.precioUnitario} IS NULL
          AND ${t.precioLista} IS NULL AND ${t.origenPrecio} IS NULL
          AND ${t.total} = 0 AND ${t.descuento} = 0
        ELSE ${t.skuId} IS NULL AND ${t.tarifaId} IS NOT NULL AND ${t.descripcion} IS NULL
          AND ${t.precioUnitario} > 0 AND ${t.total} > 0
          AND ${t.precioLista} > 0 AND ${t.origenPrecio} = 'base' END`,
    ),
    check("pedido_personalizacion_linea_cantidad", sql`${t.cantidad} BETWEEN 1 AND 9999`),
    check(
      "pedido_personalizacion_linea_origen_valido",
      sql`${t.origenPrecio} IS NULL OR ${enLista("origen_precio", ORIGENES_PRECIO)}`,
    ),
    check(
      "pedido_personalizacion_linea_descuento",
      sql`${t.descuento} >= 0 AND (${t.descuento} > 0) = (${t.descuentoMotivo} IS NOT NULL)`,
    ),
    check(
      "pedido_personalizacion_linea_detalle",
      sql`${t.detalle} IS NULL OR length(${t.detalle}) <= 2000`,
    ),
    uniqueIndex("pedido_personalizacion_linea_orden").on(t.pedidoId, t.orden),
  ],
);

export const ACCIONES_EVENTO_PERSONALIZACION = [
  "registrar",
  "enviar",
  "recibir",
  "rehacer",
  "entregar",
  "cancelar",
  "abandonar",
  "corregir_costo",
  "corregir_detalle",
] as const;

/** Historial del pedido (solo se inserta): de aquí salen los tiempos de taller y de recojo. */
export const pedidoPersonalizacionEvento = erp.table(
  "pedido_personalizacion_evento",
  {
    id: idPrimario(),
    pedidoId: uuid("pedido_id")
      .notNull()
      .references(() => pedidoPersonalizacion.id),
    accion: text("accion", { enum: ACCIONES_EVENTO_PERSONALIZACION }).notNull(),
    estadoAnterior: text("estado_anterior", { enum: ESTADOS_PERSONALIZACION }),
    estadoNuevo: text("estado_nuevo", { enum: ESTADOS_PERSONALIZACION }).notNull(),
    motivo: text("motivo"),
    usuarioId: refUsuario("usuario_id").notNull(),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
  },
  (t) => [
    check(
      "pedido_personalizacion_evento_accion_valida",
      enLista("accion", ACCIONES_EVENTO_PERSONALIZACION),
    ),
    index("pedido_personalizacion_evento_pedido").on(t.pedidoId, t.fecha),
  ],
);
