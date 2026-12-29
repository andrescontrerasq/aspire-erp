import { z } from "zod";
import { FechaHora, Monto, NivelDisponibilidad, NumeroPedidoWeb, Uuid } from "./comunes";
import { esquemaEvento } from "./eventos";

// API tienda → ERP (docs/modulos/tienda.md, sección 5). Las respuestas se arman
// con estos tipos, nunca con filas de la base: costos y márgenes no salen
// (sección 7). Por eso el envío de una respuesta se llama `envio`, sin «costo».

const MAX_LINEAS = 50;
/** Máximo de unidades de un SKU en un pedido web (pedido-web.md, PW7). */
export const MAX_UNIDADES_POR_SKU_WEB = 10;

// ── POST /v1/disponibilidad ─────────────────────────────────────────────────

const TipoDocumento = z.enum(["dni", "ce", "ruc"]);

/** Código del cupón que escribió la clienta. */
const CodigoCupon = z.string().min(1).max(40);

// Con `cupon` (tienda.md 9.4; pedido-web.md sección 7, punto 6) devuelve el descuento que daría,
// sin reservar uso. El documento es opcional: sin él no se revisan los usos por cliente.
export const solicitudDisponibilidad = z
  .strictObject({
    lineas: z
      .array(z.strictObject({ sku_id: Uuid, cantidad: z.number().int().positive() }))
      .min(1)
      .max(MAX_LINEAS),
    cupon: CodigoCupon.optional(),
    documento: z
      .strictObject({ tipo_documento: TipoDocumento, numero_documento: z.string().min(1).max(15) })
      .optional(),
  })
  .refine((s) => s.documento === undefined || s.cupon !== undefined, {
    message: "El documento solo se manda con un cupón",
    path: ["documento"],
  });

export const respuestaDisponibilidad = z.strictObject({
  lineas: z
    .array(
      z.strictObject({
        sku_id: Uuid,
        precio: Monto,
        nivel: NivelDisponibilidad,
        /** Solo con cupón: el descuento de la línea y si participa (sin decir por qué no, PW8). */
        descuento: Monto.optional(),
        participa_cupon: z.boolean().optional(),
      }),
    )
    .max(MAX_LINEAS),
  /** Si el pedido completo cabe en un solo almacén (sin decir cuál ni cuánto hay). */
  cabe_en_un_almacen: z.boolean(),
  /** Por tienda activa, si tiene el pedido completo para recogerlo (recojo-tienda.md, R2). */
  recojo: z.array(z.strictObject({ local_id: Uuid, disponible: z.boolean() })),
  /** Solo con cupón. `envio_gratis` se aplica al crear el pedido si el envío no es ya gratis. */
  cupon: z
    .strictObject({ tipo: z.enum(["descuento", "envio_gratis"]), descuento: Monto })
    .optional(),
});

// ── GET /v1/locales ─────────────────────────────────────────────────────────

/** Las tiendas activas donde se recoge un pedido, en orden de código (recojo-tienda.md, 2.1). */
export const respuestaLocales = z.strictObject({
  locales: z.array(
    z.strictObject({
      id: Uuid,
      nombre: z.string().min(1),
      direccion: z.string().min(1),
      ubigeo: z.string().regex(/^\d{6}$/),
      /** Texto libre; `null` si la tienda no lo tiene guardado. */
      horario: z.string().min(1).max(200).nullable(),
    }),
  ),
});

// ── POST /v1/pedidos ────────────────────────────────────────────────────────

const datosCliente = {
  nombre: z.string().min(1),
  correo: z.email(),
  telefono: z.string().regex(/^\+?\d{7,15}$/),
  /** Id de la cuenta en la tienda. */
  cliente_web_id: Uuid,
  /** Ley 29733: la tienda informa que la clienta aceptó y cuándo. */
  consentimiento: z.strictObject({ aceptado: z.literal(true), en: FechaHora }),
};

/** Todo pedido web exige documento (punto 10): la web no vende a «VARIOS». */
const cliente = z.discriminatedUnion("tipo_documento", [
  z.strictObject({
    tipo_documento: z.literal("dni"),
    numero_documento: z.string().regex(/^\d{8}$/),
    ...datosCliente,
  }),
  z.strictObject({
    tipo_documento: z.literal("ce"),
    numero_documento: z.string().regex(/^[A-Za-z0-9]{9,12}$/),
    ...datosCliente,
  }),
  z.strictObject({
    tipo_documento: z.literal("ruc"),
    numero_documento: z.string().regex(/^\d{11}$/),
    ...datosCliente,
  }),
]);

const comprobante = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("boleta") }),
  z.strictObject({ tipo: z.literal("factura"), razon_social: z.string().min(1) }),
]);

const entrega = z.discriminatedUnion("tipo", [
  // Por ubigeo, el mismo con que se cotiza el envío (pedido-web.md, PW3).
  z.strictObject({
    tipo: z.literal("despacho"),
    direccion: z.string().min(1).max(200),
    referencia: z.string().min(1).max(200).optional(),
    /** Ubigeo INEI del distrito (6 dígitos). */
    ubigeo: z.string().regex(/^\d{6}$/),
  }),
  // En un recojo no viaja dirección: solo lo necesario (Ley 29733).
  z.strictObject({ tipo: z.literal("recojo"), local_id: Uuid }),
]);

export const solicitudPedido = z
  .strictObject({
    pedido_tienda_id: Uuid,
    lineas: z
      .array(
        z.strictObject({
          sku_id: Uuid,
          cantidad: z.number().int().positive().max(MAX_UNIDADES_POR_SKU_WEB),
          precio_unitario_esperado: Monto,
        }),
      )
      .min(1)
      .max(MAX_LINEAS),
    cliente,
    comprobante,
    entrega,
    cupon: CodigoCupon.optional(),
    /** Solo sirve para comparar: el ERP recalcula el envío (sección 5.3). */
    costo_envio_esperado: Monto,
    total_esperado: Monto,
  })
  .refine((p) => p.comprobante.tipo !== "factura" || p.cliente.tipo_documento === "ruc", {
    message: "La factura exige el RUC del cliente",
    path: ["comprobante"],
  });

export const respuestaPedidoCreado = z.strictObject({
  pedido_id: NumeroPedidoWeb,
  vence_en: FechaHora,
  lineas: z
    .array(
      z.strictObject({
        sku_id: Uuid,
        cantidad: z.number().int().positive(),
        precio_unitario: Monto,
        descuento: Monto,
        total: Monto,
        /** Falso = «no participa de la promoción», sin el motivo (PW8). */
        participa_cupon: z.boolean(),
      }),
    )
    .max(MAX_LINEAS),
  /** Lo que descuenta el cupón: productos y, si fue gratis por cupón, el envío. */
  descuento: Monto,
  envio: Monto,
  motivo_envio: z.enum(["tarifa", "monto", "cupon", "recojo"]),
  /** Falso si no hubo cupón o no se aplicó (el envío ya era gratis por monto). */
  cupon_aplicado: z.boolean(),
  total: Monto,
});

// ── POST /v1/envio/cotizacion ───────────────────────────────────────────────
// docs/modulos/envios.md, sección 7 (E3): la tienda confirma el envío antes de pagar con la
// misma función que usará el pedido. `total_productos` ya va con el cupón (lo calcula la
// tienda). El envío gratis por cupón no se cotiza aquí: lo aplica el pedido.

export const solicitudCotizacionEnvio = z.discriminatedUnion("entrega", [
  z.strictObject({
    entrega: z.literal("despacho"),
    /** Ubigeo INEI del distrito de entrega (6 dígitos). */
    ubigeo: z.string().regex(/^\d{6}$/),
    total_productos: Monto,
  }),
  z.strictObject({ entrega: z.literal("recojo"), total_productos: Monto }),
]);

/** `envio` es lo que paga la clienta: «0.00» si es gratis por monto o si recoge en tienda. */
export const respuestaCotizacionEnvio = z.strictObject({
  envio: Monto,
  motivo: z.enum(["tarifa", "monto", "recojo"]),
  plazo: z
    .strictObject({
      dias_min: z.number().int().min(1).max(30),
      dias_max: z.number().int().min(1).max(30),
      /** «1 a 2 días hábiles». */
      texto: z.string().min(1),
    })
    .nullable(),
});

// ── Errores ─────────────────────────────────────────────────────────────────

const mensaje = z.string().min(1);

/** Errores de negocio de los puntos en la web (puntos.md, sección 10, regla 4 de la API). */
export const ERRORES_PUNTOS = [
  "puntos_invalidos",
  "puntos_minimo",
  "puntos_multiplo",
  "puntos_tope",
  "puntos_saldo_insuficiente",
  "puntos_sin_correo",
  "puntos_sin_codigo",
  "puntos_codigo_incorrecto",
  "puntos_codigo_vencido",
  "puntos_codigo_usado",
  "puntos_codigo_bloqueado",
  "puntos_ya_canjeado",
  "puntos_no_inscrito",
  "puntos_ya_inscrito",
  "puntos_documento",
  "puntos_terminos",
  "puntos_otro_documento",
  "pedido_no_editable",
] as const;

export const errorApi = z.discriminatedUnion("error", [
  z.strictObject({
    error: z.literal("sin_stock"),
    mensaje,
    // Nivel por línea, nunca la cantidad.
    detalle: z
      .strictObject({
        lineas: z.array(z.strictObject({ sku_id: Uuid, nivel: NivelDisponibilidad })),
      })
      .optional(),
  }),
  z.strictObject({
    error: z.literal("precio_cambio"),
    mensaje,
    // Los montos vigentes, para que la clienta vuelva a confirmar.
    detalle: z
      .strictObject({
        lineas: z.array(z.strictObject({ sku_id: Uuid, precio_unitario: Monto })),
        envio: Monto,
        total: Monto,
      })
      .optional(),
  }),
  z.strictObject({
    error: z.literal("cupon_invalido"),
    mensaje,
    detalle: z.strictObject({ motivo: z.string().min(1) }).optional(),
  }),
  z.strictObject({ error: z.literal("sin_almacen_unico"), mensaje }),
  // El destino no está en ninguna zona activa con tarifa (envios.md, regla 3).
  z.strictObject({ error: z.literal("envio_sin_cobertura"), mensaje }),
  z.strictObject({ error: z.literal("clave_reutilizada"), mensaje }),
  // Ya hay un pedido con ese `pedido_tienda_id` (PW6).
  z.strictObject({
    error: z.literal("pedido_ya_existe"),
    mensaje,
    detalle: z.strictObject({ pedido_id: NumeroPedidoWeb }),
  }),
  // Un pedido pagado no se cancela por la API: se anula con nota de crédito. También responde a
  // quien pide el formulario de pago de un pedido ya pagado (pago-web.md, PG-02).
  z.strictObject({ error: z.literal("pedido_pagado"), mensaje }),
  // Pago (pago-web.md, sección 8): el formulario de un pedido que ya no espera el pago (PG-02).
  z.strictObject({ error: z.literal("pedido_vencido"), mensaje }),
  z.strictObject({ error: z.literal("pedido_cancelado"), mensaje }),
  // Hay un cobro aprobado sin devolver: no se entrega otro formulario (pago-web.md, sección 12).
  z.strictObject({ error: z.literal("pago_recibido"), mensaje }),
  // La respuesta del navegador que reenvió la tienda no tiene la firma de la pasarela (PG-05).
  z.strictObject({ error: z.literal("firma_invalida"), mensaje }),
  // «Mis compras» (mis-compras.md, regla 2): el código no sirve. `agotado` (5 intentos),
  // `vencido`, `usado` y `sin_codigo` piden otro código; `incorrecto` deja volver a escribirlo.
  z.strictObject({
    error: z.literal("codigo_invalido"),
    mensaje,
    detalle: z.strictObject({
      motivo: z.enum(["incorrecto", "agotado", "vencido", "usado", "sin_codigo"]),
    }),
  }),
  // Puntos (puntos.md, sección 10, regla 4 de la API): los mismos códigos de la caja, en minúsculas.
  z.strictObject({ error: z.enum(ERRORES_PUNTOS), mensaje }),
  // Errores propios de la frontera (autenticación, límites y formato), sin detalle.
  z.strictObject({
    error: z.enum([
      "sku_no_disponible",
      "no_autorizado",
      "limite_excedido",
      "solicitud_invalida",
      "cuerpo_muy_grande",
      "tiempo_agotado",
      "no_encontrado",
      "error_interno",
    ]),
    mensaje,
  }),
]);

// ── POST /v1/pedidos/{id}/cancelar ──────────────────────────────────────────

export const solicitudCancelacion = z.strictObject({
  motivo: z.enum(["abandono", "pago_rechazado"]),
});

/** Un pedido que ya venció responde `vencido` y no cambia (pedido-web.md, regla 12). */
export const respuestaCancelacion = z.strictObject({
  pedido_id: NumeroPedidoWeb,
  estado: z.enum(["cancelado", "vencido"]),
});

// ── GET /v1/catalogo/instantanea y POST /v1/reconciliacion (sección 8) ─────

export const paginaInstantanea = z.strictObject({
  items: z.array(esquemaEvento),
  /** Cursor de la página siguiente; nulo en la última. */
  siguiente: z.string().min(1).nullable(),
});

const conteo = z.number().int().min(0);

/** Solo conteos: nada de datos personales ni detalle por entidad. */
export const solicitudReconciliacion = z.strictObject({
  fecha: z.iso.date(),
  corrio_en: FechaHora,
  diferencias: z.strictObject({
    producto: conteo,
    precio: conteo,
    disponibilidad: conteo,
    tarifa_envio: conteo,
  }),
});

/** `ya_registrado`: la misma corrida (`fecha` y `corrio_en`) ya había llegado; no se duplica. */
export const respuestaReconciliacion = z.strictObject({
  id: Uuid,
  estado: z.enum(["registrado", "ya_registrado"]),
});

// ── Pago del pedido web (pago-web.md, sección 8) ────────────────────────────

/**
 * `POST /v1/pedidos/{id}/pago` no lleva cuerpo: el monto sale del pedido guardado (PG-01, P3). Si
 * la tienda manda algo, se ignora. Responde lo que necesita el formulario incrustado.
 */
export const respuestaFormularioPago = z.strictObject({
  /** `kr-form-token` del formulario incrustado. */
  form_token: z.string().min(1).max(4096),
  /** `kr-public-key`: pública por diseño. Las llaves privadas viven solo en el ERP. */
  llave_publica: z.string().min(1).max(512),
  /** El total del pedido, solo para mostrarlo: lo cobra la pasarela por el formulario. */
  monto: Monto,
});

/**
 * `POST /v1/pedidos/{id}/pago/confirmar`: la respuesta firmada que recibió el navegador
 * (`kr-post-url-success`), reenviada tal cual. El ERP verifica `kr-hash` con la clave HMAC.
 */
export const solicitudConfirmarPago = z.strictObject({
  "kr-answer": z
    .string()
    .min(1)
    .max(32 * 1024),
  "kr-hash": z.string().min(1).max(128),
  "kr-hash-algorithm": z.string().min(1).max(32).optional(),
  "kr-hash-key": z.string().min(1).max(32).optional(),
  "kr-answer-type": z.string().min(1).max(64).optional(),
});

/**
 * `procesando`: el pago llegó aprobado y el ERP lo confirma en segundos (consultar
 * `GET /v1/pedidos/{id}`). `rechazado`: la clienta puede reintentar con otra tarjeta mientras la
 * reserva siga vigente (P4). `pagado`: el pedido ya estaba pagado.
 */
export const respuestaConfirmarPago = z.strictObject({
  estado: z.enum(["procesando", "pagado", "rechazado"]),
});

/** `GET /v1/pedidos/{id}` (PG-15): sin cliente, montos, costos ni almacén. */
export const respuestaEstadoPedido = z.strictObject({
  numero: NumeroPedidoWeb,
  estado: z.enum(["esperando_pago", "pagado", "despachado", "vencido", "cancelado"]),
  /** `B004-00000001`, cuando el pago se confirmó. */
  comprobante: z
    .string()
    .regex(/^[BF][A-Z0-9]{3}-\d{8}$/)
    .optional(),
  /** Cuando el pedido salió con courier o motorizado. */
  despacho: z
    .strictObject({ courier: z.string().min(1).max(100), guia: z.string().min(1).max(100) })
    .optional(),
  /**
   * Un cobro que no es (o aún no es) la venta del pedido (pago-web.md, sección 12). Falta si no hay
   * nada que decir. Sin monto, motivo ni transacción.
   */
  pago: z
    .strictObject({ estado: z.enum(["procesando", "en_revision", "devuelto", "atendido"]) })
    .optional(),
});

export type RespuestaFormularioPago = z.infer<typeof respuestaFormularioPago>;
export type SolicitudConfirmarPago = z.infer<typeof solicitudConfirmarPago>;
export type RespuestaConfirmarPago = z.infer<typeof respuestaConfirmarPago>;
export type RespuestaEstadoPedido = z.infer<typeof respuestaEstadoPedido>;
export type SolicitudReconciliacion = z.infer<typeof solicitudReconciliacion>;
export type SolicitudCotizacionEnvio = z.infer<typeof solicitudCotizacionEnvio>;
export type RespuestaCotizacionEnvio = z.infer<typeof respuestaCotizacionEnvio>;
export type SolicitudPedido = z.infer<typeof solicitudPedido>;
export type RespuestaPedidoCreado = z.infer<typeof respuestaPedidoCreado>;
export type ErrorApi = z.infer<typeof errorApi>;

// ── «Mis compras» (mis-compras.md, secciones 2 y 3) ─────────────────────────

const NumeroDocumentoCliente = z.string().min(1).max(15);

/** `POST /v1/clientes/verificacion`: la cuenta de la web y el documento que escribió la clienta. */
export const solicitudVerificacion = z
  .strictObject({
    cliente_web_id: Uuid,
    tipo_documento: TipoDocumento,
    numero_documento: NumeroDocumentoCliente,
  })
  .refine(
    (s) =>
      s.tipo_documento === "dni"
        ? /^\d{8}$/.test(s.numero_documento)
        : s.tipo_documento === "ruc"
          ? /^\d{11}$/.test(s.numero_documento)
          : /^[A-Za-z0-9]{8,12}$/.test(s.numero_documento),
    { message: "El número no corresponde al tipo de documento", path: ["numero_documento"] },
  );

/**
 * `enviado: true` con el correo enmascarado (`a**@x.pe`). `enviado: false` no dice si el
 * documento es cliente o si no tiene un correo verificable (M4): la web muestra «Acércate a una
 * tienda con tu DNI para registrar tu correo» (regla 8).
 */
export const respuestaVerificacion = z.discriminatedUnion("enviado", [
  z.strictObject({
    enviado: z.literal(true),
    correo: z
      .string()
      .min(3)
      .max(254)
      .regex(/^[^@\s]+@[^@\s]+$/),
  }),
  z.strictObject({ enviado: z.literal(false) }),
]);

/** `POST /v1/clientes/verificacion/confirmar`: el código de 6 dígitos que llegó al correo. */
export const solicitudConfirmarVerificacion = z.strictObject({
  cliente_web_id: Uuid,
  codigo: z.string().regex(/^\d{6}$/),
});

/** Vinculada: desde ahora `GET /v1/clientes/{cliente_web_id}/compras` responde. */
export const respuestaConfirmarVerificacion = z.strictObject({ vinculado: z.literal(true) });

const NumeroComprobante = z.string().regex(/^[A-Z0-9]{4}-\d{8}$/);

/** Una línea comprada: lo que pagó, sin SKU, costo ni almacén. El envío es «Envío». */
const LineaCompra = z.strictObject({
  producto: z.string().min(1),
  talla: z.string().min(1).nullable(),
  color: z.string().min(1).nullable(),
  cantidad: z.number().int().positive(),
  /** Con IGV. */
  precio_unitario: Monto,
  descuento: Monto,
  total: Monto,
});

const LineaDevuelta = z.strictObject({
  producto: z.string().min(1),
  talla: z.string().min(1).nullable(),
  color: z.string().min(1).nullable(),
  cantidad: z.number().int().positive(),
  total: Monto,
});

/**
 * Una compra (regla 7): en tienda, por chat o en la web. Sin costo, margen, almacén, proveedor ni
 * quién vendió (`tienda.md` 7, MC-14).
 */
export const compraCliente = z.strictObject({
  fecha: FechaHora,
  canal: z.enum(["tienda", "chat", "web"]),
  /** El nombre del local. */
  local: z.string().min(1),
  comprobante: z
    .strictObject({ tipo: z.enum(["boleta", "factura"]), numero: NumeroComprobante })
    .nullable(),
  total: Monto,
  /** `anulado`: se dio de baja (MC-15). */
  estado: z.enum(["emitido", "anulado"]),
  /** `PW-000001` o `PM-000001`, si la compra salió de un pedido. */
  pedido: z
    .string()
    .regex(/^(PW|PM)-\d{6}$/)
    .nullable(),
  lineas: z.array(LineaCompra),
  notas_credito: z.array(
    z.strictObject({
      numero: NumeroComprobante.nullable(),
      fecha: FechaHora,
      monto: Monto,
      lineas: z.array(LineaDevuelta),
    }),
  ),
});

/** `GET /v1/clientes/{cliente_web_id}/compras?cursor=`: 20 por página, de la más reciente. */
export const respuestaComprasCliente = z.strictObject({
  compras: z.array(compraCliente).max(20),
  /** Cursor de la página siguiente; nulo en la última. */
  siguiente: z.string().min(1).max(200).nullable(),
});

/** `DELETE /v1/clientes/{cliente_web_id}/vinculo`: queda sin vínculo (lo tuviera o no). */
export const respuestaDesvinculo = z.strictObject({ vinculado: z.literal(false) });

export type SolicitudVerificacion = z.infer<typeof solicitudVerificacion>;
export type RespuestaVerificacion = z.infer<typeof respuestaVerificacion>;
export type CompraCliente = z.infer<typeof compraCliente>;
export type RespuestaComprasCliente = z.infer<typeof respuestaComprasCliente>;

// ── Puntos (puntos.md, sección 10; entrega 7.2, W9) ─────────────────────────
// Solo con el vínculo de «Mis compras» (PP-9): sin vínculo, 404. Nada de movimientos ni de otras
// compras: el saldo, lo que vale y las reglas para pedir el canje.

/** `GET /v1/clientes/{cliente_web_id}/puntos`. */
export const respuestaPuntosCliente = z.strictObject({
  inscrito: z.enum(["no", "si", "retirado"]),
  disponible: z.number().int().nonnegative(),
  por_liberar: z.number().int().nonnegative(),
  /** Lo que vale el disponible hoy. */
  valor_disponible: Monto,
  minimo: z.number().int().positive(),
  multiplo: z.number().int().positive(),
  /** Soles por punto (`0.02`). */
  valor_punto: z.string().regex(/^\d+\.\d{2,4}$/),
  tope_porcentaje: z.number().int().min(1).max(100),
  /** Los términos vigentes: la web los muestra y manda su versión al inscribir (P4). */
  terminos: z.strictObject({
    version: z.string().min(1).max(40),
    parrafos: z.array(z.string().min(1)).min(1),
  }),
});

/** `POST /v1/clientes/{cliente_web_id}/puntos/inscripcion`. Sin aceptar, `puntos_terminos`. */
export const solicitudInscripcionPuntos = z.strictObject({
  acepta_terminos: z.boolean(),
  terminos_version: z.string().min(1).max(40),
});

export const respuestaInscripcionPuntos = z.strictObject({ inscrito: z.literal(true) });

/**
 * `POST /v1/pedidos/{id}/puntos` (PP-10): con el pedido creado y esperando el pago. Manda el
 * código al correo verificable de la ficha.
 */
export const solicitudCanjePuntos = z.strictObject({
  cliente_web_id: Uuid,
  puntos: z.number().int().positive().max(10_000_000),
});

export const respuestaCanjePuntos = z.strictObject({
  enviado: z.literal(true),
  /** Enmascarado (`a**@x.pe`). */
  correo: z
    .string()
    .min(3)
    .max(254)
    .regex(/^[^@\s]+@[^@\s]+$/),
  puntos: z.number().int().positive(),
  monto: Monto,
});

/** `POST /v1/pedidos/{id}/puntos/confirmar`: el código de 6 dígitos del correo. */
export const solicitudConfirmarCanjePuntos = z.strictObject({
  cliente_web_id: Uuid,
  codigo: z.string().regex(/^\d{6}$/),
});

/** Los puntos quedan reservados para el pedido; `total_a_pagar` es lo que cobra la pasarela. */
export const respuestaConfirmarCanjePuntos = z.strictObject({
  puntos: z.number().int().positive(),
  monto: Monto,
  total_a_pagar: Monto,
});

/** `DELETE /v1/pedidos/{id}/puntos?cliente_web_id=`: el pedido queda sin canje. */
export const consultaQuitarCanjePuntos = z.strictObject({ cliente_web_id: Uuid });

export const respuestaQuitarCanjePuntos = z.strictObject({ quitado: z.literal(true) });

export type RespuestaPuntosCliente = z.infer<typeof respuestaPuntosCliente>;
export type SolicitudCanjePuntos = z.infer<typeof solicitudCanjePuntos>;
export type RespuestaConfirmarCanjePuntos = z.infer<typeof respuestaConfirmarCanjePuntos>;
