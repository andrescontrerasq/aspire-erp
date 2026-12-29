import { sql } from "drizzle-orm";
import { check, index, integer, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { usuario } from "./usuarios";

// Cola del correo transaccional (docs/modulos/correo.md, sección 6; migración 0040). Las listas
// repiten las de @aspire/core (tienda/correo.ts) y los tipos de @aspire/correo.

export const TIPOS_CORREO = [
  "pedido_confirmado",
  "comprobante",
  "pedido_despachado",
  "listo_para_recoger",
  "recordatorio_recojo",
  "pedido_cancelado",
  "alerta_tienda",
  "codigo_verificacion",
  // Puntos (puntos.md, reglas 2, 17 y 24; migración 0047).
  "codigo_puntos",
  "terminos_puntos",
  "aviso_vencimiento_puntos",
  // Cobro web «a revisar» (pago-web.md, sección 12; migración 0062).
  "pago_en_revision",
  "pago_resuelto",
] as const;
export const ENTIDADES_CORREO = [
  "pedido_web",
  "alerta",
  "cliente_codigo_web",
  "puntos_canje",
  "puntos_cuenta",
  "pago_pasarela",
] as const;
export const ESTADOS_CORREO = ["pendiente", "enviado", "fallido"] as const;

/**
 * Un correo por mandar. Lo inserta quien lo origina, en la misma transacción que la operación
 * (regla 2); lo manda el worker. El cuerpo no se guarda: se arma al enviar (regla 5). `para` se
 * borra a los 180 días (regla 7). `ultimo_error` nunca lleva el destinatario ni el cuerpo.
 */
export const correo = erp.table(
  "correo",
  {
    id: idPrimario(),
    tipo: text("tipo", { enum: TIPOS_CORREO }).notNull(),
    entidad: text("entidad", { enum: ENTIDADES_CORREO }).notNull(),
    /**
     * El pedido web; en una alerta, lo que la originó; en un código, el `cliente_codigo_web`; en
     * un cobro «a revisar», el cobro.
     */
    entidadId: uuid("entidad_id").notNull(),
    /** Dato personal (Ley 29733): nulo tras 180 días. */
    para: text("para"),
    /** Solo en alertas: el usuario que la recibe. */
    usuarioId: uuid("usuario_id").references(() => usuario.id),
    estado: text("estado", { enum: ESTADOS_CORREO }).notNull().default("pendiente"),
    intentos: integer("intentos").notNull().default(0),
    proximoIntentoEn: marcaTiempo("proximo_intento_en").notNull().defaultNow(),
    /** El id que dio el proveedor (Resend) al aceptarlo. */
    proveedorId: text("proveedor_id"),
    ultimoError: text("ultimo_error"),
    /**
     * Solo en `codigo_verificacion` (mis-compras.md, sección 4): el código cifrado con la clave
     * del ERP, porque el cuerpo no se guarda. El worker lo borra al enviarlo o al darlo por
     * fallido.
     */
    codigoCifrado: text("codigo_cifrado"),
    enviadoEn: marcaTiempo("enviado_en"),
    ...tiempos(),
  },
  (t) => [
    check("correo_tipo_valido", enLista("tipo", TIPOS_CORREO)),
    check("correo_entidad_valida", enLista("entidad", ENTIDADES_CORREO)),
    check("correo_estado_valido", enLista("estado", ESTADOS_CORREO)),
    check("correo_intentos_no_negativo", sql`${t.intentos} >= 0`),
    // Las alertas van al equipo (con usuario); los demás, a la clienta del pedido.
    check(
      "correo_destino_segun_entidad",
      sql`CASE ${t.entidad}
        WHEN 'alerta' THEN ${t.tipo} = 'alerta_tienda' AND ${t.usuarioId} IS NOT NULL
        ELSE ${t.tipo} <> 'alerta_tienda' AND ${t.usuarioId} IS NULL
      END`,
    ),
    // El código de verificación viaja cifrado solo mientras el correo está pendiente.
    check(
      "correo_codigo_cifrado",
      sql`CASE
        WHEN ${t.tipo} = 'codigo_verificacion' THEN ${t.entidad} = 'cliente_codigo_web'
          AND (${t.estado} = 'pendiente') = (${t.codigoCifrado} IS NOT NULL)
        WHEN ${t.tipo} = 'codigo_puntos' THEN ${t.entidad} = 'puntos_canje'
          AND (${t.estado} = 'pendiente') = (${t.codigoCifrado} IS NOT NULL)
        ELSE ${t.entidad} NOT IN ('cliente_codigo_web', 'puntos_canje')
          AND ${t.codigoCifrado} IS NULL END`,
    ),
    // Mientras no sale, tiene a quién mandarlo.
    check("correo_pendiente_con_destino", sql`${t.estado} <> 'pendiente' OR ${t.para} IS NOT NULL`),
    check("correo_enviado_completo", sql`(${t.estado} = 'enviado') = (${t.enviadoEn} IS NOT NULL)`),
    // Un aviso a la clienta sale una sola vez por pedido (regla 3, CO-06).
    uniqueIndex("correo_uno_por_tipo_y_pedido")
      .on(t.tipo, t.entidadId)
      .where(sql`${t.entidad} = 'pedido_web'`),
    // Un correo por código (mis-compras.md, regla 2).
    uniqueIndex("correo_uno_por_codigo")
      .on(t.entidadId)
      .where(sql`${t.entidad} = 'cliente_codigo_web'`),
    // Un correo por código de canje (puntos.md, regla 17).
    uniqueIndex("correo_uno_por_canje")
      .on(t.entidadId)
      .where(sql`${t.entidad} = 'puntos_canje'`),
    // De una cuenta de puntos solo salen los términos y el aviso de vencimiento.
    check(
      "correo_puntos_cuenta",
      sql`(${t.entidad} = 'puntos_cuenta')
        = (${t.tipo} IN ('terminos_puntos', 'aviso_vencimiento_puntos'))`,
    ),
    // Un cobro «a revisar» avisa una vez al quedar en revisión y otra al resolverse (0062).
    uniqueIndex("correo_uno_por_tipo_y_cobro")
      .on(t.tipo, t.entidadId)
      .where(sql`${t.entidad} = 'pago_pasarela'`),
    check(
      "correo_pago_pasarela",
      sql`(${t.entidad} = 'pago_pasarela')
        = (${t.tipo} IN ('pago_en_revision', 'pago_resuelto'))`,
    ),
    index("correo_pendientes")
      .on(t.proximoIntentoEn, t.id)
      .where(sql`${t.estado} = 'pendiente'`),
    index("correo_usuario").on(t.usuarioId),
    index("correo_entidad").on(t.entidad, t.entidadId),
  ],
);
