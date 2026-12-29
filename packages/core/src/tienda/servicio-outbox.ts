// Bandeja de salida de eventos hacia la tienda (docs/modulos/tienda.md, secciones 4.5 y 4.6;
// entrega W1b2).
//
// - `encolarEvento` escribe el evento en la MISMA transacción que el cambio: si se revierte, no hay
//   evento. Lo llaman los servicios de catálogo, inventario y pedidos (los ganchos van en la W1b3);
//   `tienda` no importa ninguno de esos módulos: ellos arman su payload y se lo pasan.
// - `tomarLote`, `marcarEnviado` y `registrarFallo` los usa el publicador del worker. Un evento
//   tomado queda «arrendado» unos minutos: otro worker no lo toma, y si este se cae, vuelve a salir.
//
// Los eventos llevan solo datos de catálogo y disponibilidad: ningún dato personal, costo ni
// margen (sección 7). `ultimo_error` guarda un motivo corto, nunca el cuerpo de la respuesta.
import { esquemaEvento, type Evento } from "@aspire/contratos";
import { obtenerDb } from "@aspire/db";
import { disponibilidadWebNivel, outbox } from "@aspire/db/schema";
import { and, asc, eq, inArray, lt, lte, notInArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  armarLote,
  planDeReintento,
  resultadoDeEnvio,
  TAMANO_LOTE,
  type NivelDisponibilidad,
} from "./reglas";

type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

/** Cuánto «pertenece» un evento tomado a un worker antes de que otro pueda tomarlo. */
export const ARRENDAMIENTO_MS = 2 * 60_000;

const DIAS_DE_DEPURACION = 30;
const LARGO_MAXIMO_ERROR = 200;
/** Se leen más filas que el lote porque los reemplazados no ocupan lugar en él. */
const FACTOR_DE_LECTURA = 5;

/** El evento no cumple el contrato: es un error de programación, y revierte el cambio. */
export class EventoInvalido extends Error {
  constructor(
    readonly tipo: string,
    detalle: string,
  ) {
    super(`Evento «${tipo}» inválido según el contrato con la tienda: ${detalle}`);
    this.name = "EventoInvalido";
  }
}

export interface EventoPorEncolar {
  tipo: string;
  entidadId: string;
  datos: unknown;
}

/**
 * Escribe un evento pendiente dentro de la transacción del cambio. La `version` se toma aquí,
 * después de escribir el cambio: dos cambios de la misma entidad nunca se publican fuera de orden.
 */
export async function encolarEvento(
  tx: Tx,
  evento: EventoPorEncolar,
): Promise<{ id: string; version: string }> {
  // Se valida el sobre completo con un id y una version de relleno: lo que importa es `datos`.
  const prueba = esquemaEvento.safeParse({
    id: randomUUID(),
    tipo: evento.tipo,
    entidad_id: evento.entidadId,
    version: "1",
    ocurrido_en: new Date().toISOString(),
    esquema: 1,
    datos: evento.datos,
  });
  if (!prueba.success) {
    const primero = prueba.error.issues[0];
    const donde = primero ? primero.path.join(".") : "";
    throw new EventoInvalido(evento.tipo, `${donde} ${primero?.message ?? ""}`.trim());
  }

  const [fila] = await tx
    .insert(outbox)
    .values({ tipo: evento.tipo, entidadId: evento.entidadId, datos: evento.datos })
    .returning({ id: outbox.id, version: outbox.version });
  if (!fila) throw new Error("No se pudo escribir el evento en el outbox.");
  return fila;
}

export interface EventoParaEnviar {
  /** Id del evento en el `outbox` (es el `id` del sobre). */
  id: string;
  /** Intentos contando este. */
  intentos: number;
  /** El sobre listo para firmar y enviar. */
  evento: Evento;
}

/**
 * Toma hasta `limite` eventos listos para enviar, en orden de `version`, y los deja arrendados.
 * De varios cambios de la misma entidad solo sale el último; los demás pasan a `reemplazado`.
 * `entidades` limita el lote a esas entidades (pruebas y reprocesos). Los tipos de `retener` ni se
 * leen: siguen pendientes, sin gastar intentos ni ocupar lugar, hasta que la tienda los reconozca.
 */
export async function tomarLote(opciones: {
  ahora?: Date;
  limite?: number;
  entidades?: readonly string[];
  retener?: readonly string[];
}): Promise<EventoParaEnviar[]> {
  const ahora = opciones.ahora ?? new Date();
  const limite = opciones.limite ?? TAMANO_LOTE;

  return obtenerDb().transaction(async (tx) => {
    // Sin `ahora`, se compara con la hora de la base: `proximo_intento_en` nace con su `now()`
    // (microsegundos) y la hora de JS (milisegundos) puede quedar atrás del evento recién escrito.
    const listo = opciones.ahora
      ? lte(outbox.proximoIntentoEn, opciones.ahora)
      : lte(outbox.proximoIntentoEn, sql`now()`);
    const filtros = [eq(outbox.estado, "pendiente"), listo];
    if (opciones.entidades) filtros.push(inArray(outbox.entidadId, [...opciones.entidades]));

    if (opciones.retener && opciones.retener.length > 0) {
      filtros.push(notInArray(outbox.tipo, [...opciones.retener]));
    }

    // SKIP LOCKED: dos workers a la vez toman eventos distintos.
    const leidos = await tx
      .select()
      .from(outbox)
      .where(and(...filtros))
      .orderBy(asc(outbox.version))
      .limit(limite * FACTOR_DE_LECTURA)
      .for("update", { skipLocked: true });

    const { enviar, reemplazar } = armarLote(
      leidos.map((f) => ({ id: f.id, tipo: f.tipo, entidadId: f.entidadId, version: f.version })),
      limite,
    );
    if (reemplazar.length > 0) {
      await tx.update(outbox).set({ estado: "reemplazado" }).where(inArray(outbox.id, reemplazar));
    }
    if (enviar.length === 0) return [];

    const arrendadoHasta = new Date(ahora.getTime() + ARRENDAMIENTO_MS);
    await tx
      .update(outbox)
      .set({ intentos: sql`${outbox.intentos} + 1`, proximoIntentoEn: arrendadoHasta })
      .where(
        inArray(
          outbox.id,
          enviar.map((e) => e.id),
        ),
      );

    const porId = new Map(leidos.map((f) => [f.id, f]));
    const lote: EventoParaEnviar[] = [];
    for (const { id } of enviar) {
      const fila = porId.get(id);
      if (!fila) continue;
      const sobre = esquemaEvento.safeParse({
        id: fila.id,
        tipo: fila.tipo,
        entidad_id: fila.entidadId,
        version: fila.version,
        ocurrido_en: fila.createdAt.toISOString(),
        esquema: fila.esquema,
        datos: fila.datos,
      });
      if (!sobre.success) {
        // Quedó guardado con un contrato que ya no vale: no se envía y no se reintenta.
        await tx
          .update(outbox)
          .set({ estado: "fallido", ultimoError: "No pasa el esquema vigente del contrato." })
          .where(eq(outbox.id, id));
        continue;
      }
      lote.push({ id, intentos: fila.intentos + 1, evento: sobre.data });
    }
    return lote;
  });
}

/** Cuántos eventos de esos tipos esperan en el `outbox` sin haberse enviado. */
export async function contarEventosRetenidos(tipos: readonly string[]): Promise<number> {
  if (tipos.length === 0) return 0;
  return obtenerDb().$count(
    outbox,
    and(eq(outbox.estado, "pendiente"), inArray(outbox.tipo, [...tipos])),
  );
}

/** La tienda aceptó el evento. */
export async function marcarEnviado(id: string, ahora: Date = new Date()): Promise<void> {
  await obtenerDb()
    .update(outbox)
    .set({ estado: "enviado", enviadoEn: ahora, ultimoError: null })
    .where(and(eq(outbox.id, id), eq(outbox.estado, "pendiente")));
}

/**
 * Registra un envío fallido. `estadoHttp` es el código de la respuesta, o `null` si no hubo.
 * Devuelve si se reintentará o si el evento quedó `fallido` (422, o pasadas las 24 h).
 */
export async function registrarFallo(entrada: {
  id: string;
  estadoHttp: number | null;
  /** Motivo corto, sin datos personales; se recorta a 200 caracteres. */
  error: string;
  ahora?: Date;
}): Promise<"reintentar" | "fallido"> {
  const ahora = entrada.ahora ?? new Date();
  const db = obtenerDb();
  const [fila] = await db.select().from(outbox).where(eq(outbox.id, entrada.id));
  if (!fila) throw new Error(`No existe el evento ${entrada.id}.`);
  if (resultadoDeEnvio(entrada.estadoHttp) === "enviado") {
    throw new Error("registrarFallo recibió una respuesta exitosa: usa marcarEnviado.");
  }
  const ultimoError = entrada.error.slice(0, LARGO_MAXIMO_ERROR);

  const plan =
    resultadoDeEnvio(entrada.estadoHttp) === "fallido"
      ? ({ accion: "fallido" } as const)
      : planDeReintento({
          intentos: Math.max(1, fila.intentos),
          creadoEn: fila.createdAt,
          ahora,
        });

  if (plan.accion === "fallido") {
    await db
      .update(outbox)
      .set({ estado: "fallido", ultimoError })
      .where(and(eq(outbox.id, fila.id), eq(outbox.estado, "pendiente")));
    return "fallido";
  }
  await db
    .update(outbox)
    .set({ proximoIntentoEn: plan.proximoEn, ultimoError })
    .where(and(eq(outbox.id, fila.id), eq(outbox.estado, "pendiente")));
  return "reintentar";
}

/**
 * Borra lo enviado o reemplazado con más de 30 días, salvo el último evento de cada entidad: la
 * instantánea de la reconciliación (sección 8) sale de ahí. Devuelve cuántos.
 */
export async function depurar(opciones: { ahora?: Date }): Promise<number> {
  const ahora = opciones.ahora ?? new Date();
  const limite = new Date(ahora.getTime() - DIAS_DE_DEPURACION * 24 * 3600_000);
  const borrados = await obtenerDb()
    .delete(outbox)
    .where(
      and(
        inArray(outbox.estado, ["enviado", "reemplazado"]),
        lt(outbox.createdAt, limite),
        sql`exists (
          select 1 from "erp"."outbox" "mas_nuevo"
          where "mas_nuevo"."tipo" = "erp"."outbox"."tipo"
            and "mas_nuevo"."entidad_id" = "erp"."outbox"."entidad_id"
            and "mas_nuevo"."version" > "erp"."outbox"."version"
        )`,
      ),
    )
    .returning({ id: outbox.id });
  return borrados.length;
}

/** El último nivel de disponibilidad web emitido para el SKU; `null` si nunca se emitió. */
export async function leerNivelWeb(skuId: string): Promise<NivelDisponibilidad | null> {
  const [fila] = await obtenerDb()
    .select({ nivel: disponibilidadWebNivel.nivel })
    .from(disponibilidadWebNivel)
    .where(eq(disponibilidadWebNivel.skuId, skuId));
  return fila?.nivel ?? null;
}

/** Igual que `leerNivelWeb`, pero dentro de la transacción del movimiento (ve lo que ella escribió). */
export async function leerNivelWebEn(tx: Tx, skuId: string): Promise<NivelDisponibilidad | null> {
  const [fila] = await tx
    .select({ nivel: disponibilidadWebNivel.nivel })
    .from(disponibilidadWebNivel)
    .where(eq(disponibilidadWebNivel.skuId, skuId));
  return fila?.nivel ?? null;
}

/** Guarda el nivel emitido, en la misma transacción que su evento. */
export async function guardarNivelWeb(
  tx: Tx,
  skuId: string,
  nivel: NivelDisponibilidad,
): Promise<void> {
  await tx
    .insert(disponibilidadWebNivel)
    .values({ skuId, nivel })
    .onConflictDoUpdate({
      target: disponibilidadWebNivel.skuId,
      set: { nivel, updatedAt: new Date() },
    });
}
