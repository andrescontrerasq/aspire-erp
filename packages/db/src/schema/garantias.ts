import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { producto, sku } from "./catalogo";
import { cliente } from "./clientes";
import { proveedor, recepcionLinea } from "./compras";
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
import { ajusteInventario, ajusteLinea, movimientoKardex, transferenciaLinea } from "./inventario";
import { almacen, local } from "./organizacion";
import { usuario } from "./usuarios";
import { comprobante, devolucion, devolucionLinea, venta, ventaLinea } from "./ventas";

// docs/modulos/garantias.md (aprobada el 2026-12-19), secciones 4, 6 y 10; migración 0058.

export const ESTADOS_SERIE = [
  "en_stock",
  "en_transito",
  "vendida",
  "en_garantia",
  "baja",
  "devuelta_proveedor",
] as const;
export const ORIGENES_SERIE = ["inicial", "compra", "ajuste", "reposicion_proveedor"] as const;
/** Ajuste con series: las que entran, las que salen y las de la toma que figuran en otro lugar. */
export const SENTIDOS_SERIE_AJUSTE = ["entra", "sale", "otro_lugar"] as const;
export const ESTADOS_CASO = [
  "recibido",
  "en_proveedor",
  "respondido",
  "cerrado",
  "anulado",
] as const;
export const RESPUESTAS_PROVEEDOR = [
  "reparado",
  "reponer",
  "no_procede",
  "nota_credito_proveedor",
] as const;
export const RESOLUCIONES_CASO = [
  "reparado",
  "cambio_misma_unidad",
  "cambio_otro_producto",
  "nota_credito",
  "no_procede",
] as const;
export const PAGA_REPARACION = ["empresa", "proveedor"] as const;
/** Dónde terminó la unidad fallada que entró al almacén de garantía (sección 6.4). */
export const DESTINOS_UNIDAD = [
  "en_garantia",
  "repuesta",
  "nota_credito_proveedor",
  "danado",
] as const;
export const ACCIONES_CASO = [
  "recibir",
  "enviar",
  "responder",
  "cerrar",
  "anular",
  "liquidar_unidad",
  "costo",
] as const;

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

export const garantiaCasoNumeroSecuencia = erp.sequence("garantia_caso_numero_seq", {
  startWith: 1,
});

/**
 * Una unidad con número de serie. No es un saldo: su estado y su almacén son el resumen de sus
 * movimientos y solo los escribe la función de kardex de core (y la activación de la serie).
 */
export const numeroSerie = erp.table(
  "numero_serie",
  {
    id: idPrimario(),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => producto.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    /** Normalizada: sin espacios ni guiones en los bordes y en mayúsculas (sección 4.1). */
    serie: text("serie").notNull(),
    estado: text("estado", { enum: ESTADOS_SERIE }).notNull(),
    /** Nulo si no está en un almacén (vendida, baja, devuelta al proveedor o en camino). */
    almacenId: uuid("almacen_id").references(() => almacen.id),
    /** La última venta (o el cambio de un caso, ligado a la misma línea). */
    ventaLineaId: uuid("venta_linea_id").references(() => ventaLinea.id),
    origen: text("origen", { enum: ORIGENES_SERIE }).notNull(),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    // GS-P3: única por producto (modelo); la red de seguridad de dos ingresos simultáneos.
    unique("numero_serie_por_producto").on(t.productoId, t.serie),
    check("numero_serie_estado_valido", enLista("estado", ESTADOS_SERIE)),
    check("numero_serie_origen_valido", enLista("origen", ORIGENES_SERIE)),
    check(
      "numero_serie_formato",
      sql`${t.serie} ~ '^[A-Z0-9/-]{4,40}$' AND ${t.serie} !~ '^-' AND ${t.serie} !~ '-$'`,
    ),
    check(
      "numero_serie_almacen_segun_estado",
      sql`CASE WHEN ${t.estado} IN ('en_stock', 'en_garantia') THEN ${t.almacenId} IS NOT NULL
        WHEN ${t.estado} = 'en_transito' THEN true
        ELSE ${t.almacenId} IS NULL END`,
    ),
    check(
      "numero_serie_vendida_con_linea",
      sql`${t.estado} <> 'vendida' OR ${t.ventaLineaId} IS NOT NULL`,
    ),
    index("numero_serie_sku_almacen").on(t.skuId, t.almacenId, t.estado),
    index("numero_serie_venta_linea").on(t.ventaLineaId),
    index("numero_serie_serie").on(t.serie),
  ],
);

/** La historia de cada serie, amarrada al kardex. Solo se inserta. */
export const numeroSerieMovimiento = erp.table(
  "numero_serie_movimiento",
  {
    id: idPrimario(),
    numeroSerieId: uuid("numero_serie_id")
      .notNull()
      .references(() => numeroSerie.id),
    /** Nulo solo en la activación con stock (GS-P4): no mueve el kardex. */
    movimientoKardexId: uuid("movimiento_kardex_id").references(
      (): AnyPgColumn => movimientoKardex.id,
    ),
    /** Nulo: la serie nace con este movimiento. */
    estadoAnterior: text("estado_anterior", { enum: ESTADOS_SERIE }),
    estadoNuevo: text("estado_nuevo", { enum: ESTADOS_SERIE }).notNull(),
    almacenAnteriorId: uuid("almacen_anterior_id").references(() => almacen.id),
    almacenNuevoId: uuid("almacen_nuevo_id").references(() => almacen.id),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    /** Nulo solo en la venta web, que no tiene persona (ADR 0021). */
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    check(
      "numero_serie_movimiento_estados",
      sql`(${t.estadoAnterior} IS NULL OR ${enLista("estado_anterior", ESTADOS_SERIE)})
        AND ${enLista("estado_nuevo", ESTADOS_SERIE)}`,
    ),
    check(
      "numero_serie_movimiento_sin_kardex_solo_al_nacer",
      sql`${t.movimientoKardexId} IS NOT NULL OR ${t.estadoAnterior} IS NULL`,
    ),
    index("numero_serie_movimiento_serie").on(t.numeroSerieId, t.fecha),
    index("numero_serie_movimiento_kardex").on(t.movimientoKardexId),
  ],
);

/** Las series de una línea de recepción (con o sin orden): entran al liberarse. */
export const recepcionLineaSerie = erp.table(
  "recepcion_linea_serie",
  {
    id: idPrimario(),
    recepcionLineaId: uuid("recepcion_linea_id")
      .notNull()
      .references(() => recepcionLinea.id),
    serie: text("serie").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [unique("recepcion_linea_serie_unica").on(t.recepcionLineaId, t.serie)],
);

/** Las series de una línea de ajuste: las que entran, las que salen o las de otro lugar. */
export const ajusteLineaSerie = erp.table(
  "ajuste_linea_serie",
  {
    id: idPrimario(),
    ajusteLineaId: uuid("ajuste_linea_id")
      .notNull()
      .references(() => ajusteLinea.id),
    serie: text("serie").notNull(),
    sentido: text("sentido", { enum: SENTIDOS_SERIE_AJUSTE }).notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("ajuste_linea_serie_unica").on(t.ajusteLineaId, t.serie),
    check("ajuste_linea_serie_sentido", enLista("sentido", SENTIDOS_SERIE_AJUSTE)),
  ],
);

/** Las series que salieron en una transferencia (al enviarla). */
export const transferenciaLineaSerie = erp.table(
  "transferencia_linea_serie",
  {
    id: idPrimario(),
    transferenciaLineaId: uuid("transferencia_linea_id")
      .notNull()
      .references(() => transferenciaLinea.id),
    numeroSerieId: uuid("numero_serie_id")
      .notNull()
      .references(() => numeroSerie.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [unique("transferencia_linea_serie_unica").on(t.transferenciaLineaId, t.numeroSerieId)],
);

/**
 * Unidades de un pedido por chat o web que salieron del kardex al pagar y aún no tienen serie
 * (sección 4.4). Es un resumen: lo escriben el kardex (al pagar o cancelar) y el despacho.
 */
export const ventaLineaSeriePendiente = erp.table(
  "venta_linea_serie_pendiente",
  {
    id: idPrimario(),
    ventaLineaId: uuid("venta_linea_id")
      .notNull()
      .unique()
      .references(() => ventaLinea.id),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    cantidad: integer("cantidad").notNull(),
    ...tiempos(),
  },
  (t) => [
    check("venta_linea_serie_pendiente_cantidad", sql`${t.cantidad} >= 0`),
    index("venta_linea_serie_pendiente_almacen").on(t.almacenId),
  ],
);

/** Un caso de garantía (sección 6). Un caso cerrado no cambia, salvo la unidad con el proveedor. */
export const garantiaCaso = erp.table(
  "garantia_caso",
  {
    id: idPrimario(),
    numero: numeroLegible("GR", "garantia_caso_numero_seq"),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    /** La ficha del cliente de la venta; nula si la venta fue sin cliente. */
    clienteId: uuid("cliente_id").references(() => cliente.id),
    /** Solo si la venta no tenía cliente: para avisarle de su garantía (11.3). */
    contactoNombre: text("contacto_nombre"),
    /** Nulo solo si ya se borró el contacto (clientes.md 14.8, C25 y C26; migración 0064). */
    contactoTelefono: text("contacto_telefono"),
    contactoBorradoEn: marcaTiempo("contacto_borrado_en"),
    consentimientoContacto: boolean("consentimiento_contacto").notNull().default(false),
    ventaId: uuid("venta_id")
      .notNull()
      .references(() => venta.id),
    ventaLineaId: uuid("venta_linea_id")
      .notNull()
      .references(() => ventaLinea.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    numeroSerieId: uuid("numero_serie_id").references(() => numeroSerie.id),
    cantidad: integer("cantidad").notNull(),
    falla: text("falla").notNull(),
    accesorios: text("accesorios").notNull(),
    estado: text("estado", { enum: ESTADOS_CASO }).notNull().default("recibido"),
    venceGarantia: date("vence_garantia", { mode: "string" }),
    porExcepcion: boolean("por_excepcion").notNull().default(false),
    motivoExcepcion: text("motivo_excepcion"),
    // Envío y respuesta del proveedor o servicio técnico.
    proveedorId: uuid("proveedor_id").references(() => proveedor.id),
    referenciaEnvio: text("referencia_envio"),
    enviadoEn: marcaTiempo("enviado_en"),
    enviadoPor: refUsuario("enviado_por"),
    respuesta: text("respuesta", { enum: RESPUESTAS_PROVEEDOR }),
    diagnostico: text("diagnostico"),
    costoReparacion: dinero("costo_reparacion"),
    pagaReparacion: text("paga_reparacion", { enum: PAGA_REPARACION }),
    respondidoEn: marcaTiempo("respondido_en"),
    respondidoPor: refUsuario("respondido_por"),
    // Resolución al cliente.
    resolucion: text("resolucion", { enum: RESOLUCIONES_CASO }),
    devolucionId: uuid("devolucion_id").references(() => devolucion.id),
    notaCreditoId: uuid("nota_credito_id").references(() => comprobante.id),
    /** La unidad buena que recibió el cliente en un cambio (con serie). */
    numeroSerieNuevaId: uuid("numero_serie_nueva_id").references(() => numeroSerie.id),
    ventaCambioId: uuid("venta_cambio_id").references(() => venta.id),
    cerradoEn: marcaTiempo("cerrado_en"),
    cerradoPor: refUsuario("cerrado_por"),
    anuladoEn: marcaTiempo("anulado_en"),
    anuladoPor: refUsuario("anulado_por"),
    motivoAnulacion: text("motivo_anulacion"),
    // La unidad fallada dentro de la empresa (6.4).
    unidadDestino: text("unidad_destino", { enum: DESTINOS_UNIDAD }),
    unidadEnGarantiaDesde: marcaTiempo("unidad_en_garantia_desde"),
    notaProveedorNumero: text("nota_proveedor_numero"),
    notaProveedorMonto: dinero("nota_proveedor_monto"),
    ajusteDanadoId: uuid("ajuste_danado_id").references(() => ajusteInventario.id),
    numeroSerieRepuestaId: uuid("numero_serie_repuesta_id").references(() => numeroSerie.id),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("garantia_caso_estado_valido", enLista("estado", ESTADOS_CASO)),
    check(
      "garantia_caso_listas",
      sql`(${t.respuesta} IS NULL OR ${enLista("respuesta", RESPUESTAS_PROVEEDOR)})
        AND (${t.resolucion} IS NULL OR ${enLista("resolucion", RESOLUCIONES_CASO)})
        AND (${t.pagaReparacion} IS NULL OR ${enLista("paga_reparacion", PAGA_REPARACION)})
        AND (${t.unidadDestino} IS NULL OR ${enLista("unidad_destino", DESTINOS_UNIDAD)})`,
    ),
    check("garantia_caso_cantidad", sql`${t.cantidad} >= 1`),
    check("garantia_caso_serie_una_unidad", sql`${t.numeroSerieId} IS NULL OR ${t.cantidad} = 1`),
    check(
      "garantia_caso_textos",
      sql`char_length(btrim(${t.falla})) BETWEEN 3 AND 500
        AND char_length(${t.accesorios}) <= 500
        AND (${t.contactoTelefono} IS NULL
          OR char_length(btrim(${t.contactoTelefono})) BETWEEN 6 AND 20)`,
    ),
    // 11.3: nombre de contacto solo cuando la venta no tenía cliente, con el consentimiento.
    check(
      "garantia_caso_contacto",
      sql`CASE WHEN ${t.contactoBorradoEn} IS NULL
          THEN (${t.clienteId} IS NULL) = (${t.contactoNombre} IS NOT NULL)
            AND ${t.contactoTelefono} IS NOT NULL
          ELSE ${t.contactoNombre} IS NULL AND ${t.contactoTelefono} IS NULL
            AND ${t.estado} IN ('cerrado', 'anulado') END
        AND (${t.contactoNombre} IS NULL OR ${t.consentimientoContacto})`,
    ),
    check(
      "garantia_caso_excepcion",
      sql`${t.porExcepcion} = (btrim(coalesce(${t.motivoExcepcion}, '')) <> '')`,
    ),
    check(
      "garantia_caso_envio",
      sql`(${t.enviadoEn} IS NULL) = (${t.enviadoPor} IS NULL)
        AND (${t.enviadoEn} IS NULL OR ${t.proveedorId} IS NOT NULL)
        AND (${t.estado} NOT IN ('en_proveedor', 'respondido') OR ${t.enviadoEn} IS NOT NULL)`,
    ),
    check(
      "garantia_caso_respuesta",
      sql`(${t.respuesta} IS NULL) = (${t.respondidoEn} IS NULL)
        AND (${t.respondidoEn} IS NULL) = (${t.respondidoPor} IS NULL)
        AND (${t.estado} <> 'respondido' OR ${t.respuesta} IS NOT NULL)`,
    ),
    check(
      "garantia_caso_reparacion",
      sql`(${t.costoReparacion} IS NULL) = (${t.pagaReparacion} IS NULL)
        AND (${t.costoReparacion} IS NULL OR ${t.costoReparacion} > 0)`,
    ),
    check(
      "garantia_caso_cierre",
      sql`(${t.estado} = 'cerrado') = (${t.resolucion} IS NOT NULL AND ${t.cerradoEn} IS NOT NULL AND ${t.cerradoPor} IS NOT NULL)`,
    ),
    check(
      "garantia_caso_anulacion",
      sql`(${t.estado} = 'anulado') = (${t.anuladoEn} IS NOT NULL AND ${t.anuladoPor} IS NOT NULL
        AND btrim(coalesce(${t.motivoAnulacion}, '')) <> '')`,
    ),
    // 6.3: la nota de crédito va con la devolución del POS; el cambio por la misma unidad, sin ella.
    check(
      "garantia_caso_nota_segun_resolucion",
      sql`(${t.resolucion} IN ('nota_credito', 'cambio_otro_producto')) =
        (${t.devolucionId} IS NOT NULL AND ${t.notaCreditoId} IS NOT NULL)`,
    ),
    check(
      "garantia_caso_unidad_segun_resolucion",
      sql`(${t.resolucion} IN ('nota_credito', 'cambio_otro_producto', 'cambio_misma_unidad')) =
        (${t.unidadDestino} IS NOT NULL AND ${t.unidadEnGarantiaDesde} IS NOT NULL)`,
    ),
    check(
      "garantia_caso_nota_proveedor",
      sql`(${t.unidadDestino} = 'nota_credito_proveedor') =
        (${t.notaProveedorMonto} IS NOT NULL AND btrim(coalesce(${t.notaProveedorNumero}, '')) <> '')
        AND (${t.notaProveedorMonto} IS NULL OR ${t.notaProveedorMonto} > 0)`,
    ),
    check(
      "garantia_caso_danado",
      sql`(${t.unidadDestino} = 'danado') = (${t.ajusteDanadoId} IS NOT NULL)`,
    ),
    // Un caso abierto por unidad con serie (CASO_YA_ABIERTO); sin serie lo cuida core.
    uniqueIndex("garantia_caso_abierto_por_serie")
      .on(t.numeroSerieId)
      .where(
        sql`${t.numeroSerieId} IS NOT NULL AND ${t.estado} IN ('recibido', 'en_proveedor', 'respondido')`,
      ),
    uniqueIndex("garantia_caso_devolucion_unica")
      .on(t.devolucionId)
      .where(sql`${t.devolucionId} IS NOT NULL`),
    index("garantia_caso_local_estado").on(t.localId, t.estado),
    index("garantia_caso_venta_linea").on(t.ventaLineaId),
    index("garantia_caso_proveedor").on(t.proveedorId),
    index("garantia_caso_sku").on(t.skuId),
    index("garantia_caso_cliente").on(t.clienteId),
  ],
);

/** Cada paso de un caso: quién, cuándo y el motivo. Solo se inserta. */
export const garantiaEvento = erp.table(
  "garantia_evento",
  {
    id: idPrimario(),
    casoId: uuid("caso_id")
      .notNull()
      .references(() => garantiaCaso.id),
    accion: text("accion", { enum: ACCIONES_CASO }).notNull(),
    estadoAnterior: text("estado_anterior", { enum: ESTADOS_CASO }),
    estadoNuevo: text("estado_nuevo", { enum: ESTADOS_CASO }).notNull(),
    detalle: text("detalle"),
    usuarioId: refUsuario("usuario_id").notNull(),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
  },
  (t) => [
    check("garantia_evento_accion", enLista("accion", ACCIONES_CASO)),
    check(
      "garantia_evento_estados",
      sql`(${t.estadoAnterior} IS NULL OR ${enLista("estado_anterior", ESTADOS_CASO)})
        AND ${enLista("estado_nuevo", ESTADOS_CASO)}`,
    ),
    index("garantia_evento_caso").on(t.casoId, t.fecha),
  ],
);

/**
 * GS-42 (2026-12-21): la unidad que la devolución por falla del POS mandó al almacén de garantía
 * (6.1), sin caso. Se liquida con el proveedor igual que la de un caso cerrado (6.4).
 */
export const garantiaUnidad = erp.table(
  "garantia_unidad",
  {
    id: idPrimario(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    devolucionLineaId: uuid("devolucion_linea_id")
      .notNull()
      .unique()
      .references(() => devolucionLinea.id),
    ventaLineaId: uuid("venta_linea_id")
      .notNull()
      .references(() => ventaLinea.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    /** El costo con que entró (el de la línea de venta). */
    costoUnitario: costo("costo_unitario").notNull(),
    unidadDestino: text("unidad_destino", { enum: DESTINOS_UNIDAD })
      .notNull()
      .default("en_garantia"),
    unidadEnGarantiaDesde: marcaTiempo("unidad_en_garantia_desde").notNull(),
    proveedorId: uuid("proveedor_id").references(() => proveedor.id),
    notaProveedorNumero: text("nota_proveedor_numero"),
    notaProveedorMonto: dinero("nota_proveedor_monto"),
    ajusteDanadoId: uuid("ajuste_danado_id").references(() => ajusteInventario.id),
    numeroSerieRepuestaId: uuid("numero_serie_repuesta_id").references(() => numeroSerie.id),
    liquidadaEn: marcaTiempo("liquidada_en"),
    liquidadaPor: refUsuario("liquidada_por"),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("garantia_unidad_destino", enLista("unidad_destino", DESTINOS_UNIDAD)),
    check("garantia_unidad_cantidad", sql`${t.cantidad} >= 1`),
    check("garantia_unidad_costo", sql`${t.costoUnitario} >= 0`),
    check(
      "garantia_unidad_liquidada",
      sql`(${t.unidadDestino} = 'en_garantia') = (${t.liquidadaEn} IS NULL AND ${t.liquidadaPor} IS NULL)`,
    ),
    check(
      "garantia_unidad_nota_proveedor",
      sql`(${t.unidadDestino} = 'nota_credito_proveedor') =
        (${t.notaProveedorMonto} IS NOT NULL AND btrim(coalesce(${t.notaProveedorNumero}, '')) <> '')
        AND (${t.notaProveedorMonto} IS NULL OR ${t.notaProveedorMonto} > 0)`,
    ),
    check(
      "garantia_unidad_danado",
      sql`(${t.unidadDestino} = 'danado') = (${t.ajusteDanadoId} IS NOT NULL)`,
    ),
    index("garantia_unidad_local_destino").on(t.localId, t.unidadDestino),
    index("garantia_unidad_venta_linea").on(t.ventaLineaId),
  ],
);
