import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { categoria, marca } from "./catalogo";
import { cliente } from "./clientes";
import { dinero, enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { pedidoWeb } from "./pedido-web";
import { pedidoMensaje } from "./pedidos";
import { usuario } from "./usuarios";
import { venta } from "./ventas";

// docs/modulos/cupones.md, sección 6 (migración 0035). Las listas repiten las de
// @aspire/core (cupones); una prueba de core comprueba que coincidan.

export const TIPOS_CUPON = ["porcentaje", "monto_fijo", "envio_gratis"] as const;
export const ALCANCES_CUPON = ["pedido", "categoria", "marca"] as const;
export const ESTADOS_CUPON = ["activo", "por_aprobar", "desactivado"] as const;
export const CANALES_CUPON = ["web", "tienda", "chat"] as const;
export const ESTADOS_USO_CUPON = ["reservado", "consumido", "liberado"] as const;

/** Un cupón. No se borra: se desactiva. Cada alta, cambio y aprobación va a la auditoría. */
export const cupon = erp.table(
  "cupon",
  {
    id: idPrimario(),
    /** En mayúsculas: el código no distingue mayúsculas (cupones.md CU-40). */
    codigo: text("codigo").notNull(),
    /** Uso interno. */
    descripcion: text("descripcion").notNull().default(""),
    tipo: text("tipo", { enum: TIPOS_CUPON }).notNull(),
    /** Porcentaje (10.00 = 10 %) o soles; nulo en envío gratis. */
    valor: dinero("valor"),
    alcance: text("alcance", { enum: ALCANCES_CUPON }).notNull(),
    categoriaId: uuid("categoria_id").references(() => categoria.id),
    marcaId: uuid("marca_id").references(() => marca.id),
    canalWeb: boolean("canal_web").notNull(),
    canalTienda: boolean("canal_tienda").notNull(),
    canalChat: boolean("canal_chat").notNull(),
    vigenteDesde: marcaTiempo("vigente_desde"),
    /** Exclusivo: «hasta el 31 de enero» se guarda como el 1 de febrero a las 00:00 en Lima. */
    vigenteHasta: marcaTiempo("vigente_hasta"),
    usosMaximos: integer("usos_maximos"),
    usosPorDocumento: integer("usos_por_documento"),
    compraMinima: dinero("compra_minima"),
    topeDescuento: dinero("tope_descuento"),
    estado: text("estado", { enum: ESTADOS_CUPON }).notNull(),
    /** El `admin` que aceptó que deje productos bajo costo (tienda.md 9.3). */
    aprobadoBajoCostoPor: uuid("aprobado_bajo_costo_por").references(() => usuario.id),
    aprobadoBajoCostoEn: marcaTiempo("aprobado_bajo_costo_en"),
    ...tiempos(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
  },
  (t) => [
    uniqueIndex("cupon_codigo_unico").on(t.codigo),
    check("cupon_codigo_formato", sql`${t.codigo} ~ '^[A-Z0-9-]{3,30}$'`),
    check("cupon_tipo_valido", enLista("tipo", TIPOS_CUPON)),
    check("cupon_alcance_valido", enLista("alcance", ALCANCES_CUPON)),
    check("cupon_estado_valido", enLista("estado", ESTADOS_CUPON)),
    check(
      "cupon_valor_segun_tipo",
      sql`CASE ${t.tipo}
        WHEN 'porcentaje' THEN ${t.valor} > 0 AND ${t.valor} < 100
        WHEN 'monto_fijo' THEN ${t.valor} > 0
        ELSE ${t.valor} IS NULL END`,
    ),
    check(
      "cupon_alcance_coherente",
      sql`(${t.alcance} = 'categoria') = (${t.categoriaId} IS NOT NULL)
        AND (${t.alcance} = 'marca') = (${t.marcaId} IS NOT NULL)`,
    ),
    check("cupon_algun_canal", sql`${t.canalWeb} OR ${t.canalTienda} OR ${t.canalChat}`),
    check("cupon_envio_gratis_sin_caja", sql`${t.tipo} <> 'envio_gratis' OR NOT ${t.canalTienda}`),
    check(
      "cupon_vigencia_ordenada",
      sql`${t.vigenteDesde} IS NULL OR ${t.vigenteHasta} IS NULL OR ${t.vigenteDesde} < ${t.vigenteHasta}`,
    ),
    check(
      "cupon_usos_positivos",
      sql`(${t.usosMaximos} IS NULL OR ${t.usosMaximos} > 0)
        AND (${t.usosPorDocumento} IS NULL OR ${t.usosPorDocumento} > 0)`,
    ),
    check(
      "cupon_limites_positivos",
      sql`(${t.compraMinima} IS NULL OR ${t.compraMinima} > 0)
        AND (${t.topeDescuento} IS NULL OR ${t.topeDescuento} > 0)`,
    ),
    check(
      "cupon_tope_solo_porcentaje",
      sql`${t.topeDescuento} IS NULL OR ${t.tipo} = 'porcentaje'`,
    ),
    check(
      "cupon_aprobacion_completa",
      sql`(${t.aprobadoBajoCostoPor} IS NULL) = (${t.aprobadoBajoCostoEn} IS NULL)`,
    ),
    index("cupon_categoria").on(t.categoriaId),
    index("cupon_marca").on(t.marcaId),
  ],
);

/**
 * Un uso del cupón, de cualquier canal. Los límites (totales y por documento) se cuentan en la
 * transacción con un candado sobre la fila del cupón (`SELECT … FOR UPDATE`, ADR 0010).
 */
export const cuponUso = erp.table(
  "cupon_uso",
  {
    id: idPrimario(),
    cuponId: uuid("cupon_id")
      .notNull()
      .references(() => cupon.id),
    canal: text("canal", { enum: CANALES_CUPON }).notNull(),
    /** Catálogo SUNAT 06. Nulos solo si el cupón no limita por documento y es «VARIOS» (P8). */
    tipoDocumento: text("tipo_documento"),
    numeroDocumento: text("numero_documento"),
    clienteId: uuid("cliente_id").references(() => cliente.id),
    ventaId: uuid("venta_id").references(() => venta.id),
    pedidoMensajeId: uuid("pedido_mensaje_id").references(() => pedidoMensaje.id),
    /** El pedido web que reservó el uso (pedido-web.md, migración 0039). */
    pedidoWebId: uuid("pedido_web_id").references((): AnyPgColumn => pedidoWeb.id),
    estado: text("estado", { enum: ESTADOS_USO_CUPON }).notNull(),
    /** Obligatorio si está reservado: el uso vence con la reserva del pedido. */
    venceEn: marcaTiempo("vence_en"),
    consumidoEn: marcaTiempo("consumido_en"),
    liberadoEn: marcaTiempo("liberado_en"),
    /** Lo que costó este uso, con IGV (para el reporte del cupón). */
    descuentoTotal: dinero("descuento_total").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: uuid("created_by").references(() => usuario.id),
  },
  (t) => [
    check("cupon_uso_canal_valido", enLista("canal", CANALES_CUPON)),
    check("cupon_uso_estado_valido", enLista("estado", ESTADOS_USO_CUPON)),
    check(
      "cupon_uso_documento_completo",
      sql`(${t.tipoDocumento} IS NULL) = (${t.numeroDocumento} IS NULL)`,
    ),
    check(
      "cupon_uso_fechas_segun_estado",
      sql`(${t.estado} <> 'reservado' OR ${t.venceEn} IS NOT NULL)
        AND (${t.estado} = 'consumido') = (${t.consumidoEn} IS NOT NULL)
        AND (${t.estado} = 'liberado') = (${t.liberadoEn} IS NOT NULL)`,
    ),
    check("cupon_uso_descuento_no_negativo", sql`${t.descuentoTotal} >= 0`),
    index("cupon_uso_cupon_estado").on(t.cuponId, t.estado),
    index("cupon_uso_cupon_documento").on(t.cuponId, t.tipoDocumento, t.numeroDocumento),
    index("cupon_uso_venta").on(t.ventaId),
    index("cupon_uso_pedido").on(t.pedidoMensajeId),
    index("cupon_uso_pedido_web").on(t.pedidoWebId),
  ],
);
