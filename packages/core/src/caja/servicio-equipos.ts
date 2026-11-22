// Equipo de caja (docs/modulos/pos.md, sección 3): la laptop o mini PC vinculada a una caja.
// El navegador guarda el token en una cookie `HttpOnly`; la base solo guarda su hash. La tienda
// activa del POS sale siempre del token, nunca de lo que mande el formulario.
import { obtenerDb } from "@aspire/db";
import { almacen, caja, equipoCaja, local, usuario } from "@aspire/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";

/** Lo que el servidor sabe de la caja a partir del token del equipo. */
export interface CajaDelEquipo {
  equipoId: string;
  equipoNombre: string;
  cajaId: string;
  cajaNombre: string;
  localId: string;
  localNombre: string;
  /** El almacén de la tienda: de aquí sale el stock que se vende. */
  almacenId: string;
  fondoFijo: string;
}

/** Hash del token del equipo (SHA-256 en hexadecimal). El token tiene 256 bits al azar. */
export function hashTokenEquipo(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

const esquemaVincular = z.object({
  cajaId: z.uuid(),
  nombre: z.string().trim().min(1, "Escribe un nombre para el equipo.").max(60),
});

/**
 * Vincula el navegador a una caja (solo el admin). Devuelve el token, que solo se ve esta vez:
 * la app lo guarda en la cookie y la base, su hash.
 */
export async function vincularEquipo(
  actor: Actor,
  datos: z.input<typeof esquemaVincular>,
  ip: string | null,
): Promise<{ equipoId: string; token: string }> {
  autorizar(actor, "maestros.gestionar");
  const { cajaId, nombre } = esquemaVincular.parse(datos);
  const token = randomBytes(32).toString("base64url");

  return obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .select({ activa: caja.activo, localActivo: local.activo })
      .from(caja)
      .innerJoin(local, eq(local.id, caja.localId))
      .where(eq(caja.id, cajaId));
    if (!fila) throw new ErrorDeNegocio("CAJA_NO_EXISTE", "Esa caja no existe.");
    if (!fila.activa || !fila.localActivo) {
      throw new ErrorDeNegocio("CAJA_INACTIVA", "Esa caja o su tienda está desactivada.");
    }
    const [equipo] = await tx
      .insert(equipoCaja)
      .values({ cajaId, nombre, tokenHash: hashTokenEquipo(token), vinculadoPor: actor.id })
      .returning({ id: equipoCaja.id });
    if (!equipo) throw new Error("No se pudo vincular el equipo.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "equipo_caja",
      entidadId: equipo.id,
      despues: { cajaId, nombre },
      ip,
    });
    return { equipoId: equipo.id, token };
  });
}

/** Desvincula un equipo (por ejemplo, si se pierde la laptop). Su token deja de servir. */
export async function desvincularEquipo(
  actor: Actor,
  equipoId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const id = z.uuid().parse(equipoId);
  await obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .update(equipoCaja)
      .set({ desvinculadoPor: actor.id, desvinculadoEn: new Date() })
      .where(and(eq(equipoCaja.id, id), isNull(equipoCaja.desvinculadoEn)))
      .returning({ cajaId: equipoCaja.cajaId, nombre: equipoCaja.nombre });
    if (!fila) {
      throw new ErrorDeNegocio("EQUIPO_NO_VINCULADO", "Ese equipo no está vinculado.");
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "desactivar",
      entidad: "equipo_caja",
      entidadId: id,
      antes: fila,
      ip,
    });
  });
}

/** La caja del equipo, o `null` si el token no existe, se desvinculó o la caja está inactiva. */
export async function cajaDelEquipo(
  db: Ejecutor,
  token: string | null | undefined,
): Promise<CajaDelEquipo | null> {
  if (!token || token.length > 200) return null;
  const filas = await db
    .select({
      equipoId: equipoCaja.id,
      equipoNombre: equipoCaja.nombre,
      cajaId: caja.id,
      cajaNombre: caja.nombre,
      localId: caja.localId,
      localNombre: local.nombre,
      almacenId: almacen.id,
      fondoFijo: caja.fondoFijo,
    })
    .from(equipoCaja)
    .innerJoin(caja, eq(caja.id, equipoCaja.cajaId))
    .innerJoin(local, eq(local.id, caja.localId))
    .innerJoin(
      almacen,
      and(eq(almacen.localId, caja.localId), eq(almacen.tipo, "normal"), eq(almacen.activo, true)),
    )
    .where(
      and(
        eq(equipoCaja.tokenHash, hashTokenEquipo(token)),
        isNull(equipoCaja.desvinculadoEn),
        eq(caja.activo, true),
        eq(local.activo, true),
      ),
    );
  if (filas.length > 1) {
    throw new Error("La tienda de la caja tiene más de un almacén activo.");
  }
  return filas[0] ?? null;
}

/** Como `cajaDelEquipo`, pero lanza `EQUIPO_NO_VINCULADO` si el navegador no es de una caja. */
export async function exigirCajaDelEquipo(
  db: Ejecutor,
  token: string | null | undefined,
): Promise<CajaDelEquipo> {
  const datos = await cajaDelEquipo(db, token);
  if (!datos) {
    throw new ErrorDeNegocio(
      "EQUIPO_NO_VINCULADO",
      "Este navegador no está vinculado a una caja. Pide al admin que lo vincule.",
    );
  }
  return datos;
}

export interface CajaParaVincular {
  cajaId: string;
  cajaNombre: string;
  localId: string;
  localNombre: string;
}

/** Las cajas activas de las tiendas activas, para elegir al vincular un equipo (solo el admin). */
export async function listarCajasParaVincular(actor: Actor): Promise<CajaParaVincular[]> {
  autorizar(actor, "maestros.gestionar");
  return obtenerDb()
    .select({
      cajaId: caja.id,
      cajaNombre: caja.nombre,
      localId: local.id,
      localNombre: local.nombre,
    })
    .from(caja)
    .innerJoin(local, eq(local.id, caja.localId))
    .where(and(eq(caja.activo, true), eq(local.activo, true)))
    .orderBy(asc(local.codigo), asc(caja.nombre));
}

export interface EquipoVinculado {
  equipoId: string;
  cajaId: string;
  nombre: string;
  vinculadoEn: Date;
  vinculadoPor: string;
}

/** Los equipos vinculados hoy a las cajas de un local, para desvincularlos (solo el admin). */
export async function listarEquiposDeLocal(
  actor: Actor,
  localId: string,
): Promise<EquipoVinculado[]> {
  autorizar(actor, "maestros.gestionar");
  const id = z.uuid().parse(localId);
  return obtenerDb()
    .select({
      equipoId: equipoCaja.id,
      cajaId: equipoCaja.cajaId,
      nombre: equipoCaja.nombre,
      vinculadoEn: equipoCaja.vinculadoEn,
      vinculadoPor: usuario.name,
    })
    .from(equipoCaja)
    .innerJoin(caja, eq(caja.id, equipoCaja.cajaId))
    .innerJoin(usuario, eq(usuario.id, equipoCaja.vinculadoPor))
    .where(and(eq(caja.localId, id), isNull(equipoCaja.desvinculadoEn)))
    .orderBy(asc(equipoCaja.vinculadoEn));
}
