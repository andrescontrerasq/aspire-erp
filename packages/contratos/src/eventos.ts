import { z } from "zod";
import { FechaHora, Monto, NivelDisponibilidad, Uuid } from "./comunes";

// Eventos ERP → tienda (docs/modulos/tienda.md, sección 4). Cada evento lleva el
// estado completo de una entidad. No viajan costos, proveedores, códigos de
// barras ni stock por almacén (sección 7).

export const PUBLICOS = ["hombre", "mujer", "nino", "nina", "unisex"] as const;

function sobre<T extends string, D extends z.ZodType>(tipo: T, datos: D) {
  return z.strictObject({
    id: Uuid,
    tipo: z.literal(tipo),
    entidad_id: Uuid,
    /** Entero como texto, creciente en toda la base. */
    version: z.string().regex(/^\d+$/),
    ocurrido_en: FechaHora,
    /** Versión del contrato; un cambio incompatible sube el número. */
    esquema: z.literal(1),
    datos,
  });
}

export const datosCategoria = z.strictObject({
  nombre: z.string().min(1),
  padre_id: Uuid.nullable(),
  orden: z.number().int().min(0),
  activo: z.boolean(),
});

export const datosMarca = z.strictObject({
  nombre: z.string().min(1),
  activo: z.boolean(),
});

const fotoPrincipal = z.strictObject({
  // Nulo = la foto del producto sin color, como un balón (catalogo.md 13.9, punto 1).
  color_id: Uuid.nullable(),
  id: Uuid,
  hash: z.string().regex(/^[0-9a-f]{64}$/i),
  ancho: z.number().int().positive(),
  alto: z.number().int().positive(),
});

const skuPublicado = z.strictObject({
  id: Uuid,
  codigo: z.string().min(1),
  // Un producto sin variantes (un balón) no tiene talla ni color.
  talla: z.strictObject({ nombre: z.string().min(1), orden: z.number().int().min(0) }).nullable(),
  color: z
    .strictObject({
      id: Uuid,
      nombre: z.string().min(1),
      /** Color en pantalla; nulo si el color no lo tiene cargado. */
      hex: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .nullable(),
    })
    .nullable(),
  activo: z.boolean(),
});

export const datosProducto = z.strictObject({
  codigo: z.string().min(1),
  nombre: z.string().min(1),
  descripcion: z.string().nullable(),
  subcategoria_id: Uuid,
  marca_id: Uuid.nullable(),
  grupo_tallas: z.string().min(1).nullable(),
  /** `false` cuando se retira de la web: la tienda lo oculta (punto 2). */
  publicado: z.boolean(),
  /** Uno o varios, de la lista que mantiene `admin`. Vacío si no tiene (2026-11-29). */
  deportes: z.array(z.strictObject({ id: Uuid, nombre: z.string().min(1) })),
  /** A quién va dirigido; `unisex` por defecto (2026-11-29). */
  publico: z.enum(PUBLICOS),
  /**
   * Cuándo se marcó «Publicar en la web» por primera vez; lo fija el ERP y no cambia al
   * despublicar y volver a publicar. Nulo si el producto se publicó antes de registrarlo.
   */
  publicado_desde: FechaHora.nullable(),
  /**
   * Casilla «En liquidación» del producto (`cupones.md` P1, 2026-12-09): un cupón nunca le
   * aplica. El ERP siempre la envía; falta solo en los eventos guardados antes del cambio
   * (2026-12-11), que valen `false` (la columna nació en `false`), para que la instantánea no
   * los descarte.
   */
  en_liquidacion: z.boolean().default(false),
  skus: z.array(skuPublicado),
  fotos_principales: z.array(fotoPrincipal),
});

/**
 * Solo el precio con IGV desde 1 unidad; las escalas no viajan (punto 3).
 * `precio_anterior` lo calcula el ERP del historial: el precio inmediatamente anterior, solo si
 * de verdad estuvo vigente y es mayor que el actual; si no, nulo (precio tachado real, INDECOPI).
 */
export const datosPrecio = z.strictObject({ precio: Monto, precio_anterior: Monto.nullable() });

export const datosDisponibilidad = z.strictObject({ nivel: NivelDisponibilidad });

/**
 * Una zona de envío con su tarifa vigente (envios.md, secciones 3 y 7; cambiado el 2026-12-11:
 * `provincias` agrupa varios departamentos y «Lima provincias»). Los destinos son códigos
 * (ubigeo de distrito de Lima o Callao, departamento o `LIMA_PROV`, ver `ubigeos.ts`).
 */
export const datosTarifaEnvio = z
  .strictObject({
    nombre: z.string().min(1),
    tipo: z.enum(["lima_callao", "provincias"]),
    destinos: z.array(z.string().regex(/^([0-9]{2}|[0-9]{6}|LIMA_PROV)$/)),
    /** Nulo en una zona desactivada o sin tarifa vigente: no se despacha ahí. */
    tarifa: Monto.nullable(),
    /** Nulo = esta zona no tiene envío gratis. */
    envio_gratis_desde: Monto.nullable(),
    /** Días hábiles. */
    plazo_dias_min: z.number().int().min(1).nullable(),
    plazo_dias_max: z.number().int().min(1).nullable(),
    activo: z.boolean(),
  })
  .refine(
    (d) =>
      d.plazo_dias_min === null ||
      d.plazo_dias_max === null ||
      d.plazo_dias_min <= d.plazo_dias_max,
    { message: "El plazo mínimo no puede superar al máximo", path: ["plazo_dias_min"] },
  )
  .refine(
    (d) =>
      (d.tarifa === null) === (d.plazo_dias_min === null) &&
      (d.tarifa === null) === (d.plazo_dias_max === null),
    { message: "La tarifa y el plazo van juntos", path: ["tarifa"] },
  );

/**
 * La cuenta de la tienda cuyo titular pidió la cancelación de sus datos (clientes.md, sección
 * 14, C10 y CA-P5; ola 8). `entidad_id` es el `cliente_web_id` de la tienda: la tienda borra la
 * cuenta y sus datos. No viaja ningún dato personal.
 */
export const datosClienteAnonimizado = z.strictObject({ anonimizado_en: FechaHora });

/**
 * Un pedido web cuyos datos personales se borraron a pedido del titular (clientes.md 14.8, C30).
 * `entidad_id` es el `pedido_tienda_id`: la tienda borra de su copia el nombre, documento, correo,
 * teléfono y dirección, y no toca la cuenta. No viaja ningún dato personal.
 */
export const datosPedidoAnonimizado = z.strictObject({ anonimizado_en: FechaHora });

export const eventoCategoria = sobre("categoria", datosCategoria);
export const eventoMarca = sobre("marca", datosMarca);
export const eventoProducto = sobre("producto", datosProducto);
export const eventoPrecio = sobre("precio", datosPrecio);
export const eventoDisponibilidad = sobre("disponibilidad", datosDisponibilidad);
export const eventoTarifaEnvio = sobre("tarifa_envio", datosTarifaEnvio);
export const eventoClienteAnonimizado = sobre("cliente_anonimizado", datosClienteAnonimizado);
export const eventoPedidoAnonimizado = sobre("pedido_anonimizado", datosPedidoAnonimizado);

export const esquemaEvento = z.discriminatedUnion("tipo", [
  eventoCategoria,
  eventoMarca,
  eventoProducto,
  eventoPrecio,
  eventoDisponibilidad,
  eventoTarifaEnvio,
  eventoClienteAnonimizado,
  eventoPedidoAnonimizado,
]);

export type Evento = z.infer<typeof esquemaEvento>;
export type TipoEvento = Evento["tipo"];
