import { sql } from "drizzle-orm";
import { boolean, check, date, index, text, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { dinero, enLista, erp, idPrimario, marcaTiempo } from "./comunes";
import { caja, local } from "./organizacion";
import { usuario } from "./usuarios";

// Cuadro de movimientos de banco y efectivo (docs/modulos/contabilidad.md §11 y §12.6, aprobado
// el 2026-12-30), migración 0065. Las listas repiten las de @aspire/core (tesoreria); una prueba
// de core revisa que coincidan.

export const TIPOS_CUENTA_DINERO = [
  "banco",
  "billetera",
  "caja",
  "boveda",
  "por_liquidar",
] as const;
export const MEDIOS_CON_CUENTA = ["yape", "plin", "tarjeta", "transferencia", "pasarela"] as const;
export const SENTIDOS_DINERO = ["ingreso", "salida"] as const;
/** Movimientos del ERP que pueden quedar por sustentar y recibir su comprobante después. */
export const ORIGENES_SUSTENTABLES = ["venta", "devolucion", "caja", "arqueo", "apertura"] as const;

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

/**
 * Cuenta de dinero (regla 1). La de efectivo de una caja y la bóveda de una tienda se crean solas
 * (CB-P2); las demás, el admin. Se desactiva, no se borra.
 */
export const cuentaDinero = erp.table(
  "cuenta_dinero",
  {
    id: idPrimario(),
    tipo: text("tipo", { enum: TIPOS_CUENTA_DINERO }).notNull(),
    nombre: text("nombre").notNull(),
    /** Solo en `caja`. */
    cajaId: uuid("caja_id").references(() => caja.id),
    /** Solo en `boveda`. */
    localId: uuid("local_id").references(() => local.id),
    /** Lo que había al empezar a llevar el cuadro (regla 7); los dos o ninguno. */
    saldoInicial: dinero("saldo_inicial"),
    saldoInicialFecha: date("saldo_inicial_fecha", { mode: "string" }),
    activa: boolean("activa").notNull().default(true),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by"),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
    updatedBy: refUsuario("updated_by"),
  },
  (t) => [
    unique("cuenta_dinero_nombre_unico").on(t.nombre),
    uniqueIndex("cuenta_dinero_caja_unica").on(t.cajaId),
    uniqueIndex("cuenta_dinero_boveda_unica").on(t.localId),
    check("cuenta_dinero_tipo_valido", enLista("tipo", TIPOS_CUENTA_DINERO)),
    check("cuenta_dinero_nombre_no_vacio", sql`btrim(${t.nombre}) <> ''`),
    check("cuenta_dinero_caja", sql`(${t.tipo} = 'caja') = (${t.cajaId} IS NOT NULL)`),
    check("cuenta_dinero_boveda", sql`(${t.tipo} = 'boveda') = (${t.localId} IS NOT NULL)`),
    check(
      "cuenta_dinero_saldo_inicial",
      sql`(${t.saldoInicial} IS NULL) = (${t.saldoInicialFecha} IS NULL)`,
    ),
  ],
);

/** A qué cuenta va cada medio de cobro que no es efectivo (CB-P1). Uno por medio. */
export const medioCuentaDinero = erp.table(
  "medio_cuenta_dinero",
  {
    medio: text("medio", { enum: MEDIOS_CON_CUENTA }).primaryKey(),
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => cuentaDinero.id),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
    updatedBy: refUsuario("updated_by"),
  },
  (t) => [
    check("medio_cuenta_dinero_medio_valido", enLista("medio", MEDIOS_CON_CUENTA)),
    index("medio_cuenta_dinero_cuenta_idx").on(t.cuentaId),
  ],
);

/**
 * Movimiento anotado a mano (reglas 3 a 6). No se edita ni se borra: se anula con motivo (una
 * vez) y, si estaba por sustentar, se le pone el comprobante (una vez). Un traslado entre cuentas
 * propias son dos filas con el mismo `traslado_id`.
 */
export const movimientoDinero = erp.table(
  "movimiento_dinero",
  {
    id: idPrimario(),
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => cuentaDinero.id),
    fecha: marcaTiempo("fecha").notNull(),
    sentido: text("sentido", { enum: SENTIDOS_DINERO }).notNull(),
    monto: dinero("monto").notNull(),
    numeroOperacion: text("numero_operacion"),
    descripcion: text("descripcion").notNull(),
    /** Nulo = por sustentar (regla 4). */
    comprobante: text("comprobante"),
    nota: text("nota"),
    trasladoId: uuid("traslado_id"),
    sustentadoEn: marcaTiempo("sustentado_en"),
    sustentadoPor: refUsuario("sustentado_por"),
    anuladoEn: marcaTiempo("anulado_en"),
    anuladoPor: refUsuario("anulado_por"),
    motivoAnulacion: text("motivo_anulacion"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("movimiento_dinero_sentido_valido", enLista("sentido", SENTIDOS_DINERO)),
    check("movimiento_dinero_monto_positivo", sql`${t.monto} > 0`),
    check("movimiento_dinero_descripcion", sql`btrim(${t.descripcion}) <> ''`),
    check(
      "movimiento_dinero_comprobante",
      sql`${t.comprobante} IS NULL OR btrim(${t.comprobante}) <> ''`,
    ),
    check(
      "movimiento_dinero_sustentado",
      sql`(${t.sustentadoEn} IS NULL) = (${t.sustentadoPor} IS NULL)
        AND (${t.sustentadoEn} IS NULL OR ${t.comprobante} IS NOT NULL)`,
    ),
    check(
      "movimiento_dinero_anulado",
      sql`(${t.anuladoEn} IS NULL) = (${t.anuladoPor} IS NULL)
        AND (${t.anuladoEn} IS NULL) = (${t.motivoAnulacion} IS NULL)
        AND (${t.motivoAnulacion} IS NULL OR btrim(${t.motivoAnulacion}) <> '')`,
    ),
    index("movimiento_dinero_cuenta_fecha").on(t.cuentaId, t.fecha),
    index("movimiento_dinero_traslado_idx").on(t.trasladoId),
    index("movimiento_dinero_created_by_idx").on(t.createdBy),
  ],
);

/**
 * El comprobante que se le pone después a un movimiento del ERP que estaba por sustentar
 * (regla 4, CB-13): el pago menor, una diferencia de arqueo o al abrir. Solo se inserta.
 */
export const sustentoMovimientoErp = erp.table(
  "sustento_movimiento_erp",
  {
    id: idPrimario(),
    origen: text("origen", { enum: ORIGENES_SUSTENTABLES }).notNull(),
    origenId: uuid("origen_id").notNull(),
    comprobante: text("comprobante").notNull(),
    nota: text("nota"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    unique("sustento_movimiento_erp_unico").on(t.origen, t.origenId),
    check("sustento_movimiento_erp_origen_valido", enLista("origen", ORIGENES_SUSTENTABLES)),
    check("sustento_movimiento_erp_comprobante", sql`btrim(${t.comprobante}) <> ''`),
    index("sustento_movimiento_erp_created_by_idx").on(t.createdBy),
  ],
);
