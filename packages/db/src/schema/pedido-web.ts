import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { AFECTACIONES_IGV, sku } from "./catalogo";
import { cliente } from "./clientes";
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
import { cupon } from "./cupones";
import { almacen, local } from "./organizacion";
import { tokenServicio } from "./tienda";
import { usuario } from "./usuarios";
import { devolucion, TIPOS_COMPROBANTE_VENTA, venta } from "./ventas";

// docs/modulos/pedido-web.md, sección 6 (migración 0039), y pago-web.md, sección 7 (migración
// 0040). Las listas repiten las de @aspire/core (tienda/pedido-web.ts y tienda/pago-web.ts).

export const ESTADOS_PEDIDO_WEB = [
  "esperando_pago",
  "pagado",
  "despachado",
  "vencido",
  "cancelado",
] as const;
export const MOTIVOS_CANCELACION_WEB = [
  "abandono",
  "pago_rechazado",
  // Desde el pago (pago-web.md, sección 7): ya hubo un cobro, que se devuelve.
  "pago_tardio_sin_stock",
  "recojo_vencido",
  "cancelado_erp",
] as const;
export const MOTIVOS_ENVIO_WEB = ["tarifa", "monto", "cupon", "recojo"] as const;
/** Catálogo SUNAT 06 que admite la web: DNI, carné de extranjería y RUC (punto 10). */
export const DOCUMENTOS_PEDIDO_WEB = ["1", "4", "6"] as const;

export const pedidoWebNumeroSecuencia = erp.sequence("pedido_web_numero_seq", { startWith: 1 });

const lleno = (columna: string) => sql.raw(`btrim(coalesce(${columna}, '')) <> ''`);

/**
 * Pedido que crea la tienda web por la API. Nace en `esperando_pago` con su reserva de 30 min.
 * Guarda el documento y el contacto que llegaron: la ficha del cliente se busca o crea al pagar
 * (PW2), así que `cliente_id` y `venta_id` quedan nulos hasta la ola 5. Datos personales
 * (Ley 29733): el rol de la API los inserta pero no los lee.
 */
export const pedidoWeb = erp.table(
  "pedido_web",
  {
    id: idPrimario(),
    numero: numeroLegible("PW", "pedido_web_numero_seq"),
    /** El id del pedido en la tienda: uno por pedido (PW6). */
    pedidoTiendaId: uuid("pedido_tienda_id").notNull().unique(),
    /** El token de servicio con que se creó. */
    tokenId: uuid("token_id")
      .notNull()
      .references(() => tokenServicio.id),
    estado: text("estado", { enum: ESTADOS_PEDIDO_WEB }).notNull().default("esperando_pago"),
    tipoDocumento: char("tipo_documento", { length: 1, enum: DOCUMENTOS_PEDIDO_WEB }).notNull(),
    numeroDocumento: text("numero_documento").notNull(),
    nombre: text("nombre").notNull(),
    correo: text("correo").notNull(),
    telefono: text("telefono").notNull(),
    /** La cuenta de la clienta en la tienda. Nula solo si se anonimizó (clientes.md 14.7; 0063). */
    clienteWebId: uuid("cliente_web_id"),
    /** Cuándo aceptó el tratamiento de sus datos en la tienda (Ley 29733). */
    consentimientoEn: marcaTiempo("consentimiento_en").notNull(),
    tipoComprobante: char("tipo_comprobante", {
      length: 2,
      enum: TIPOS_COMPROBANTE_VENTA,
    }).notNull(),
    /** Solo factura. */
    razonSocial: text("razon_social"),
    entrega: text("entrega", { enum: ["despacho", "recojo"] }).notNull(),
    localRecojoId: uuid("local_recojo_id").references(() => local.id),
    direccion: text("direccion"),
    referencia: text("referencia"),
    /** Ubigeo INEI del distrito (solo despacho). */
    ubigeo: char("ubigeo", { length: 6 }),
    almacenOrigenId: uuid("almacen_origen_id")
      .notNull()
      .references(() => almacen.id),
    /** Lo que costaría el envío sin nada gratis, con IGV. */
    costoEnvio: dinero("costo_envio").notNull(),
    /** Lo que se descontó del envío (por monto o por cupón). */
    descuentoEnvio: dinero("descuento_envio").notNull(),
    motivoEnvio: text("motivo_envio", { enum: MOTIVOS_ENVIO_WEB }).notNull(),
    cuponId: uuid("cupon_id").references((): AnyPgColumn => cupon.id),
    /** Productos con el cupón + envío que paga la clienta, con IGV. */
    total: dinero("total").notNull(),
    venceEn: marcaTiempo("vence_en").notNull(),
    motivoCancelacion: text("motivo_cancelacion", { enum: MOTIVOS_CANCELACION_WEB }),
    canceladoEn: marcaTiempo("cancelado_en"),
    /** Desde el pago (ola 5). */
    clienteId: uuid("cliente_id").references(() => cliente.id),
    ventaId: uuid("venta_id").references(() => venta.id),
    /** Cuándo se confirmó el pago (pago-web.md, regla 4); cuenta los días del recojo (P12). */
    pagadoEn: marcaTiempo("pagado_en"),
    /** Courier o motorizado y su guía (despacho a domicilio, 5.2). */
    courier: text("courier"),
    guiaCourier: text("guia_courier"),
    despachadoPor: uuid("despachado_por").references(() => usuario.id),
    despachadoEn: marcaTiempo("despachado_en"),
    /** Cuándo salió el recordatorio del recojo (día 5, P12): no se manda dos veces. */
    recordatorioRecojoEn: marcaTiempo("recordatorio_recojo_en"),
    /** Quién lo canceló desde el ERP; nulo si lo canceló la tienda o una tarea automática. */
    canceladoPor: uuid("cancelado_por").references(() => usuario.id),
    /** La nota de crédito de un pedido pagado que se canceló. */
    devolucionId: uuid("devolucion_id").references(() => devolucion.id),
    /**
     * La reserva cambió y el nivel de sus SKU para la web aún no se recalculó. El rol de la API no
     * emite eventos: lo hace la tarea del worker (cada minuto), que la vuelve a `false`.
     */
    nivelesPendientes: boolean("niveles_pendientes").notNull().default(true),
    ...tiempos(),
  },
  (t) => [
    check("pedido_web_estado_valido", enLista("estado", ESTADOS_PEDIDO_WEB)),
    check("pedido_web_documento_valido", enLista("tipo_documento", DOCUMENTOS_PEDIDO_WEB)),
    check(
      "pedido_web_documento_formato",
      sql`(${t.tipoDocumento} = '1' AND ${t.numeroDocumento} ~ '^[0-9]{8}$')
        OR (${t.tipoDocumento} = '6' AND ${t.numeroDocumento} ~ '^[0-9]{11}$')
        OR (${t.tipoDocumento} = '4' AND ${t.numeroDocumento} ~ '^[A-Za-z0-9]{9,12}$')`,
    ),
    check(
      "pedido_web_tipo_comprobante_valido",
      enLista("tipo_comprobante", TIPOS_COMPROBANTE_VENTA),
    ),
    check("pedido_web_entrega_valida", enLista("entrega", ["despacho", "recojo"])),
    check("pedido_web_motivo_envio_valido", enLista("motivo_envio", MOTIVOS_ENVIO_WEB)),
    check(
      "pedido_web_contacto",
      sql`btrim(${t.nombre}) <> '' AND btrim(${t.correo}) <> '' AND btrim(${t.telefono}) <> ''`,
    ),
    // Solo un pedido anonimizado se queda sin la cuenta web (CA-18).
    check(
      "pedido_web_cuenta_salvo_anonimizado",
      sql`${t.clienteWebId} IS NOT NULL OR (${t.nombre} = 'Cliente anonimizado'
        AND ${t.correo} = '—' AND ${t.telefono} = '—' AND ${t.numeroDocumento} ~ '^0+$')`,
    ),
    // Factura: RUC y razón social. Boleta: sin razón social.
    check(
      "pedido_web_factura_con_ruc",
      sql`CASE ${t.tipoComprobante}
        WHEN '01' THEN ${t.tipoDocumento} = '6' AND ${lleno("razon_social")}
        ELSE ${t.razonSocial} IS NULL
      END`,
    ),
    // Despacho: dirección y ubigeo, sin local. Recojo: local, sin dirección ni envío.
    check(
      "pedido_web_entrega_segun_tipo",
      sql`CASE ${t.entrega}
        WHEN 'despacho' THEN ${lleno("direccion")} AND ${t.ubigeo} ~ '^[0-9]{6}$'
          AND ${t.localRecojoId} IS NULL AND ${t.motivoEnvio} <> 'recojo'
        ELSE ${t.localRecojoId} IS NOT NULL AND ${t.direccion} IS NULL AND ${t.referencia} IS NULL
          AND ${t.ubigeo} IS NULL AND ${t.costoEnvio} = 0 AND ${t.motivoEnvio} = 'recojo'
      END`,
    ),
    // Con tarifa se cobra entera; gratis por monto o por cupón se descuenta toda; recojo, 0.
    check(
      "pedido_web_envio_coherente",
      sql`${t.costoEnvio} >= 0
        AND CASE ${t.motivoEnvio}
          WHEN 'tarifa' THEN ${t.descuentoEnvio} = 0
          WHEN 'recojo' THEN ${t.costoEnvio} = 0 AND ${t.descuentoEnvio} = 0
          ELSE ${t.descuentoEnvio} = ${t.costoEnvio}
        END
        AND (${t.motivoEnvio} <> 'cupon' OR ${t.cuponId} IS NOT NULL)`,
    ),
    check("pedido_web_total_no_negativo", sql`${t.total} >= 0`),
    check(
      "pedido_web_cancelacion_completa",
      sql`(${t.estado} = 'cancelado') = (${t.motivoCancelacion} IS NOT NULL)
        AND (${t.estado} = 'cancelado') = (${t.canceladoEn} IS NOT NULL)`,
    ),
    check(
      "pedido_web_venta_si_pagado",
      sql`(${t.estado} IN ('pagado', 'despachado')) = (${t.ventaId} IS NOT NULL) OR ${t.estado} = 'cancelado'`,
    ),
    check(
      "pedido_web_motivo_cancelacion_valido",
      sql`${t.motivoCancelacion} IS NULL OR ${enLista("motivo_cancelacion", MOTIVOS_CANCELACION_WEB)}`,
    ),
    // Con venta, la hora del pago; sin venta, ni hora ni nota de crédito.
    check(
      "pedido_web_pagado_en_con_venta",
      sql`(${t.ventaId} IS NOT NULL) = (${t.pagadoEn} IS NOT NULL)
        AND (${t.devolucionId} IS NULL OR ${t.ventaId} IS NOT NULL)`,
    ),
    // Como el chat: despachado con quién y cuándo; a domicilio, con courier y guía.
    check(
      "pedido_web_despacho_completo",
      sql`(${t.estado} = 'despachado') = (${t.despachadoPor} IS NOT NULL)
        AND (${t.estado} = 'despachado') = (${t.despachadoEn} IS NOT NULL)
        AND (${t.estado} <> 'despachado' OR ${t.entrega} = 'recojo'
          OR (${lleno("courier")} AND ${lleno("guia_courier")}))`,
    ),
    // Los motivos que nacen de un cobro solo valen con venta; los de la tienda, sin venta.
    check(
      "pedido_web_motivo_segun_cobro",
      sql`${t.motivoCancelacion} IS NULL
        OR (${t.motivoCancelacion} IN ('recojo_vencido', 'cancelado_erp')) = (${t.ventaId} IS NOT NULL)`,
    ),
    check(
      "pedido_web_cancelado_por_erp",
      sql`${t.canceladoPor} IS NULL OR ${t.motivoCancelacion} = 'cancelado_erp'`,
    ),
    index("pedido_web_estado_vence").on(t.estado, t.venceEn),
    index("pedido_web_niveles_pendientes")
      .on(t.id)
      .where(sql`${t.nivelesPendientes}`),
    index("pedido_web_token").on(t.tokenId),
    index("pedido_web_almacen_origen").on(t.almacenOrigenId),
    index("pedido_web_local_recojo").on(t.localRecojoId),
    index("pedido_web_cupon").on(t.cuponId),
    index("pedido_web_cliente").on(t.clienteId),
    // Los pedidos sin ficha de quien pide borrar sus datos (clientes.md 14.8, C17).
    index("pedido_web_documento_sin_ficha")
      .on(t.tipoDocumento, sql`upper(${t.numeroDocumento})`)
      .where(sql`${t.clienteId} IS NULL AND ${t.clienteWebId} IS NOT NULL`),
    index("pedido_web_venta").on(t.ventaId),
    index("pedido_web_despachado_por").on(t.despachadoPor),
    index("pedido_web_cancelado_por").on(t.canceladoPor),
    index("pedido_web_devolucion").on(t.devolucionId),
  ],
);

/** Línea del pedido web. Se inserta con el pedido y no cambia. */
export const pedidoWebLinea = erp.table(
  "pedido_web_linea",
  {
    id: idPrimario(),
    pedidoId: uuid("pedido_id")
      .notNull()
      .references(() => pedidoWeb.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    /** Precio de lista base desde 1 unidad, con IGV. */
    precioUnitario: dinero("precio_unitario").notNull(),
    descuento: dinero("descuento").notNull().default("0"),
    /** El cupón que dio el descuento (nulo si no participa). */
    cuponId: uuid("cupon_id").references((): AnyPgColumn => cupon.id),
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
    unique("pedido_web_linea_un_sku").on(t.pedidoId, t.skuId),
    check("pedido_web_linea_cantidad", sql`${t.cantidad} BETWEEN 1 AND 10`),
    check("pedido_web_linea_precio_positivo", sql`${t.precioUnitario} > 0`),
    check("pedido_web_linea_descuento_no_negativo", sql`${t.descuento} >= 0`),
    check(
      "pedido_web_linea_descuento_con_cupon",
      sql`(${t.descuento} > 0) = (${t.cuponId} IS NOT NULL)`,
    ),
    check("pedido_web_linea_afectacion_valida", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check("pedido_web_linea_total_positivo", sql`${t.total} > 0`),
    check(
      "pedido_web_linea_montos_cuadran",
      sql`${t.total} = ${t.baseImponible} + ${t.igv}
        AND ${t.total} = ${t.precioUnitario} * ${t.cantidad} - ${t.descuento}`,
    ),
    index("pedido_web_linea_sku").on(t.skuId),
    index("pedido_web_linea_cupon").on(t.cuponId),
  ],
);

/**
 * Respuesta guardada de una solicitud con `Idempotency-Key` (pedido-web.md, regla 8). La clave
 * vale por token. La respuesta no lleva datos personales. Se borra a los 30 días (PW4).
 */
export const claveIdempotencia = erp.table(
  "clave_idempotencia",
  {
    tokenId: uuid("token_id")
      .notNull()
      .references(() => tokenServicio.id),
    clave: uuid("clave").notNull(),
    ruta: text("ruta").notNull(),
    /** SHA-256 en hexadecimal del cuerpo con las claves ordenadas. */
    hashCuerpo: char("hash_cuerpo", { length: 64 }).notNull(),
    estadoHttp: integer("estado_http").notNull(),
    respuesta: jsonb("respuesta").notNull(),
    creadaEn: marcaTiempo("creada_en").notNull().defaultNow(),
    venceEn: marcaTiempo("vence_en").notNull(),
  },
  (t) => [
    primaryKey({ name: "clave_idempotencia_pk", columns: [t.tokenId, t.clave] }),
    check("clave_idempotencia_hash_formato", sql`${t.hashCuerpo} ~ '^[0-9a-f]{64}$'`),
    check("clave_idempotencia_estado_valido", sql`${t.estadoHttp} IN (201, 409, 422)`),
    check("clave_idempotencia_vence_despues", sql`${t.venceEn} > ${t.creadaEn}`),
    index("clave_idempotencia_vence").on(t.venceEn),
  ],
);

// ── Pago por la pasarela (pago-web.md, sección 7; migración 0040) ─────────────

export const PROVEEDORES_PASARELA = ["simulador", "izipay"] as const;
export const TIPOS_PAGO_PASARELA = ["cobro", "devolucion"] as const;
export const ESTADOS_PAGO_PASARELA = [
  // Cobro: lo que dijo el aviso firmado.
  "aprobado",
  "rechazado",
  // Devolución: pedida, mandada, falló tres veces o la hizo el admin en el panel (P14).
  "pendiente",
  "enviada",
  "fallida",
  "hecha_a_mano",
] as const;
export const RESULTADOS_PAGO_PASARELA = [
  "pagado",
  "repetido",
  "tardio_sin_stock",
  "a_revisar",
  "doble",
  "rechazado",
] as const;

/** Cómo cerró el `admin` un cobro «a revisar» (pago-web.md, sección 12; migración 0062). */
export const RESOLUCIONES_COBRO = ["devuelto", "atendido"] as const;

/**
 * Un cobro que avisó la pasarela (con firma válida) o una devolución que el ERP le pide. Genérica
 * para cualquier pasarela (P16). Sin datos personales: ni correo, ni nombre, ni número de tarjeta
 * (regla 10); de la tarjeta, solo la marca y los 4 últimos dígitos (P8). El mismo cobro
 * (`proveedor`, `transaccion_id`) no entra dos veces (regla 2). Desde la 0041 un cobro admite varias
 * devoluciones (parciales, DW-11): cada una es única por su devolución de origen (`devolucion_id`),
 * la devolución completa sin devolución de origen (pago doble o tardío) es una sola por cobro, y la
 * suma de lo devuelto nunca pasa lo cobrado (trigger `pago_pasarela_devolucion_tope`).
 */
export const pagoPasarela = erp.table(
  "pago_pasarela",
  {
    id: idPrimario(),
    proveedor: text("proveedor", { enum: PROVEEDORES_PASARELA }).notNull(),
    pedidoWebId: uuid("pedido_web_id")
      .notNull()
      .references(() => pedidoWeb.id),
    /**
     * Por defecto `cobro`: el rol de la API no tiene permiso sobre esta columna, así que solo puede
     * registrar cobros; una devolución (dinero que sale) solo la crea el ERP.
     */
    tipo: text("tipo", { enum: TIPOS_PAGO_PASARELA }).notNull().default("cobro"),
    /** La transacción de la pasarela; en una devolución, la del cobro que se devuelve. */
    transaccionId: text("transaccion_id").notNull(),
    estado: text("estado", { enum: ESTADOS_PAGO_PASARELA }).notNull(),
    monto: dinero("monto").notNull(),
    moneda: char("moneda", { length: 3 }).notNull(),
    marcaTarjeta: text("marca_tarjeta"),
    ultimosDigitos: char("ultimos_digitos", { length: 4 }),
    /** Qué hizo el worker con el cobro; nulo mientras no lo procesa (y en una devolución). */
    resultado: text("resultado", { enum: RESULTADOS_PAGO_PASARELA }),
    /**
     * El número de la devolución en la pasarela: el que devolvió al pedirla o el que anotó el admin
     * al hacerla a mano (P14). En un cobro, solo si el admin lo cerró como `devuelto` (0062).
     */
    operacionDevolucion: text("operacion_devolucion"),
    recibidoEn: marcaTiempo("recibido_en").notNull().defaultNow(),
    procesadoEn: marcaTiempo("procesado_en"),
    intentos: integer("intentos").notNull().default(0),
    /** Motivo corto, sin datos personales (un código, nunca el cuerpo del aviso). */
    ultimoError: text("ultimo_error"),
    /**
     * La devolución de una devolución: el admin que la hizo a mano (P14). En un cobro «a revisar»:
     * el admin que lo cerró (0041), con `resuelto_en` y `motivo_resolucion`.
     */
    resueltoPor: uuid("resuelto_por").references(() => usuario.id),
    resueltoEn: marcaTiempo("resuelto_en"),
    /** Por qué se cerró un cobro «a revisar» (0041). Sin datos personales. */
    motivoResolucion: text("motivo_resolucion"),
    /**
     * Cómo terminó un cobro «a revisar» (0062): se devolvió el dinero o se atendió de otra forma.
     * Nula si sigue abierto o si se cerró antes de la 0062; en los nuevos la exige `core`.
     */
    resolucion: text("resolucion", { enum: RESOLUCIONES_COBRO }),
    /**
     * La devolución (nota de crédito) que origina esta devolución por la pasarela: la devolución en
     * tienda (DW-11) o la cancelación del pedido (DW-06, DW-08). Nula en la devolución completa de un
     * cobro sin venta (pago doble, pago tardío sin stock). Solo en `tipo = 'devolucion'` (0041).
     */
    devolucionId: uuid("devolucion_id").references(() => devolucion.id),
    ...tiempos(),
  },
  (t) => [
    // Regla 2: un cobro por transacción.
    uniqueIndex("pago_pasarela_cobro_unico")
      .on(t.proveedor, t.transaccionId)
      .where(sql`${t.tipo} = 'cobro'`),
    // Una devolución por la pasarela por cada devolución de origen (varias parciales por cobro).
    uniqueIndex("pago_pasarela_devolucion_unica")
      .on(t.devolucionId)
      .where(sql`${t.devolucionId} IS NOT NULL`),
    // La devolución completa de un cobro sin venta: una sola por cobro.
    uniqueIndex("pago_pasarela_devolucion_completa_unica")
      .on(t.proveedor, t.transaccionId)
      .where(sql`${t.tipo} = 'devolucion' AND ${t.devolucionId} IS NULL`),
    check("pago_pasarela_proveedor_valido", enLista("proveedor", PROVEEDORES_PASARELA)),
    check("pago_pasarela_tipo_valido", enLista("tipo", TIPOS_PAGO_PASARELA)),
    check(
      "pago_pasarela_estado_segun_tipo",
      sql`CASE ${t.tipo}
        WHEN 'cobro' THEN ${t.estado} IN ('aprobado', 'rechazado')
          AND ${t.devolucionId} IS NULL
          AND (${t.resueltoPor} IS NULL OR ${t.resultado} = 'a_revisar')
        ELSE ${t.estado} IN ('pendiente', 'enviada', 'fallida', 'hecha_a_mano')
          AND ${t.resultado} IS NULL AND ${t.motivoResolucion} IS NULL
      END`,
    ),
    check(
      "pago_pasarela_resultado_valido",
      sql`${t.resultado} IS NULL OR ${enLista("resultado", RESULTADOS_PAGO_PASARELA)}`,
    ),
    // Un rechazo solo se registra; un aprobado nunca termina «rechazado».
    check(
      "pago_pasarela_resultado_segun_estado",
      sql`${t.resultado} IS NULL OR (${t.estado} = 'rechazado') = (${t.resultado} = 'rechazado')`,
    ),
    check(
      "pago_pasarela_procesado_con_resultado",
      sql`${t.tipo} = 'devolucion' OR (${t.resultado} IS NULL) = (${t.procesadoEn} IS NULL)`,
    ),
    check(
      "pago_pasarela_hecha_a_mano",
      sql`${t.tipo} = 'cobro' OR ((${t.estado} = 'hecha_a_mano') = (${t.resueltoPor} IS NOT NULL)
        AND (${t.estado} <> 'hecha_a_mano' OR ${lleno("operacion_devolucion")}))`,
    ),
    // Quién resolvió va con cuándo; el cobro «a revisar» cerrado, con su motivo.
    check(
      "pago_pasarela_resolucion_completa",
      sql`(${t.resueltoPor} IS NULL) = (${t.resueltoEn} IS NULL)
        AND (${t.tipo} = 'devolucion' OR (${t.resueltoPor} IS NULL) = (${t.motivoResolucion} IS NULL))
        AND (${t.motivoResolucion} IS NULL
          OR (${lleno("motivo_resolucion")} AND char_length(${t.motivoResolucion}) <= 300))`,
    ),
    check(
      "pago_pasarela_resolucion_valida",
      sql`${t.resolucion} IS NULL OR ${enLista("resolucion", RESOLUCIONES_COBRO)}`,
    ),
    // Cómo terminó un cobro va con quién lo cerró; «devuelto», con el número de la devolución.
    check(
      "pago_pasarela_resolucion_cobro",
      sql`CASE ${t.tipo}
        WHEN 'cobro' THEN (${t.resolucion} IS NULL OR ${t.resueltoPor} IS NOT NULL)
          AND (coalesce(${t.resolucion}, '') = 'devuelto') = (${t.operacionDevolucion} IS NOT NULL)
          AND (${t.operacionDevolucion} IS NULL
            OR (${lleno("operacion_devolucion")} AND char_length(${t.operacionDevolucion}) <= 60))
        ELSE ${t.resolucion} IS NULL
      END`,
    ),
    check("pago_pasarela_monto_positivo", sql`${t.monto} > 0`),
    check("pago_pasarela_moneda_formato", sql`${t.moneda} ~ '^[A-Z]{3}$'`),
    check("pago_pasarela_transaccion_no_vacia", sql`btrim(${t.transaccionId}) <> ''`),
    check(
      "pago_pasarela_ultimos_digitos",
      sql`${t.ultimosDigitos} IS NULL OR ${t.ultimosDigitos} ~ '^[0-9]{4}$'`,
    ),
    check("pago_pasarela_intentos_no_negativo", sql`${t.intentos} >= 0`),
    index("pago_pasarela_pedido").on(t.pedidoWebId),
    index("pago_pasarela_resuelto_por").on(t.resueltoPor),
    // El tope de devoluciones suma las de un cobro.
    index("pago_pasarela_devoluciones_de_cobro")
      .on(t.proveedor, t.transaccionId)
      .where(sql`${t.tipo} = 'devolucion'`),
    // El worker busca los cobros sin procesar y las devoluciones por mandar.
    index("pago_pasarela_por_procesar")
      .on(t.recibidoEn)
      .where(sql`${t.tipo} = 'cobro' AND ${t.resultado} IS NULL`),
    index("pago_pasarela_devoluciones_pendientes")
      .on(t.createdAt)
      .where(sql`${t.tipo} = 'devolucion' AND ${t.estado} = 'pendiente'`),
  ],
);
