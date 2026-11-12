// Gestión de usuarios (docs/modulos/acceso.md, sección 5). Cada función verifica el permiso
// del actor antes de tocar datos: una pantalla no puede olvidarse de hacerlo.
import { obtenerDb } from "@aspire/db";
import { cuenta, local, usuario, usuarioLocal } from "@aspire/db/schema";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { autorizar, localesPermitidos, ROLES, type Actor, type Rol } from "./permisos";
import {
  correoInterno,
  esCorreoInterno,
  esquemaClave,
  esquemaPin,
  esquemaUsuario,
} from "./politicas";
import {
  cerrarSesionesDeUsuario,
  contarAdminsActivos,
  insertarUsuario,
  type DatosNuevoUsuario,
} from "./servicio";
import { validarCambioUsuario, type UsuarioResumen } from "./usuarios";

// ── Entradas (validadas con Zod en el servidor) ─────────────────────────────

const esquemaFecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.")
  .nullable();

const esquemaCorreo = z
  .email("Correo inválido.")
  .refine((c) => !esCorreoInterno(c), "Ese correo no se puede usar.")
  .nullable();

export const esquemaDatosUsuario = z.object({
  nombre: z.string().trim().min(2, "Escribe el nombre.").max(120),
  email: esquemaCorreo,
  rol: z.enum(ROLES),
  locales: z.array(z.uuid()).max(20),
  vigenteHasta: esquemaFecha,
});
export type DatosUsuario = z.infer<typeof esquemaDatosUsuario>;

export const esquemaNuevoUsuario = esquemaDatosUsuario.extend({
  usuario: esquemaUsuario,
  claveInicial: esquemaClave,
});
export type NuevoUsuario = z.infer<typeof esquemaNuevoUsuario>;

// ── Lectura ─────────────────────────────────────────────────────────────────

export interface UsuarioListado {
  id: string;
  nombre: string;
  usuario: string;
  email: string | null;
  rol: Rol;
  activo: boolean;
  vigenteHasta: string | null;
  tienePin: boolean;
  bloqueadoHasta: Date | null;
  locales: { id: string; codigo: string; nombre: string }[];
}

export interface FiltrosUsuarios {
  rol?: Rol;
  localId?: string;
  estado?: "activos" | "inactivos";
}

async function localesDeUsuarios(ids: string[]) {
  if (ids.length === 0) return new Map<string, UsuarioListado["locales"]>();
  const filas = await obtenerDb()
    .select({
      usuarioId: usuarioLocal.usuarioId,
      id: local.id,
      codigo: local.codigo,
      nombre: local.nombre,
    })
    .from(usuarioLocal)
    .innerJoin(local, eq(local.id, usuarioLocal.localId))
    .where(inArray(usuarioLocal.usuarioId, ids))
    .orderBy(asc(local.codigo));
  const mapa = new Map<string, UsuarioListado["locales"]>();
  for (const f of filas) {
    const lista = mapa.get(f.usuarioId) ?? [];
    lista.push({ id: f.id, codigo: f.codigo, nombre: f.nombre });
    mapa.set(f.usuarioId, lista);
  }
  return mapa;
}

/** Admin ve a todos; la encargada, solo a quienes trabajan en sus locales. */
export async function listarUsuarios(
  actor: Actor,
  filtros: FiltrosUsuarios = {},
): Promise<UsuarioListado[]> {
  const alcance = localesPermitidos(actor, "usuarios.ver");
  if (alcance !== "todos" && alcance.length === 0) autorizar(actor, "usuarios.ver");

  const condiciones: SQL[] = [];
  if (filtros.rol) condiciones.push(eq(usuario.rol, filtros.rol));
  if (filtros.estado) condiciones.push(eq(usuario.activo, filtros.estado === "activos"));

  const localesFiltro =
    alcance === "todos"
      ? filtros.localId
        ? [filtros.localId]
        : null
      : filtros.localId
        ? alcance.filter((id) => id === filtros.localId)
        : [...alcance];
  if (localesFiltro) {
    if (localesFiltro.length === 0) return [];
    const ids = obtenerDb()
      .select({ id: usuarioLocal.usuarioId })
      .from(usuarioLocal)
      .where(inArray(usuarioLocal.localId, localesFiltro));
    condiciones.push(inArray(usuario.id, ids));
  }

  const filas = await obtenerDb()
    .select({ id: usuario.id })
    .from(usuario)
    .where(and(...condiciones))
    .orderBy(asc(usuario.name));
  return listarUsuariosPorId(filas.map((f) => f.id));
}

export async function obtenerUsuario(actor: Actor, id: string): Promise<UsuarioListado> {
  autorizar(actor, "usuarios.gestionar");
  const [encontrado] = await listarUsuariosPorId([id]);
  if (!encontrado) throw new ErrorDeNegocio("USUARIO_NO_EXISTE", "Ese usuario no existe.");
  return encontrado;
}

async function listarUsuariosPorId(ids: string[]): Promise<UsuarioListado[]> {
  if (ids.length === 0) return [];
  const filas = await obtenerDb()
    .select({
      id: usuario.id,
      nombre: usuario.name,
      usuario: usuario.username,
      email: usuario.email,
      rol: usuario.rol,
      activo: usuario.activo,
      vigenteHasta: usuario.vigenteHasta,
      pin: usuario.pinAprobacionHash,
      bloqueadoHasta: usuario.bloqueadoHasta,
    })
    .from(usuario)
    .where(inArray(usuario.id, ids))
    .orderBy(asc(usuario.name));
  const locales = await localesDeUsuarios(ids);
  return filas.map(({ pin, email, ...f }) => ({
    ...f,
    email: esCorreoInterno(email) ? null : email,
    tienePin: pin !== null,
    locales: locales.get(f.id) ?? [],
  }));
}

// ── Escritura ───────────────────────────────────────────────────────────────

type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

function resumen(actor: Actor): UsuarioResumen {
  return { id: actor.id, rol: actor.rol, activo: actor.activo, locales: actor.locales };
}

async function leerParaCambio(tx: Tx, id: string) {
  const [fila] = await tx
    .select({
      id: usuario.id,
      nombre: usuario.name,
      email: usuario.email,
      rol: usuario.rol,
      activo: usuario.activo,
      vigenteHasta: usuario.vigenteHasta,
      username: usuario.username,
    })
    .from(usuario)
    .where(eq(usuario.id, id))
    .for("update");
  if (!fila) throw new ErrorDeNegocio("USUARIO_NO_EXISTE", "Ese usuario no existe.");
  const locales = (
    await tx
      .select({ id: usuarioLocal.localId })
      .from(usuarioLocal)
      .where(eq(usuarioLocal.usuarioId, id))
  ).map((l) => l.id);
  return { ...fila, locales };
}

async function verificarLocalesActivos(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const encontrados = await tx
    .select({ id: local.id })
    .from(local)
    .where(and(inArray(local.id, [...ids]), eq(local.activo, true)));
  if (encontrados.length !== new Set(ids).size) {
    throw new ErrorDeNegocio("LOCAL_INVALIDO", "Alguno de los locales no existe o está inactivo.");
  }
}

function esUnicoDuplicado(error: unknown, restriccion: string): boolean {
  let actual: unknown = error;
  while (actual instanceof Error) {
    const e = actual as Error & { code?: string; constraint_name?: string };
    if (e.code === "23505" && e.constraint_name === restriccion) return true;
    actual = e.cause;
  }
  return false;
}

export async function crearUsuario(
  actor: Actor,
  entrada: NuevoUsuario,
  ip: string | null,
): Promise<string> {
  autorizar(actor, "usuarios.gestionar");
  const datos = esquemaNuevoUsuario.parse(entrada);
  try {
    return await obtenerDb().transaction(async (tx) => {
      validarCambioUsuario({
        quien: resumen(actor),
        antes: null,
        despues: { id: "", rol: datos.rol, activo: true, locales: datos.locales },
        adminsActivos: await contarAdminsActivos(tx),
      });
      await verificarLocalesActivos(tx, datos.locales);
      const nuevo: DatosNuevoUsuario = { ...datos, debeCambiarClave: true };
      return insertarUsuario(tx, nuevo, actor.id, ip);
    });
  } catch (error) {
    // Sin correo propio se usa uno interno armado con el usuario: si ese choca, el repetido
    // es el usuario, no un correo que la persona escribió.
    if (
      esUnicoDuplicado(error, "usuario_usuario_unique") ||
      (esUnicoDuplicado(error, "usuario_email_unique") && datos.email === null)
    ) {
      throw new ErrorDeNegocio("USUARIO_DUPLICADO", "Ya existe alguien con ese usuario.");
    }
    if (esUnicoDuplicado(error, "usuario_email_unique")) {
      throw new ErrorDeNegocio("CORREO_DUPLICADO", "Ya existe alguien con ese correo.");
    }
    throw error;
  }
}

export async function editarUsuario(
  actor: Actor,
  id: string,
  entrada: DatosUsuario,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "usuarios.gestionar");
  const datos = esquemaDatosUsuario.parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const antes = await leerParaCambio(tx, id);
      const { cerrarSesiones } = validarCambioUsuario({
        quien: resumen(actor),
        antes,
        despues: { id, rol: datos.rol, activo: antes.activo, locales: datos.locales },
        adminsActivos: await contarAdminsActivos(tx),
      });
      await verificarLocalesActivos(tx, datos.locales);

      await tx
        .update(usuario)
        .set({
          name: datos.nombre,
          email: datos.email ?? correoInterno(antes.username),
          rol: datos.rol,
          vigenteHasta: datos.vigenteHasta,
        })
        .where(eq(usuario.id, id));
      await tx.delete(usuarioLocal).where(eq(usuarioLocal.usuarioId, id));
      if (datos.locales.length > 0) {
        await tx
          .insert(usuarioLocal)
          .values(
            datos.locales.map((localId) => ({ usuarioId: id, localId, createdBy: actor.id })),
          );
      }
      if (cerrarSesiones) await cerrarSesionesDeUsuario(id, tx);

      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "usuario",
        entidadId: id,
        antes: {
          nombre: antes.nombre,
          email: esCorreoInterno(antes.email) ? null : antes.email,
          rol: antes.rol,
          locales: antes.locales,
          vigenteHasta: antes.vigenteHasta,
        },
        despues: { ...datos },
        ip,
      });
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "usuario_email_unique")) {
      throw new ErrorDeNegocio("CORREO_DUPLICADO", "Ya existe alguien con ese correo.");
    }
    throw error;
  }
}

export async function cambiarEstadoUsuario(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "usuarios.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const antes = await leerParaCambio(tx, id);
    if (antes.activo === activo) return;
    validarCambioUsuario({
      quien: resumen(actor),
      antes,
      despues: { ...antes, activo },
      adminsActivos: await contarAdminsActivos(tx),
    });
    await tx
      .update(usuario)
      .set({ activo, ...(activo ? { intentosFallidos: 0, bloqueadoHasta: null } : {}) })
      .where(eq(usuario.id, id));
    if (!activo) await cerrarSesionesDeUsuario(id, tx);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "usuario",
      entidadId: id,
      antes: { activo: antes.activo },
      despues: { activo },
      ip,
    });
  });
}

/** El admin pone una contraseña temporal; el usuario debe cambiarla al entrar. */
export async function restablecerClave(
  actor: Actor,
  id: string,
  claveTemporal: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "usuarios.gestionar");
  const clave = esquemaClave.parse(claveTemporal);
  await obtenerDb().transaction(async (tx) => {
    await leerParaCambio(tx, id);
    await tx
      .update(cuenta)
      .set({ password: await hashPassword(clave) })
      .where(and(eq(cuenta.userId, id), eq(cuenta.providerId, "credential")));
    await tx
      .update(usuario)
      .set({ debeCambiarClave: true, intentosFallidos: 0, bloqueadoHasta: null })
      .where(eq(usuario.id, id));
    await cerrarSesionesDeUsuario(id, tx);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "usuario",
      entidadId: id,
      despues: { restablecimientoDeContrasena: true },
      ip,
    });
  });
}

// ── PIN de aprobación ───────────────────────────────────────────────────────

const ROLES_CON_PIN: readonly Rol[] = ["admin", "encargada"];

/** El propio usuario define su PIN, confirmando con su contraseña. */
export async function definirPin(
  actor: Actor,
  claveActual: string,
  pin: string,
  ip: string | null,
): Promise<void> {
  if (!ROLES_CON_PIN.includes(actor.rol)) {
    throw new ErrorDeNegocio("PIN_NO_APLICA", "Tu rol no usa PIN de aprobación.");
  }
  const pinValido = esquemaPin.parse(pin);
  const db = obtenerDb();
  const [credencial] = await db
    .select({ hash: cuenta.password })
    .from(cuenta)
    .where(and(eq(cuenta.userId, actor.id), eq(cuenta.providerId, "credential")));
  if (
    !credencial?.hash ||
    !(await verifyPassword({ hash: credencial.hash, password: claveActual }))
  ) {
    throw new ErrorDeNegocio("CLAVE_INCORRECTA", "Tu contraseña no es correcta.");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(usuario)
      .set({
        pinAprobacionHash: await hashPassword(pinValido),
        pinIntentosFallidos: 0,
        pinBloqueadoHasta: null,
      })
      .where(eq(usuario.id, actor.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "usuario",
      entidadId: actor.id,
      despues: { definicionDePin: true },
      ip,
    });
  });
}

/** El admin borra el PIN de alguien para que lo vuelva a definir. */
export async function borrarPin(actor: Actor, id: string, ip: string | null): Promise<void> {
  autorizar(actor, "usuarios.gestionar");
  await obtenerDb().transaction(async (tx) => {
    await leerParaCambio(tx, id);
    await tx
      .update(usuario)
      .set({ pinAprobacionHash: null, pinIntentosFallidos: 0, pinBloqueadoHasta: null })
      .where(eq(usuario.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "usuario",
      entidadId: id,
      despues: { borradoDePin: true },
      ip,
    });
  });
}

/** Para los formularios: locales activos a los que se puede asignar gente. */
export async function listarLocalesAsignables(actor: Actor) {
  autorizar(actor, "usuarios.gestionar");
  return obtenerDb()
    .select({ id: local.id, codigo: local.codigo, nombre: local.nombre, tipo: local.tipo })
    .from(local)
    .where(eq(local.activo, true))
    .orderBy(asc(local.codigo));
}

/** Para "Mi cuenta": si el usuario ya definió su PIN (sin exponer el hash). */
export async function tienePinDefinido(usuarioId: string): Promise<boolean> {
  const [fila] = await obtenerDb()
    .select({ pin: usuario.pinAprobacionHash })
    .from(usuario)
    .where(eq(usuario.id, usuarioId));
  return fila?.pin != null;
}
