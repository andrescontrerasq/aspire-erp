// Puntos desde la API de la tienda (docs/modulos/puntos.md, sección 10; entrega 7.2, W9). Corre en
// `apps/api` con el rol `aspire_api`, que no lee ni escribe las tablas de puntos: todo pasa por las
// funciones `SECURITY DEFINER` de la migración 0049 (PP-12), siempre a través del vínculo de «Mis
// compras» (PP-9). Las reglas son las mismas de caja y chat (reglas 12 a 18): aquí se leen los
// datos con el pedido y la cuenta bloqueados, se decide con `reglas.ts` y la función guarda. Nada
// de esto escribe en logs el documento, el correo ni el código (regla 28).
import { randomUUID } from "node:crypto";
import { obtenerDb } from "@aspire/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../catalogo/productos";
import { aTexto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { cifrarCodigo, generarCodigo, type ClavesCodigos } from "../tienda/mis-compras";
import { clavesCodigosDelEntorno } from "../tienda/servicio-mis-compras";
import {
  exigirCorreoParaCanje,
  MAX_INTENTOS_CODIGO_PUNTOS,
  MINUTOS_CODIGO_PUNTOS,
  montoDePuntos,
  parametrosPuntosVigentes,
  saldoPuntos,
  validarCanje,
  validarInscripcion,
  type ParametrosPuntos,
} from "./reglas";
import { hashCanje } from "./servicio";
import { TERMINOS_PUNTOS } from "./terminos";

/** Regla 5 de la API: códigos de puntos por cuenta web por hora (además del límite por IP). */
export const CODIGOS_PUNTOS_WEB_POR_HORA = 5;

const fecha = z.union([z.date(), z.string()]).transform((f) => new Date(f));
const canjeLeido = z.object({ id: z.uuid(), puntos: z.number().int(), monto: z.string() });

const lectura = z.union([
  z.object({ vinculado: z.literal(false) }),
  z.object({
    vinculado: z.literal(true),
    tipo_documento: z.string(),
    correo_verificable: z.boolean(),
    cuenta: z
      .object({
        id: z.uuid(),
        retirada: z.boolean(),
        movimientos: z.array(z.object({ puntos: z.number().int(), disponible_desde: fecha })),
        reservado: z.coerce.number().int(),
      })
      .nullable(),
    parametros: z.array(
      z.object({
        puntos_por_sol: z.number().int(),
        valor_punto: z.string(),
        minimo_canje: z.number().int(),
        multiplo_canje: z.number().int(),
        tope_porcentaje: z.number().int(),
        dias_disponible: z.number().int(),
        dias_vencer: z.number().int(),
        dias_aviso: z.number().int(),
        vigente_desde: fecha,
        vigente_hasta: fecha.nullable(),
      }),
    ),
    pedido: z
      .object({
        id: z.uuid(),
        estado: z.string(),
        vence_en: fecha,
        total: z.string(),
        documento_coincide: z.boolean(),
        productos: z.array(z.string()),
        reservado: canjeLeido.nullable(),
        codigo: canjeLeido.nullable(),
      })
      .nullable(),
  }),
]);

type Lectura = Extract<z.infer<typeof lectura>, { vinculado: true }>;

async function leer(
  db: Pick<Tx, "execute">,
  clienteWebId: string,
  numero: string | null,
  bloquear: boolean,
): Promise<Lectura | null> {
  const filas = await db.execute<{ datos: unknown }>(
    sql`select "erp"."puntos_web_leer"(${clienteWebId}::uuid, ${numero}, ${bloquear}) as datos`,
  );
  const l = lectura.parse([...filas][0]?.datos);
  return l.vinculado ? l : null;
}

function parametrosDe(l: Lectura, ahora: Date): ParametrosPuntos {
  return parametrosPuntosVigentes(
    l.parametros.map((p) => ({
      puntosPorSol: p.puntos_por_sol,
      // numeric(14,4) llega como «0.0200»: con 2 decimales como mínimo, como `servicio.ts`.
      valorPunto: p.valor_punto.replace(/(\.\d\d\d*?)0+$/, "$1"),
      minimoCanje: p.minimo_canje,
      multiploCanje: p.multiplo_canje,
      topePorcentaje: p.tope_porcentaje,
      diasDisponible: p.dias_disponible,
      diasVencer: p.dias_vencer,
      diasAviso: p.dias_aviso,
      vigenteDesde: p.vigente_desde,
      vigenteHasta: p.vigente_hasta,
    })),
    ahora,
  );
}

function disponibleDe(l: Lectura, ahora: Date) {
  const c = l.cuenta;
  if (!c) return { saldo: 0, porLiberar: 0, reservado: 0, disponible: 0 };
  return saldoPuntos(
    c.movimientos.map((m) => ({ puntos: m.puntos, disponibleDesde: m.disponible_desde })),
    ahora,
    c.reservado,
  );
}

// ---------------------------------------------------------------- Saldo (regla 3 de la API)

export interface PuntosWeb {
  inscrito: "no" | "si" | "retirado";
  disponible: number;
  porLiberar: number;
  /** Lo que vale el disponible hoy, en soles. */
  valorDisponible: string;
  minimo: number;
  multiplo: number;
  valorPunto: string;
  topePorcentaje: number;
  terminos: { version: string; parrafos: readonly string[] };
}

/** `GET /v1/clientes/{cliente_web_id}/puntos`. Nulo sin vínculo vivo: la API responde 404 (PT-42). */
export async function puntosWeb(
  clienteWebId: string,
  opciones: { ahora?: Date } = {},
): Promise<PuntosWeb | null> {
  const ahora = opciones.ahora ?? new Date();
  const l = await leer(obtenerDb(), z.uuid().parse(clienteWebId), null, false);
  if (!l) return null;
  const p = parametrosDe(l, ahora);
  const activa = l.cuenta !== null && !l.cuenta.retirada;
  const saldo = activa ? disponibleDe(l, ahora) : null;
  const disponible = Math.max(0, saldo?.disponible ?? 0);
  return {
    inscrito: l.cuenta === null ? "no" : l.cuenta.retirada ? "retirado" : "si",
    disponible,
    porLiberar: Math.max(0, saldo?.porLiberar ?? 0),
    valorDisponible: aTexto(montoDePuntos(disponible, p)),
    minimo: p.minimoCanje,
    multiplo: p.multiploCanje,
    valorPunto: p.valorPunto,
    topePorcentaje: p.topePorcentaje,
    terminos: { version: TERMINOS_PUNTOS.version, parrafos: TERMINOS_PUNTOS.parrafos },
  };
}

// ---------------------------------------------------------------- Inscripción (regla 1, P4)

/**
 * `POST /v1/clientes/{cliente_web_id}/puntos/inscripcion` (PT-44). Nulo sin vínculo. La versión
 * debe ser la vigente: si los términos cambiaron, la clienta vuelve a leerlos.
 */
export async function inscribirEnPuntosWeb(datos: {
  clienteWebId: string;
  aceptaTerminos: boolean;
  terminosVersion: string;
}): Promise<{ inscrito: true } | null> {
  const clienteWebId = z.uuid().parse(datos.clienteWebId);
  return obtenerDb().transaction(async (tx) => {
    const l = await leer(tx, clienteWebId, null, true);
    if (!l) return null;
    validarInscripcion({ tipoDocumento: l.tipo_documento, aceptaTerminos: datos.aceptaTerminos });
    if (datos.terminosVersion !== TERMINOS_PUNTOS.version) {
      throw new ErrorDeNegocio(
        "PUNTOS_TERMINOS",
        "Los términos del programa cambiaron: muéstralos de nuevo y pide que los acepte.",
      );
    }
    const filas = await tx.execute<{ resultado: string }>(
      sql`select "erp"."puntos_web_inscribir"(${clienteWebId}::uuid,
        ${TERMINOS_PUNTOS.version}) as resultado`,
    );
    const r = [...filas][0]?.resultado;
    if (r === "sin_vinculo") return null;
    if (r === "ya_inscrito") {
      throw new ErrorDeNegocio("PUNTOS_YA_INSCRITO", "Ya estás en el programa de puntos.");
    }
    if (r !== "inscrito") throw new Error("Resultado desconocido al inscribir en puntos.");
    return { inscrito: true as const };
  });
}

// ---------------------------------------------------------------- Canje en el pedido web (PP-10)

function exigirPedidoEditable(p: NonNullable<Lectura["pedido"]>, ahora: Date): void {
  if (p.estado !== "esperando_pago" || p.vence_en.getTime() <= ahora.getTime()) {
    throw new ErrorDeNegocio(
      "PEDIDO_NO_EDITABLE",
      "El pedido ya no espera el pago: los puntos no se pueden cambiar.",
    );
  }
}

export interface CodigoCanjeWeb {
  /** Enmascarado (`a**@x.pe`). */
  correo: string;
  puntos: number;
  monto: string;
}

/**
 * `POST /v1/pedidos/{id}/puntos`: valida el canje con las líneas del pedido (regla 13) y envía el
 * código al correo verificable de la ficha (regla 17). Nulo si la cuenta no tiene vínculo o el
 * pedido no es suyo (PT-46). El pedido debe estar a nombre del documento de la ficha vinculada: los
 * puntos son del cliente de la venta, como en caja y chat.
 */
export async function pedirCanjeWeb(
  datos: { clienteWebId: string; numero: string; puntos: number },
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<CodigoCanjeWeb | null> {
  const clienteWebId = z.uuid().parse(datos.clienteWebId);
  const claves = opciones.claves ?? clavesCodigosDelEntorno();
  return obtenerDb().transaction(async (tx) => {
    const ahora = opciones.ahora ?? new Date();
    const l = await leer(tx, clienteWebId, datos.numero, true);
    if (!l?.pedido) return null;
    exigirPedidoEditable(l.pedido, ahora);
    if (!l.pedido.documento_coincide) {
      throw new ErrorDeNegocio(
        "PUNTOS_OTRO_DOCUMENTO",
        "El pedido está a nombre de otro documento: los puntos solo se usan en compras a tu nombre.",
      );
    }
    if (!l.cuenta || l.cuenta.retirada) {
      throw new ErrorDeNegocio("PUNTOS_NO_INSCRITO", "No estás en el programa de puntos.");
    }
    if (l.pedido.reservado) {
      throw new ErrorDeNegocio(
        "PUNTOS_YA_CANJEADO",
        "El pedido ya tiene un canje de puntos: quítalo para pedir otro.",
      );
    }
    exigirCorreoParaCanje(l.correo_verificable ? "verificable" : null);
    const p = parametrosDe(l, ahora);
    const canje = validarCanje(
      {
        puntos: datos.puntos,
        disponible: disponibleDe(l, ahora).disponible,
        productos: l.pedido.productos,
      },
      p,
    );
    const canjeId = randomUUID();
    const codigo = generarCodigo();
    const filas = await tx.execute<{ resultado: string; correo_enmascarado: string | null }>(
      sql`select resultado, correo_enmascarado from "erp"."puntos_web_pedir_canje"(
        ${clienteWebId}::uuid, ${datos.numero}, ${canjeId}::uuid, ${canje.puntos}::int,
        ${canje.monto}::numeric, ${hashCanje(claves, canjeId, codigo)},
        ${cifrarCodigo(claves, codigo)}, ${MINUTOS_CODIGO_PUNTOS}::int,
        ${CODIGOS_PUNTOS_WEB_POR_HORA}::int)`,
    );
    const r = [...filas][0];
    if (r?.resultado === "limite") {
      throw new ErrorDeNegocio(
        "PUNTOS_LIMITE",
        "Pediste demasiados códigos de puntos: espera un rato.",
      );
    }
    if (r?.resultado === "sin_correo") exigirCorreoParaCanje(null);
    if (r?.resultado !== "enviado" || !r.correo_enmascarado) {
      throw new Error("Resultado desconocido al pedir el código de puntos.");
    }
    return { correo: r.correo_enmascarado, puntos: canje.puntos, monto: canje.monto };
  });
}

export interface CanjeWebReservado {
  puntos: number;
  monto: string;
  /** El total del pedido menos el canje: lo que cobra la pasarela. */
  totalAPagar: string;
}

type ResultadoConfirmar = {
  resultado: string;
  puntos: number | null;
  monto: string | null;
  total_a_pagar: string | null;
};

const ERRORES_CONFIRMAR: Record<string, [string, string]> = {
  no_editable: [
    "PEDIDO_NO_EDITABLE",
    "El pedido ya no espera el pago: los puntos no se pueden cambiar.",
  ],
  sin_codigo: ["PUNTOS_SIN_CODIGO", "Primero pide el código de tus puntos."],
  usado: ["PUNTOS_CODIGO_USADO", "Ese código ya se usó. Pide uno nuevo."],
  vencido: ["PUNTOS_CODIGO_VENCIDO", "El código venció. Pide uno nuevo."],
  bloqueado: ["PUNTOS_CODIGO_BLOQUEADO", "Demasiados intentos con ese código. Pide uno nuevo."],
  incorrecto: ["PUNTOS_CODIGO_INCORRECTO", "El código no es correcto."],
  saldo_insuficiente: [
    "PUNTOS_SALDO_INSUFICIENTE",
    "Ya no tienes esos puntos disponibles: pide otro código.",
  ],
};

/**
 * `POST /v1/pedidos/{id}/puntos/confirmar`: confirma el código y reserva los puntos para el pedido
 * (regla 18). El intento fallido queda guardado aunque responda error. Nulo si el pedido no es de
 * la cuenta.
 */
export async function confirmarCanjeWeb(
  datos: { clienteWebId: string; numero: string; codigo: string },
  opciones: { claves?: ClavesCodigos } = {},
): Promise<CanjeWebReservado | null> {
  const clienteWebId = z.uuid().parse(datos.clienteWebId);
  const codigo = z
    .string()
    .regex(/^\d{6}$/)
    .parse(datos.codigo);
  const claves = opciones.claves ?? clavesCodigosDelEntorno();
  const r = await obtenerDb().transaction(async (tx): Promise<ResultadoConfirmar> => {
    const l = await leer(tx, clienteWebId, datos.numero, false);
    const sin = { puntos: null, monto: null, total_a_pagar: null };
    if (!l?.pedido) return { resultado: "no_encontrado", ...sin };
    const canjeId = l.pedido.codigo?.id ?? l.pedido.reservado?.id;
    if (!canjeId) return { resultado: "sin_codigo", ...sin };
    const filas = await tx.execute<ResultadoConfirmar>(
      sql`select resultado, puntos, monto::text as monto, total_a_pagar::text as total_a_pagar
        from "erp"."puntos_web_confirmar_canje"(${clienteWebId}::uuid, ${datos.numero},
          ${canjeId}::uuid, ${hashCanje(claves, canjeId, codigo)},
          ${MAX_INTENTOS_CODIGO_PUNTOS}::int)`,
    );
    const f = [...filas][0];
    if (!f) throw new Error("Sin resultado al confirmar el código de puntos.");
    return f;
  });
  if (r.resultado === "no_encontrado") return null;
  if (r.resultado === "reservado" && r.puntos !== null && r.monto && r.total_a_pagar) {
    return { puntos: r.puntos, monto: r.monto, totalAPagar: r.total_a_pagar };
  }
  const error = ERRORES_CONFIRMAR[r.resultado];
  if (!error) throw new Error("Resultado desconocido al confirmar el código de puntos.");
  throw new ErrorDeNegocio(error[0], error[1]);
}

/** `DELETE /v1/pedidos/{id}/puntos`: suelta el código o el canje del pedido. Nulo si no es suyo. */
export async function quitarCanjeWeb(datos: {
  clienteWebId: string;
  numero: string;
}): Promise<{ quitado: true } | null> {
  const clienteWebId = z.uuid().parse(datos.clienteWebId);
  const filas = await obtenerDb().execute<{ resultado: string }>(
    sql`select "erp"."puntos_web_quitar_canje"(${clienteWebId}::uuid, ${datos.numero})
      as resultado`,
  );
  const r = [...filas][0]?.resultado;
  if (r === "no_encontrado") return null;
  if (r === "no_editable") {
    throw new ErrorDeNegocio(
      "PEDIDO_NO_EDITABLE",
      "El pedido ya no espera el pago: los puntos no se pueden cambiar.",
    );
  }
  if (r !== "quitado") throw new Error("Resultado desconocido al quitar el canje.");
  return { quitado: true };
}

/**
 * La tienda canceló el pedido (PP-12): su reserva de puntos se libera en la misma transacción. Lo
 * llama `cancelarPedidoWeb` (rol `aspire_api`) después de marcarlo cancelado.
 */
export async function liberarCanjesDePedidoWebCancelado(tx: Tx, pedidoId: string): Promise<number> {
  const filas = await tx.execute<{ liberados: number }>(
    sql`select "erp"."pedido_web_liberar_canjes"(${pedidoId}::uuid) as liberados`,
  );
  return Number([...filas][0]?.liberados ?? 0);
}
