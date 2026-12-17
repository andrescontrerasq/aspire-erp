import { sql } from "drizzle-orm";
import {
  boolean,
  char,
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
import { AFECTACIONES_IGV, sku, UNIDADES_MEDIDA } from "./catalogo";
import { cliente } from "./clientes";
import {
  costo,
  dinero,
  enLista,
  erp,
  idPrimario,
  marcaTiempo,
  numeroLegible,
  TIPOS_DOCUMENTO_IDENTIDAD,
  tiempos,
} from "./comunes";
import { almacen, caja, local, serie } from "./organizacion";
import { cupon } from "./cupones";
import { usuario } from "./usuarios";

// docs/modelo-datos.md, secciones 9 y 10, y docs/modulos/pos.md (sección 14).
// Las listas repiten las de @aspire/core (ventas y caja); una prueba de core revisa que coincidan.

export const ESTADOS_TURNO = ["abierto", "cerrado"] as const;
export const TIPOS_MOVIMIENTO_CAJA = ["ingreso", "egreso"] as const;
export const MEDIOS_PAGO = [
  "efectivo",
  "yape",
  "plin",
  "tarjeta",
  "transferencia",
  "nota_credito",
  /** Cobro de la tienda web por la pasarela (pago-web.md, P8): no entra al arqueo. */
  "pasarela",
] as const;
/** Los medios que se cuentan en el arqueo y con los que se reembolsa una falla. */
export const MEDIOS_ARQUEO = ["efectivo", "yape", "plin", "tarjeta", "transferencia"] as const;
/**
 * Con qué se devuelve el dinero de una devolución: los del arqueo y, solo en una venta web, la
 * pasarela (pago-web.md, regla 9; un trigger de la 0040 lo verifica).
 */
export const MEDIOS_REEMBOLSO = [...MEDIOS_ARQUEO, "pasarela"] as const;
export const CANALES_VENTA = ["tienda", "whatsapp", "instagram", "telefono", "web"] as const;
/** Los canales de mensaje: sin turno ni caja (docs/modulos/pedidos-mensaje.md, secciones 9 y 11). */
export const CANALES_MENSAJE = ["whatsapp", "instagram", "telefono"] as const;
/** Una línea es un producto (con SKU, costo y kardex) o un servicio, como el envío (unidad `ZZ`). */
export const TIPOS_LINEA_VENTA = ["producto", "servicio", "anticipo"] as const;
/**
 * `anticipo`: el adelanto de un pedido de personalización, con su comprobante de anticipo
 * (personalizacion.md, PZ-P1). No es ingreso para Análisis: lo es la venta final que lo descuenta.
 */
export const TIPOS_VENTA = ["normal", "anticipo"] as const;
/** Catálogo SUNAT 01: `01` factura, `03` boleta. */
export const TIPOS_COMPROBANTE_VENTA = ["01", "03"] as const;
export const ESTADOS_VENTA = ["completada", "anulada"] as const;
export const ORIGENES_PRECIO = ["base", "escala", "lista_cliente"] as const;
export const MOTIVOS_DESCUENTO = [
  "cliente_frecuente",
  "producto_con_falla",
  "ajuste_precio",
  "liquidacion",
  "otro",
  /** Solo por un cupón (cupones.md, sección 6); la vendedora no lo elige de la lista. */
  "cupon",
] as const;
export const TIPOS_APROBACION = [
  "descuento_sobre_tope",
  "venta_bajo_costo",
  "anulacion",
  "correccion_pago",
  "devolucion",
] as const;
export const ESTADOS_APROBACION = ["pendiente", "aprobada", "rechazada", "vencida"] as const;
export const CANALES_APROBACION = ["pin", "remota"] as const;
/**
 * `cancelacion`: un pedido pagado que no salió, cancelado por una persona (pedidos-mensaje.md,
 * sección 14; pago-web.md, DW-08). `recojo_vencido`: la cancelación automática de un pedido web
 * que no se recogió a tiempo (pago-web.md, DW-06); la hace el worker, sin usuario (ADR 0021).
 */
/** `anticipo`: se cancela un pedido de personalización y se devuelve su adelanto (migración 0054). */
export const MOTIVOS_DEVOLUCION = [
  "cambio",
  "falla",
  "cancelacion",
  "recojo_vencido",
  "anticipo",
] as const;
export const TIPOS_DEVOLUCION = ["parcial", "total"] as const;
/** Catálogo SUNAT 01: factura, boleta y nota de crédito. */
export const TIPOS_COMPROBANTE = ["01", "03", "07"] as const;
/** Catálogo SUNAT 09: `01` anulación de la operación, `06` devolución total, `07` por ítem. */
export const MOTIVOS_NOTA_CREDITO = ["01", "06", "07"] as const;
export const ESTADOS_SUNAT = [
  "pendiente",
  "enviado",
  "aceptado",
  "observado",
  "rechazado",
  "de_baja",
] as const;

const creadoPor = () =>
  uuid("created_by")
    .notNull()
    .references(() => usuario.id);
const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

/** Montos de una línea o de un documento: `total = base_imponible + igv`. */
const montos = () => ({
  baseImponible: dinero("base_imponible").notNull(),
  igv: dinero("igv").notNull(),
  total: dinero("total").notNull(),
});

export const devolucionNumeroSecuencia = erp.sequence("devolucion_numero_seq", { startWith: 1 });

// ── Turno de caja ───────────────────────────────────────────────────────────

/** Turno de una caja. Una caja no puede tener dos turnos abiertos. */
export const turnoCaja = erp.table(
  "turno_caja",
  {
    id: idPrimario(),
    cajaId: uuid("caja_id")
      .notNull()
      .references(() => caja.id),
    estado: text("estado", { enum: ESTADOS_TURNO }).notNull().default("abierto"),
    abiertoPor: uuid("abierto_por")
      .notNull()
      .references(() => usuario.id),
    abiertoEn: marcaTiempo("abierto_en").notNull().defaultNow(),
    /** Lo contado al abrir. */
    fondoInicial: dinero("fondo_inicial").notNull(),
    /** Obligatoria si lo contado no es el fondo fijo de la caja (lo valida core). */
    observacionApertura: text("observacion_apertura"),
    cerradoPor: refUsuario("cerrado_por"),
    cerradoEn: marcaTiempo("cerrado_en"),
    /** El efectivo que se deja en la caja al cerrar; el resto va a bóveda. */
    fondoQueda: dinero("fondo_queda"),
    ...tiempos(),
  },
  (t) => [
    check("turno_estado_valido", enLista("estado", ESTADOS_TURNO)),
    check("turno_fondo_inicial_no_negativo", sql`${t.fondoInicial} >= 0`),
    check("turno_fondo_queda_no_negativo", sql`${t.fondoQueda} IS NULL OR ${t.fondoQueda} >= 0`),
    check(
      "turno_cierre_completo",
      sql`(${t.estado} = 'cerrado') = (${t.cerradoPor} IS NOT NULL)
        AND (${t.estado} = 'cerrado') = (${t.cerradoEn} IS NOT NULL)
        AND (${t.estado} = 'cerrado') = (${t.fondoQueda} IS NOT NULL)`,
    ),
    check(
      "turno_cierre_despues_de_apertura",
      sql`${t.cerradoEn} IS NULL OR ${t.cerradoEn} >= ${t.abiertoEn}`,
    ),
    uniqueIndex("turno_un_abierto_por_caja")
      .on(t.cajaId)
      .where(sql`${t.estado} = 'abierto'`),
    index("turno_caja_abierto_en").on(t.cajaId, t.abiertoEn),
  ],
);

/** Retiro a bóveda, pago menor (egresos) o ingreso de sencillo. Siempre con motivo. */
export const movimientoCaja = erp.table(
  "movimiento_caja",
  {
    id: idPrimario(),
    turnoCajaId: uuid("turno_caja_id")
      .notNull()
      .references(() => turnoCaja.id),
    tipo: text("tipo", { enum: TIPOS_MOVIMIENTO_CAJA }).notNull(),
    monto: dinero("monto").notNull(),
    motivo: text("motivo").notNull(),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("movimiento_caja_tipo_valido", enLista("tipo", TIPOS_MOVIMIENTO_CAJA)),
    check("movimiento_caja_monto_positivo", sql`${t.monto} > 0`),
    check("movimiento_caja_motivo_no_vacio", sql`btrim(${t.motivo}) <> ''`),
    index("movimiento_caja_turno").on(t.turnoCajaId),
    index("movimiento_caja_usuario_idx").on(t.usuarioId),
  ],
);

/** Una fila por medio de pago al cerrar el turno. Arqueo ciego: lo contado se escribe sin ver lo esperado. */
export const arqueo = erp.table(
  "arqueo",
  {
    id: idPrimario(),
    turnoCajaId: uuid("turno_caja_id")
      .notNull()
      .references(() => turnoCaja.id),
    medioPago: text("medio_pago", { enum: MEDIOS_ARQUEO }).notNull(),
    montoEsperado: dinero("monto_esperado").notNull(),
    montoContado: dinero("monto_contado").notNull(),
    diferencia: dinero("diferencia").notNull(),
    observacion: text("observacion"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("arqueo_medio_por_turno").on(t.turnoCajaId, t.medioPago),
    check("arqueo_medio_valido", enLista("medio_pago", MEDIOS_ARQUEO)),
    check("arqueo_contado_no_negativo", sql`${t.montoContado} >= 0`),
    check(
      "arqueo_diferencia_cuadra",
      sql`${t.diferencia} = ${t.montoContado} - ${t.montoEsperado}`,
    ),
    // La diferencia no bloquea el cierre, pero no se esconde.
    check(
      "arqueo_observacion_si_hay_diferencia",
      sql`${t.diferencia} = 0 OR btrim(coalesce(${t.observacion}, '')) <> ''`,
    ),
  ],
);

// ── Venta ───────────────────────────────────────────────────────────────────

/**
 * Venta. No tiene número propio: la identifica su comprobante. `created_by` es quién cobró y
 * `vendedora_id`, quién atendió. Anular no la borra: queda `anulada` y su comprobante, por dar de baja.
 */
export const venta = erp.table(
  "venta",
  {
    id: idPrimario(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    /** Nulo en las ventas por mensaje: el local virtual no tiene caja. */
    cajaId: uuid("caja_id").references(() => caja.id),
    /** Nulo en las ventas por mensaje: no hay dinero físico ni arqueo. */
    turnoCajaId: uuid("turno_caja_id").references(() => turnoCaja.id),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    /** VARIOS cuando no se identifica al cliente. */
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    /** Nulo solo en la venta web: la confirma la pasarela, sin persona (ADR 0021). */
    vendedoraId: uuid("vendedora_id").references(() => usuario.id),
    canal: text("canal", { enum: CANALES_VENTA }).notNull().default("tienda"),
    tipo: text("tipo", { enum: TIPOS_VENTA }).notNull().default("normal"),
    /** La venta final de un pedido de personalización apunta a su anticipo (migración 0054). */
    anticipoVentaId: uuid("anticipo_venta_id").references((): AnyPgColumn => venta.id),
    /** Con IGV: lo que el comprobante final descuenta. El total de la venta es el completo. */
    totalAnticipo: dinero("total_anticipo").notNull().default("0"),
    tipoComprobante: char("tipo_comprobante", {
      length: 2,
      enum: TIPOS_COMPROBANTE_VENTA,
    }).notNull(),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    estado: text("estado", { enum: ESTADOS_VENTA }).notNull().default("completada"),
    anuladaPor: refUsuario("anulada_por"),
    anuladaEn: marcaTiempo("anulada_en"),
    motivoAnulacion: text("motivo_anulacion"),
    /** Suma de los descuentos de las líneas (con IGV). */
    descuentoTotal: dinero("descuento_total").notNull().default("0"),
    ...montos(),
    ...tiempos(),
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    check("venta_canal_valido", enLista("canal", CANALES_VENTA)),
    check(
      "venta_turno_segun_canal",
      sql`(${t.canal} = 'tienda') = (${t.turnoCajaId} IS NOT NULL AND ${t.cajaId} IS NOT NULL)`,
    ),
    // La venta web no tiene quién atendió ni quién cobró (ADR 0021); las demás, siempre.
    check(
      "venta_usuarios_segun_canal",
      sql`CASE WHEN ${t.canal} = 'web' THEN ${t.vendedoraId} IS NULL AND ${t.createdBy} IS NULL
        ELSE ${t.vendedoraId} IS NOT NULL AND ${t.createdBy} IS NOT NULL END`,
    ),
    check("venta_tipo_comprobante_valido", enLista("tipo_comprobante", TIPOS_COMPROBANTE_VENTA)),
    check("venta_estado_valido", enLista("estado", ESTADOS_VENTA)),
    check(
      "venta_anulacion_completa",
      sql`(${t.estado} = 'anulada') = (${t.anuladaPor} IS NOT NULL)
        AND (${t.estado} = 'anulada') = (${t.anuladaEn} IS NOT NULL)
        AND (${t.estado} = 'anulada') = (btrim(coalesce(${t.motivoAnulacion}, '')) <> '')`,
    ),
    check("venta_total_positivo", sql`${t.total} > 0`),
    check("venta_tipo_valido", enLista("tipo", TIPOS_VENTA)),
    check(
      "venta_anticipo_valido",
      sql`(${t.anticipoVentaId} IS NULL) = (${t.totalAnticipo} = 0)
        AND ${t.totalAnticipo} >= 0 AND ${t.totalAnticipo} <= ${t.total}
        AND (${t.tipo} = 'normal' OR (${t.anticipoVentaId} IS NULL AND ${t.canal} = 'tienda'))`,
    ),
    uniqueIndex("venta_un_final_por_anticipo")
      .on(t.anticipoVentaId)
      .where(sql`${t.anticipoVentaId} IS NOT NULL`),
    check("venta_descuento_no_negativo", sql`${t.descuentoTotal} >= 0`),
    check("venta_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    index("venta_turno").on(t.turnoCajaId),
    index("venta_local_fecha").on(t.localId, t.fecha),
    index("venta_cliente").on(t.clienteId),
    index("venta_caja_idx").on(t.cajaId),
    index("venta_almacen_idx").on(t.almacenId),
    index("venta_vendedora_idx").on(t.vendedoraId),
  ],
);

/** Línea de venta (inmutable: un trigger rechaza UPDATE y DELETE). */
export const ventaLinea = erp.table(
  "venta_linea",
  {
    id: idPrimario(),
    ventaId: uuid("venta_id")
      .notNull()
      .references(() => venta.id),
    tipo: text("tipo", { enum: TIPOS_LINEA_VENTA }).notNull().default("producto"),
    /** Nulo solo en una línea de servicio. */
    skuId: uuid("sku_id").references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    /** El que correspondía, con IGV. */
    precioLista: dinero("precio_lista").notNull(),
    origenPrecio: text("origen_precio", { enum: ORIGENES_PRECIO }).notNull(),
    /** El precio final por unidad, con IGV. */
    precioUnitario: dinero("precio_unitario").notNull(),
    /** Monto del descuento de la línea, con IGV. */
    descuento: dinero("descuento").notNull().default("0"),
    descuentoMotivo: text("descuento_motivo", { enum: MOTIVOS_DESCUENTO }),
    descuentoMotivoTexto: text("descuento_motivo_texto"),
    /** El cupón que dio el descuento (motivo `cupon`). */
    cuponId: uuid("cupon_id").references((): AnyPgColumn => cupon.id),
    /** Si el descuento superó el tope de quien vendió. */
    descuentoAutorizadoPor: refUsuario("descuento_autorizado_por"),
    /**
     * Parte del canje de puntos de la línea, con IGV (puntos.md, regla 15; migración 0047). Va
     * aparte del descuento porque se junta con el manual o el cupón (PP-4).
     */
    descuentoPuntos: dinero("descuento_puntos").notNull().default("0"),
    afectacionIgv: char("afectacion_igv", { length: 2, enum: AFECTACIONES_IGV })
      .notNull()
      .default("10"),
    /** Sin IGV. */
    valorUnitario: costo("valor_unitario").notNull(),
    ...montos(),
    /** Costo promedio del SKU en el almacén al vender. */
    costoUnitario: costo("costo_unitario").notNull(),
    costoTotal: dinero("costo_total").notNull(),
    /** Obligatorio si el valor unitario quedó bajo el costo (lo valida core). */
    bajoCostoAutorizadoPor: refUsuario("bajo_costo_autorizado_por"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("venta_linea_tipo_valido", enLista("tipo", TIPOS_LINEA_VENTA)),
    check(
      "venta_linea_servicio_sin_sku",
      sql`(${t.tipo} = 'producto') = (${t.skuId} IS NOT NULL)
        AND (${t.tipo} <> 'anticipo' OR (${t.costoUnitario} = 0 AND ${t.costoTotal} = 0
          AND ${t.cantidad} = 1))`,
    ),
    check("venta_linea_cantidad_positiva", sql`${t.cantidad} > 0`),
    check("venta_linea_origen_valido", enLista("origen_precio", ORIGENES_PRECIO)),
    check(
      "venta_linea_motivo_valido",
      sql`${t.descuentoMotivo} IS NULL OR ${enLista("descuento_motivo", MOTIVOS_DESCUENTO)}`,
    ),
    check("venta_linea_afectacion_valida", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check(
      "venta_linea_precios_positivos",
      sql`${t.precioLista} > 0 AND (${t.precioUnitario} > 0 OR (${t.tipo} = 'servicio'
        AND ${t.descuentoMotivo} = 'cupon' AND ${t.precioUnitario} = 0))`,
    ),
    check(
      "venta_linea_cupon_con_motivo",
      sql`(${t.cuponId} IS NOT NULL) = (${t.descuentoMotivo} IS NOT DISTINCT FROM 'cupon')`,
    ),
    check("venta_linea_descuento_no_negativo", sql`${t.descuento} >= 0`),
    check(
      "venta_linea_puntos_solo_producto",
      sql`${t.descuentoPuntos} >= 0 AND (${t.descuentoPuntos} = 0 OR ${t.tipo} = 'producto')`,
    ),
    check(
      "venta_linea_descuento_con_motivo",
      sql`(${t.descuento} > 0) = (${t.descuentoMotivo} IS NOT NULL)`,
    ),
    check(
      "venta_linea_motivo_otro_con_texto",
      sql`${t.descuentoMotivo} IS DISTINCT FROM 'otro' OR btrim(coalesce(${t.descuentoMotivoTexto}, '')) <> ''`,
    ),
    // El envío gratis por cupón se emite con descuento total: S/ 0.00 (tienda.md 9.2).
    check(
      "venta_linea_total_positivo",
      sql`${t.total} > 0 OR (${t.tipo} = 'servicio' AND ${t.descuentoMotivo} = 'cupon' AND ${t.total} = 0)`,
    ),
    check("venta_linea_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    check("venta_linea_costo_no_negativo", sql`${t.costoUnitario} >= 0 AND ${t.costoTotal} >= 0`),
    index("venta_linea_venta").on(t.ventaId),
    index("venta_linea_sku").on(t.skuId),
    index("venta_linea_cupon").on(t.cuponId),
  ],
);

/**
 * Un pago de la venta. Corregir el medio no edita la fila: la marca `reemplazado_en` y crea otra
 * que apunta a ella (`reemplaza_a_id`) con la aprobación de la encargada.
 */
export const ventaPago = erp.table(
  "venta_pago",
  {
    id: idPrimario(),
    ventaId: uuid("venta_id")
      .notNull()
      .references(() => venta.id),
    medioPago: text("medio_pago", { enum: MEDIOS_PAGO }).notNull(),
    /** Lo que se cobra con este medio. En efectivo, ya sin el vuelto. */
    monto: dinero("monto").notNull(),
    /** Obligatorio salvo en efectivo y nota de crédito (para conciliar). */
    numeroOperacion: text("numero_operacion"),
    /** Solo en efectivo: lo que entregó el cliente y el vuelto. */
    montoRecibido: dinero("monto_recibido"),
    vuelto: dinero("vuelto"),
    /** Solo con `nota_credito`: la nota que se usa, entera y una sola vez. */
    comprobanteId: uuid("comprobante_id").references((): AnyPgColumn => comprobante.id),
    reemplazaAId: uuid("reemplaza_a_id").references((): AnyPgColumn => ventaPago.id),
    reemplazadoEn: marcaTiempo("reemplazado_en"),
    aprobacionId: uuid("aprobacion_id").references((): AnyPgColumn => aprobacion.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    check("venta_pago_medio_valido", enLista("medio_pago", MEDIOS_PAGO)),
    check("venta_pago_monto_positivo", sql`${t.monto} > 0`),
    check(
      "venta_pago_datos_segun_medio",
      sql`CASE ${t.medioPago}
        WHEN 'efectivo' THEN ${t.numeroOperacion} IS NULL AND ${t.comprobanteId} IS NULL
          AND ${t.montoRecibido} IS NOT NULL AND ${t.vuelto} IS NOT NULL
          AND ${t.vuelto} >= 0 AND ${t.vuelto} = ${t.montoRecibido} - ${t.monto}
        WHEN 'nota_credito' THEN ${t.comprobanteId} IS NOT NULL AND ${t.numeroOperacion} IS NULL
          AND ${t.montoRecibido} IS NULL AND ${t.vuelto} IS NULL
        ELSE btrim(coalesce(${t.numeroOperacion}, '')) <> '' AND ${t.comprobanteId} IS NULL
          AND ${t.montoRecibido} IS NULL AND ${t.vuelto} IS NULL
      END`,
    ),
    // Solo el cobro por la pasarela no tiene quién lo registró (ADR 0021).
    check(
      "venta_pago_creado_por_segun_medio",
      sql`${t.createdBy} IS NOT NULL OR ${t.medioPago} = 'pasarela'`,
    ),
    check(
      "venta_pago_reemplazo_aprobado",
      sql`${t.reemplazaAId} IS NULL OR ${t.aprobacionId} IS NOT NULL`,
    ),
    // Red de seguridad si dos cajas usan la misma nota a la vez.
    uniqueIndex("venta_pago_nota_una_vez")
      .on(t.comprobanteId)
      .where(sql`${t.comprobanteId} IS NOT NULL`),
    uniqueIndex("venta_pago_reemplazo_unico")
      .on(t.reemplazaAId)
      .where(sql`${t.reemplazaAId} IS NOT NULL`),
    index("venta_pago_venta").on(t.ventaId),
    index("venta_pago_aprobacion_idx").on(t.aprobacionId),
  ],
);

/**
 * Cada excepción autorizada. Con PIN se crea ya `aprobada`; la remota nace `pendiente` y vence
 * a los 10 minutos. `aprobado_por` es quien respondió (también si rechazó). Lo aprobado
 * (SKU, cantidad, precio, total y cliente) hace que solo valga para esa línea.
 */
export const aprobacion = erp.table(
  "aprobacion",
  {
    id: idPrimario(),
    tipo: text("tipo", { enum: TIPOS_APROBACION }).notNull(),
    estado: text("estado", { enum: ESTADOS_APROBACION }).notNull(),
    canal: text("canal", { enum: CANALES_APROBACION }).notNull(),
    /** Nulo en la aprobación de un pedido por mensaje, que no pasa por una caja. */
    cajaId: uuid("caja_id").references(() => caja.id),
    /**
     * La aprobación de descuento o bajo costo de un pedido por mensaje (pedidos-mensaje.md,
     * sección 15). Su clave foránea a `pedido_mensaje` está en la migración 0031 y no aquí:
     * `pedidos.ts` ya importa este archivo y un ciclo rompería sus constantes.
     */
    pedidoId: uuid("pedido_id"),
    solicitadoPor: uuid("solicitado_por")
      .notNull()
      .references(() => usuario.id),
    aprobadoPor: refUsuario("aprobado_por"),
    motivo: text("motivo"),
    /** Nulo mientras la venta no existe (descuento o bajo costo antes de cobrar). */
    ventaId: uuid("venta_id").references(() => venta.id),
    skuId: uuid("sku_id").references(() => sku.id),
    cantidad: integer("cantidad"),
    precioUnitario: dinero("precio_unitario"),
    totalLinea: dinero("total_linea"),
    clienteId: uuid("cliente_id").references(() => cliente.id),
    venceEn: marcaTiempo("vence_en"),
    respondidaEn: marcaTiempo("respondida_en"),
    /**
     * Cuándo quien pidió la aprobación de un pedido por mensaje abrió el pedido ya respondida
     * (entrega 2.3 del roadmap maestro). Nula = aún no la vio: el encabezado se lo avisa.
     */
    vistaPorSolicitanteEn: marcaTiempo("vista_por_solicitante_en"),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    ...tiempos(),
  },
  (t) => [
    check("aprobacion_tipo_valido", enLista("tipo", TIPOS_APROBACION)),
    check("aprobacion_estado_valido", enLista("estado", ESTADOS_APROBACION)),
    check("aprobacion_canal_valido", enLista("canal", CANALES_APROBACION)),
    // Nadie se aprueba a sí mismo (pos.md, revisión, punto 6).
    check("aprobacion_no_propia", sql`${t.aprobadoPor} IS DISTINCT FROM ${t.solicitadoPor}`),
    check(
      "aprobacion_respuesta_completa",
      sql`(${t.estado} IN ('aprobada', 'rechazada')) = (${t.aprobadoPor} IS NOT NULL)
        AND (${t.estado} IN ('aprobada', 'rechazada')) = (${t.respondidaEn} IS NOT NULL)`,
    ),
    // Una aprobación es de de una caja o de un pedido por mensaje, nunca de las dos (sección 15).
    check(
      "aprobacion_caja_o_pedido",
      sql`NOT (${t.cajaId} IS NOT NULL AND ${t.pedidoId} IS NOT NULL)`,
    ),
    // El pedido no tiene PIN: se aprueba de forma remota y solo por línea (descuento o bajo costo).
    check(
      "aprobacion_pedido_remota",
      sql`${t.pedidoId} IS NULL OR (${t.canal} = 'remota'
        AND ${t.tipo} IN ('descuento_sobre_tope', 'venta_bajo_costo'))`,
    ),
    check("aprobacion_pin_inmediata", sql`${t.canal} = 'remota' OR ${t.estado} = 'aprobada'`),
    check("aprobacion_remota_vence", sql`${t.canal} = 'pin' OR ${t.venceEn} IS NOT NULL`),
    check(
      "aprobacion_linea_para_descuento_y_costo",
      sql`${t.tipo} NOT IN ('descuento_sobre_tope', 'venta_bajo_costo')
        OR (${t.skuId} IS NOT NULL AND ${t.cantidad} > 0 AND ${t.precioUnitario} IS NOT NULL
          AND ${t.totalLinea} IS NOT NULL)`,
    ),
    check(
      "aprobacion_venta_para_anulacion_y_pago",
      sql`${t.tipo} NOT IN ('anulacion', 'correccion_pago') OR ${t.ventaId} IS NOT NULL`,
    ),
    index("aprobacion_pendiente_caja")
      .on(t.cajaId, t.fecha)
      .where(sql`${t.estado} = 'pendiente'`),
    index("aprobacion_pedido_idx").on(t.pedidoId),
    // El aviso del encabezado se lee en cada página: solo las respuestas que nadie vio.
    index("aprobacion_pedido_sin_ver")
      .on(t.solicitadoPor)
      .where(
        sql`${t.pedidoId} IS NOT NULL AND ${t.vistaPorSolicitanteEn} IS NULL AND ${t.estado} IN ('aprobada', 'rechazada')`,
      ),
    index("aprobacion_venta").on(t.ventaId),
    index("aprobacion_sku_idx").on(t.skuId),
    index("aprobacion_cliente_idx").on(t.clienteId),
  ],
);

// ── Devolución ──────────────────────────────────────────────────────────────

/**
 * Devolución parcial o total con nota de crédito. El dinero no se devuelve: queda como saldo
 * (vence en `saldo_vence_en`), salvo por falla, al cancelar un pedido pagado o, en una venta web,
 * por la pasarela si la clienta lo elige (pago-web.md, P15).
 */
export const devolucion = erp.table(
  "devolucion",
  {
    id: idPrimario(),
    numero: numeroLegible("DV", "devolucion_numero_seq"),
    ventaId: uuid("venta_id")
      .notNull()
      .references(() => venta.id),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    motivo: text("motivo", { enum: MOTIVOS_DEVOLUCION }).notNull(),
    tipo: text("tipo", { enum: TIPOS_DEVOLUCION }).notNull(),
    /** Sin uso, con etiquetas, en su empaque y con comprobante. Obligatorio salvo falla. */
    condicionesConfirmadas: boolean("condiciones_confirmadas").notNull().default(false),
    /** Nulo si se reembolsó (falla, cancelación o, en una venta web, la pasarela). */
    saldoVenceEn: marcaTiempo("saldo_vence_en"),
    reembolsoMedioPago: text("reembolso_medio_pago", { enum: MEDIOS_REEMBOLSO }),
    reembolsoMonto: dinero("reembolso_monto"),
    reembolsoNumeroOperacion: text("reembolso_numero_operacion"),
    /** El turno del que sale el reembolso (egreso del arqueo). */
    turnoCajaId: uuid("turno_caja_id").references(() => turnoCaja.id),
    ...montos(),
    ...tiempos(),
    /** Quién la registró. Nulo solo en la cancelación automática del recojo (ADR 0021). */
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    check("devolucion_motivo_valido", enLista("motivo", MOTIVOS_DEVOLUCION)),
    check("devolucion_tipo_valido", enLista("tipo", TIPOS_DEVOLUCION)),
    // Sin usuario si y solo si es la cancelación automática del recojo (ADR 0021); que su venta sea
    // web lo verifica el trigger `devolucion_validar` de la 0040.
    check(
      "devolucion_creado_por_segun_motivo",
      sql`(${t.createdBy} IS NULL) = (${t.motivo} = 'recojo_vencido')`,
    ),
    check(
      "devolucion_condiciones",
      sql`${t.condicionesConfirmadas}
        OR ${t.motivo} IN ('falla', 'cancelacion', 'recojo_vencido', 'anticipo')`,
    ),
    check("devolucion_total_positivo", sql`${t.total} > 0`),
    check("devolucion_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    // El dinero vuelve solo por falla o al cancelar; en una venta web, además, a elección de la
    // clienta por la pasarela (pago-web.md, P15 y DW-11; el trigger exige que la venta sea web).
    check(
      "devolucion_reembolso_solo_falla",
      sql`${t.reembolsoMedioPago} IS NULL OR ${t.reembolsoMedioPago} = 'pasarela'
        OR ${t.motivo} IN ('falla', 'cancelacion', 'recojo_vencido', 'anticipo')`,
    ),
    // El adelanto de un pedido de personalización cancelado vuelve entero desde la caja, por el
    // medio que se elija (personalizacion.md §6.5): entra al arqueo como reembolso.
    check(
      "devolucion_anticipo_reembolsado",
      sql`${t.motivo} <> 'anticipo'
        OR (${t.reembolsoMedioPago} IS NOT NULL AND ${t.reembolsoMedioPago} <> 'pasarela'
          AND ${t.turnoCajaId} IS NOT NULL AND ${t.tipo} = 'total')`,
    ),
    // La pasarela devuelve a la tarjeta, no desde una caja: nunca es salida de un turno ni entra a
    // su arqueo, aunque la devolución se registre en una tienda (DW-11).
    check(
      "devolucion_pasarela_sin_turno",
      sql`${t.reembolsoMedioPago} IS NULL OR ${t.reembolsoMedioPago} <> 'pasarela'
        OR ${t.turnoCajaId} IS NULL`,
    ),
    // O se reembolsa (entero) o queda saldo, nunca las dos cosas ni ninguna.
    check(
      "devolucion_reembolso_o_saldo",
      sql`CASE WHEN ${t.reembolsoMedioPago} IS NULL
        THEN ${t.saldoVenceEn} IS NOT NULL AND ${t.reembolsoMonto} IS NULL
          AND ${t.reembolsoNumeroOperacion} IS NULL AND ${t.turnoCajaId} IS NULL
        ELSE ${t.saldoVenceEn} IS NULL AND ${t.reembolsoMonto} = ${t.total}
          AND (${t.turnoCajaId} IS NOT NULL OR ${t.reembolsoMedioPago} <> 'efectivo')
          AND (${t.reembolsoMedioPago} = 'efectivo') = (${t.reembolsoNumeroOperacion} IS NULL)
      END`,
    ),
    // Cancelar un pedido pagado siempre devuelve el dinero, fuera del arqueo: Yape o Plin en el
    // chat; la pasarela en la web (pago-web.md, DW-08; el trigger exige que la venta sea web).
    check(
      "devolucion_cancelacion_reembolsada",
      sql`${t.motivo} <> 'cancelacion'
        OR (${t.reembolsoMedioPago} IN ('yape', 'plin', 'pasarela') AND ${t.turnoCajaId} IS NULL
          AND ${t.tipo} = 'total')`,
    ),
    // El recojo vencido se devuelve entero por la pasarela, sin caja (pago-web.md, DW-06). El
    // número de operación es la transacción del cobro; la de la devolución queda en
    // `pago_pasarela.operacion_devolucion`.
    check(
      "devolucion_recojo_vencido_por_pasarela",
      sql`${t.motivo} <> 'recojo_vencido'
        OR (${t.reembolsoMedioPago} = 'pasarela' AND ${t.turnoCajaId} IS NULL
          AND ${t.tipo} = 'total')`,
    ),
    check(
      "devolucion_reembolso_medio_valido",
      sql`${t.reembolsoMedioPago} IS NULL OR ${enLista("reembolso_medio_pago", MEDIOS_REEMBOLSO)}`,
    ),
    index("devolucion_venta").on(t.ventaId),
    index("devolucion_turno").on(t.turnoCajaId),
    index("devolucion_almacen_idx").on(t.almacenId),
  ],
);

/**
 * Línea devuelta. Reingresa al costo de la línea de venta, no al promedio de hoy. Un trigger
 * impide devolver más de lo vendido menos lo ya devuelto.
 */
export const devolucionLinea = erp.table(
  "devolucion_linea",
  {
    id: idPrimario(),
    devolucionId: uuid("devolucion_id")
      .notNull()
      .references(() => devolucion.id),
    ventaLineaId: uuid("venta_linea_id")
      .notNull()
      .references(() => ventaLinea.id),
    cantidad: integer("cantidad").notNull(),
    /** Copiado de la línea de venta. */
    costoUnitario: costo("costo_unitario").notNull(),
    ...montos(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("devolucion_linea_una_por_linea").on(t.devolucionId, t.ventaLineaId),
    check("devolucion_linea_cantidad_positiva", sql`${t.cantidad} > 0`),
    check("devolucion_linea_costo_no_negativo", sql`${t.costoUnitario} >= 0`),
    check("devolucion_linea_total_positivo", sql`${t.total} > 0`),
    check("devolucion_linea_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    index("devolucion_linea_venta_linea").on(t.ventaLineaId),
  ],
);

// ── Comprobantes ────────────────────────────────────────────────────────────

/**
 * Boleta, factura o nota de crédito. Se crea `pendiente` en la transacción de la venta o de la
 * devolución; el envío a SUNAT es del paso 8. Solo cambian las columnas de estado ante SUNAT y
 * `por_dar_de_baja` (trigger).
 */
export const comprobante = erp.table(
  "comprobante",
  {
    id: idPrimario(),
    tipoDocumento: char("tipo_documento", { length: 2, enum: TIPOS_COMPROBANTE }).notNull(),
    serieId: uuid("serie_id")
      .notNull()
      .references(() => serie.id),
    serie: char("serie", { length: 4 }).notNull(),
    correlativo: integer("correlativo").notNull(),
    /** Fecha en hora de Lima. */
    fechaEmision: date("fecha_emision").notNull(),
    ventaId: uuid("venta_id").references(() => venta.id),
    devolucionId: uuid("devolucion_id").references(() => devolucion.id),
    comprobanteReferenciaId: uuid("comprobante_referencia_id").references(
      (): AnyPgColumn => comprobante.id,
    ),
    motivoNota: char("motivo_nota", { length: 2, enum: MOTIVOS_NOTA_CREDITO }),
    // Copia del cliente al emitir: si después se corrige el cliente, el comprobante no cambia.
    clienteTipoDocumento: char("cliente_tipo_documento", {
      length: 1,
      enum: TIPOS_DOCUMENTO_IDENTIDAD,
    }).notNull(),
    clienteNumeroDocumento: text("cliente_numero_documento").notNull(),
    clienteNombre: text("cliente_nombre").notNull(),
    clienteDireccion: text("cliente_direccion"),
    /**
     * Correo al que Nubefact envía el comprobante, solo si la cliente lo pidió y aceptó en caja
     * (Ley 29733; docs/modulos/facturacion.md, revisión del 2026-11-27). Se fija al emitir.
     */
    clienteEmail: text("cliente_email"),
    enviarAlCliente: boolean("enviar_al_cliente").notNull().default(false),
    moneda: char("moneda", { length: 3 }).notNull().default("PEN"),
    ...montos(),
    /**
     * Con IGV: el anticipo que regulariza (comprobante final de personalización, PZ-P1). Los
     * montos del comprobante ya lo tienen descontado.
     */
    totalAnticipo: dinero("total_anticipo").notNull().default("0"),
    /** El comprobante de anticipo que regulariza. */
    anticipoComprobanteId: uuid("anticipo_comprobante_id").references(
      (): AnyPgColumn => comprobante.id,
    ),
    // Estado ante SUNAT: lo único que cambia.
    estadoSunat: text("estado_sunat", { enum: ESTADOS_SUNAT }).notNull().default("pendiente"),
    codigoRespuesta: text("codigo_respuesta"),
    descripcionRespuesta: text("descripcion_respuesta"),
    hash: text("hash"),
    enlaceXml: text("enlace_xml"),
    enlaceCdr: text("enlace_cdr"),
    enlacePdf: text("enlace_pdf"),
    /** `cadena_para_codigo_qr` de Nubefact: se fija una vez, como el hash. */
    qrCadena: text("qr_cadena"),
    /** Ticket de SUNAT de la comunicación de baja: se fija una vez. */
    ticketBaja: text("ticket_baja"),
    /** La venta se anuló: se da de baja en el paso 8 (resumen diario o comunicación de baja). */
    porDarDeBaja: boolean("por_dar_de_baja").notNull().default(false),
    ...tiempos(),
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    unique("comprobante_serie_correlativo").on(t.serieId, t.correlativo),
    uniqueIndex("comprobante_una_por_venta")
      .on(t.ventaId)
      .where(sql`${t.ventaId} IS NOT NULL`),
    uniqueIndex("comprobante_una_por_devolucion")
      .on(t.devolucionId)
      .where(sql`${t.devolucionId} IS NOT NULL`),
    check("comprobante_tipo_valido", enLista("tipo_documento", TIPOS_COMPROBANTE)),
    // Sin usuario solo el comprobante de una venta (la venta web) o la nota de crédito de una
    // devolución; el trigger `comprobante_validar_creado_por` de la 0040 exige que esa devolución
    // sea la cancelación automática del recojo (ADR 0021).
    check(
      "comprobante_creado_por",
      sql`${t.createdBy} IS NOT NULL OR ${t.ventaId} IS NOT NULL OR ${t.devolucionId} IS NOT NULL`,
    ),
    check("comprobante_estado_sunat_valido", enLista("estado_sunat", ESTADOS_SUNAT)),
    check(
      "comprobante_cliente_tipo_valido",
      enLista("cliente_tipo_documento", TIPOS_DOCUMENTO_IDENTIDAD),
    ),
    check("comprobante_moneda", sql`${t.moneda} = 'PEN'`),
    check("comprobante_correlativo_rango", sql`${t.correlativo} BETWEEN 1 AND 99999999`),
    // El comprobante final de un pedido con el 100 % adelantado sale en S/ 0.00 (PZ-13).
    check(
      "comprobante_total_positivo",
      sql`${t.total} > 0 OR (${t.total} = 0 AND ${t.totalAnticipo} > 0)`,
    ),
    check(
      "comprobante_total_anticipo",
      sql`${t.totalAnticipo} >= 0
        AND (${t.anticipoComprobanteId} IS NULL) = (${t.totalAnticipo} = 0)`,
    ),
    check("comprobante_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    // Boleta o factura salen de una venta; la nota de crédito, de una devolución y con referencia.
    check(
      "comprobante_origen_segun_tipo",
      sql`CASE WHEN ${t.tipoDocumento} = '07'
        THEN ${t.devolucionId} IS NOT NULL AND ${t.ventaId} IS NULL
          AND ${t.comprobanteReferenciaId} IS NOT NULL AND ${t.motivoNota} IS NOT NULL
        ELSE ${t.ventaId} IS NOT NULL AND ${t.devolucionId} IS NULL
          AND ${t.comprobanteReferenciaId} IS NULL AND ${t.motivoNota} IS NULL
      END`,
    ),
    check(
      "comprobante_motivo_nota_valido",
      sql`${t.motivoNota} IS NULL OR ${enLista("motivo_nota", MOTIVOS_NOTA_CREDITO)}`,
    ),
    check(
      "comprobante_factura_con_ruc",
      sql`${t.tipoDocumento} <> '01' OR ${t.clienteTipoDocumento} = '6'`,
    ),
    check(
      "comprobante_envio_con_correo",
      sql`NOT ${t.enviarAlCliente} OR ${t.clienteEmail} IS NOT NULL`,
    ),
    check(
      "comprobante_correo_valido",
      sql`${t.clienteEmail} IS NULL OR (length(${t.clienteEmail}) <= 254 AND ${t.clienteEmail} LIKE '_%@_%._%')`,
    ),
    index("comprobante_fecha").on(t.fechaEmision),
    index("comprobante_estado_sunat").on(t.estadoSunat),
    index("comprobante_referencia").on(t.comprobanteReferenciaId),
  ],
);

/** Copia de lo que se declara a SUNAT (inmutable). */
export const comprobanteLinea = erp.table(
  "comprobante_linea",
  {
    id: idPrimario(),
    comprobanteId: uuid("comprobante_id")
      .notNull()
      .references(() => comprobante.id),
    /** Nulo solo en una línea de servicio (unidad `ZZ`). */
    skuId: uuid("sku_id").references(() => sku.id),
    descripcion: text("descripcion").notNull(),
    unidadMedida: text("unidad_medida", { enum: UNIDADES_MEDIDA }).notNull(),
    cantidad: integer("cantidad").notNull(),
    /** Sin IGV. */
    valorUnitario: costo("valor_unitario").notNull(),
    /** Con IGV. */
    precioUnitario: dinero("precio_unitario").notNull(),
    afectacionIgv: char("afectacion_igv", { length: 2, enum: AFECTACIONES_IGV }).notNull(),
    ...montos(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "comprobante_linea_servicio_sin_sku",
      sql`${t.skuId} IS NOT NULL OR ${t.unidadMedida} = 'ZZ'`,
    ),
    check("comprobante_linea_cantidad_positiva", sql`${t.cantidad} > 0`),
    check("comprobante_linea_unidad_valida", enLista("unidad_medida", UNIDADES_MEDIDA)),
    check("comprobante_linea_afectacion_valida", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check("comprobante_linea_total_positivo", sql`${t.total} > 0`),
    check("comprobante_linea_montos_cuadran", sql`${t.total} = ${t.baseImponible} + ${t.igv}`),
    index("comprobante_linea_comprobante").on(t.comprobanteId),
    index("comprobante_linea_sku_idx").on(t.skuId),
  ],
);

// ── Envíos a SUNAT ──────────────────────────────────────────────────────────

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
    comprobanteId: uuid("comprobante_id")
      .notNull()
      .references(() => comprobante.id),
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
    index("cola_facturacion_comprobante").on(t.comprobanteId),
    index("cola_facturacion_reanudada_por").on(t.reanudadaPor),
  ],
);
