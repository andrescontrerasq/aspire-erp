// Tokens de servicio de la tienda contra la base (docs/modulos/tienda.md, sección 11; entrega W1c1).
//
// - Crear y desactivar los hace el script `pnpm db:token-tienda` (rol aspire_app). El token en claro
//   se devuelve UNA vez al crearlo; en la base, en la auditoría y en los registros solo hay su hash
//   (o nada). Puede haber dos activos a la vez para rotar; un token desactivado no se reactiva.
// - Autenticar lo hace el proceso de `apps/api`, que corre con el rol aspire_api: solo lee la tabla
//   y anota el último uso. Por eso `autenticarTokenServicio` no escribe nada más.
import { obtenerDb } from "@aspire/db";
import { tokenServicio } from "@aspire/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { generarToken, hashearToken, tieneFormatoDeToken } from "./tokens";

/** El último uso se anota a lo más una vez por minuto: una escritura por cada solicitud sobraría. */
const MS_ENTRE_ANOTACIONES_DE_USO = 60_000;

const LARGO_NOMBRE = { minimo: 3, maximo: 60 };

/** Crea un token activo y lo devuelve en claro, una sola vez. */
export async function crearTokenServicio(entrada: {
  nombre: string;
  /** Usuario que lo crea; nulo cuando lo hace el script de administración. */
  creadoPor?: string | null;
}): Promise<{ id: string; token: string }> {
  const nombre = entrada.nombre.trim();
  if (nombre.length < LARGO_NOMBRE.minimo || nombre.length > LARGO_NOMBRE.maximo) {
    throw new ErrorDeNegocio(
      "NOMBRE_INVALIDO",
      `El nombre del token debe tener de ${String(LARGO_NOMBRE.minimo)} a ${String(LARGO_NOMBRE.maximo)} caracteres.`,
    );
  }
  const token = generarToken();
  try {
    const id = await obtenerDb().transaction(async (tx) => {
      const [fila] = await tx
        .insert(tokenServicio)
        .values({ nombre, hash: hashearToken(token), createdBy: entrada.creadoPor ?? null })
        .returning({ id: tokenServicio.id });
      if (!fila) throw new Error("No se pudo crear el token de servicio.");
      // Solo el nombre: ni el token ni su hash van a la auditoría.
      await registrarAuditoria(tx, {
        usuarioId: entrada.creadoPor ?? null,
        accion: "crear",
        entidad: "token_servicio",
        entidadId: fila.id,
        despues: { nombre },
        ip: null,
      });
      return fila.id;
    });
    return { id, token };
  } catch (error) {
    if (esUnicoDuplicado(error, "token_servicio_nombre_unique")) {
      throw new ErrorDeNegocio("TOKEN_DUPLICADO", "Ya existe un token con ese nombre.");
    }
    throw error;
  }
}

/**
 * Reconoce un token. Devuelve su id y nombre si es válido y está activo; si no, `null` (sin decir
 * por qué). Anota el último uso, a lo más una vez por minuto.
 */
export async function autenticarTokenServicio(
  token: string,
  opciones: { ahora?: Date } = {},
): Promise<{ id: string; nombre: string } | null> {
  if (!tieneFormatoDeToken(token)) return null;
  const ahora = opciones.ahora ?? new Date();
  const db = obtenerDb();

  const [fila] = await db
    .select({
      id: tokenServicio.id,
      nombre: tokenServicio.nombre,
      ultimoUsoEn: tokenServicio.ultimoUsoEn,
    })
    .from(tokenServicio)
    .where(and(eq(tokenServicio.hash, hashearToken(token)), eq(tokenServicio.activo, true)));
  if (!fila) return null;

  if (
    fila.ultimoUsoEn === null ||
    ahora.getTime() - fila.ultimoUsoEn.getTime() >= MS_ENTRE_ANOTACIONES_DE_USO
  ) {
    await db.update(tokenServicio).set({ ultimoUsoEn: ahora }).where(eq(tokenServicio.id, fila.id));
  }
  return { id: fila.id, nombre: fila.nombre };
}

/** Desactiva el token con ese nombre. `false` si no existe o ya estaba desactivado. */
export async function desactivarTokenServicio(nombre: string): Promise<boolean> {
  return obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .select({ id: tokenServicio.id, activo: tokenServicio.activo })
      .from(tokenServicio)
      .where(eq(tokenServicio.nombre, nombre.trim()))
      .for("update");
    if (!fila?.activo) return false;

    await tx
      .update(tokenServicio)
      .set({ activo: false, desactivadoEn: new Date() })
      .where(eq(tokenServicio.id, fila.id));
    await registrarAuditoria(tx, {
      usuarioId: null,
      accion: "desactivar",
      entidad: "token_servicio",
      entidadId: fila.id,
      despues: { activo: false },
      ip: null,
    });
    return true;
  });
}

export interface TokenServicioResumen {
  id: string;
  nombre: string;
  activo: boolean;
  ultimoUsoEn: Date | null;
  creadoEn: Date;
}

/** Los tokens, del más viejo al más nuevo. Nunca incluye el hash. */
export async function listarTokensServicio(): Promise<TokenServicioResumen[]> {
  return obtenerDb()
    .select({
      id: tokenServicio.id,
      nombre: tokenServicio.nombre,
      activo: tokenServicio.activo,
      ultimoUsoEn: tokenServicio.ultimoUsoEn,
      creadoEn: tokenServicio.createdAt,
    })
    .from(tokenServicio)
    .orderBy(asc(tokenServicio.createdAt));
}
