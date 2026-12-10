import { z } from "zod";
import { FechaHora, Monto, NivelDisponibilidad, NumeroPedidoWeb, Uuid } from "./comunes";
import { esquemaEvento } from "./eventos";

// API tienda → ERP (docs/modulos/tienda.md, sección 5). Las respuestas se arman
// con estos tipos, nunca con filas de la base: costos y márgenes no salen
// (sección 7). Por eso el envío de una respuesta se llama `envio`, sin «costo».

const MAX_LINEAS = 50;

// ── POST /v1/disponibilidad ─────────────────────────────────────────────────

export const solicitudDisponibilidad = z.strictObject({
  lineas: z
    .array(z.strictObject({ sku_id: Uuid, cantidad: z.number().int().positive() }))
    .min(1)
    .max(MAX_LINEAS),
});

export const respuestaDisponibilidad = z.strictObject({
  lineas: z
    .array(z.strictObject({ sku_id: Uuid, precio: Monto, nivel: NivelDisponibilidad }))
    .max(MAX_LINEAS),
  /** Si el pedido completo cabe en un solo almacén (sin decir cuál ni cuánto hay). */
  cabe_en_un_almacen: z.boolean(),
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
  z.strictObject({
    tipo: z.literal("despacho"),
    direccion: z.string().min(1),
    distrito: z.string().min(1),
    provincia: z.string().min(1),
    departamento: z.string().min(1),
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
          cantidad: z.number().int().positive(),
          precio_unitario_esperado: Monto,
        }),
      )
      .min(1)
      .max(MAX_LINEAS),
    cliente,
    comprobante,
    entrega,
    cupon: z.string().min(1).max(40).optional(),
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
        total: Monto,
      }),
    )
    .max(MAX_LINEAS),
  descuento: Monto,
  envio: Monto,
  total: Monto,
});

// ── Errores ─────────────────────────────────────────────────────────────────

const mensaje = z.string().min(1);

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
  z.strictObject({ error: z.literal("clave_reutilizada"), mensaje }),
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

export const respuestaCancelacion = z.strictObject({
  pedido_id: NumeroPedidoWeb,
  estado: z.literal("cancelado"),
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

export type SolicitudReconciliacion = z.infer<typeof solicitudReconciliacion>;
export type SolicitudPedido = z.infer<typeof solicitudPedido>;
export type RespuestaPedidoCreado = z.infer<typeof respuestaPedidoCreado>;
export type ErrorApi = z.infer<typeof errorApi>;
