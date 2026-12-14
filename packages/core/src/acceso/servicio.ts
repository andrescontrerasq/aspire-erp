// Persistencia del módulo de acceso. Las reglas viven en las funciones puras
// (permisos, politicas, usuarios); aquí solo se leen y escriben las tablas.
import { obtenerDb } from "@aspire/db";
import {
  cuenta,
  dosFactores,
  local,
  pinIntento,
  sesion,
  usuario,
  usuarioLocal,
} from "@aspire/db/schema";
import { hashPassword } from "better-auth/crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { ErrorDeNegocio } from "../errores";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { debeConfigurarDosFactores } from "./dos-factores";
import type { Actor, Rol } from "./permisos";
import {
  correoInterno,
  esCorreoInterno,
  esquemaClave,
  esquemaUsuario,
  estadoSesion,
  estaBloqueado,
  registrarFallo,
  type ContextoSesion,
  type Credencial,
  type EstadoSesion,
} from "./politicas";
import { validarCambioUsuario } from "./usuarios";

/** La sesión se marca como usada como mucho una vez por minuto, para no escribir en cada clic. */
const REFRESCO_ACTIVIDAD_MS = 60_000;

// ── Lectura ─────────────────────────────────────────────────────────────────

export interface UsuarioParaIngreso {
  id: string;
  username: string;
  activo: boolean;
  vigenteHasta: string | null;
  intentosFallidos: number;
  bloqueadoHasta: Date | null;
  debeCambiarClave: boolean;
}

/** Busca por usuario o por correo real. El correo interno nunca sirve para entrar. */
export async function buscarUsuarioParaIngreso(
  credencial: Credencial,
): Promise<UsuarioParaIngreso | null> {
  if (credencial.tipo === "email" && esCorreoInterno(credencial.valor)) return null;
  const columna = credencial.tipo === "email" ? usuario.email : usuario.username;
  const [fila] = await obtenerDb()
    .select({
      id: usuario.id,
      username: usuario.username,
      activo: usuario.activo,
      vigenteHasta: usuario.vigenteHasta,
      intentosFallidos: usuario.intentosFallidos,
      bloqueadoHasta: usuario.bloqueadoHasta,
      debeCambiarClave: usuario.debeCambiarClave,
    })
    .from(usuario)
    .where(eq(columna, credencial.valor));
  return fila ?? null;
}

export interface ActorConDatos extends Actor {
  nombre: string;
  username: string;
  debeCambiarClave: boolean;
  /** Ya confirmó su app autenticadora (acceso.md, sección 13). */
  dosFactoresActivo: boolean;
  /** Su rol exige 2FA y aún no lo configura: no entra a otra pantalla hasta hacerlo (13.2.3). */
  debeConfigurarDosFactores: boolean;
}

/** Arma el actor de `autorizar` desde la base de datos (nunca desde datos del cliente). */
export async function obtenerActor(usuarioId: string): Promise<ActorConDatos | null> {
  const db = obtenerDb();
  const [fila] = await db.select().from(usuario).where(eq(usuario.id, usuarioId));
  if (!fila) return null;
  const locales = await db
    .select({ localId: usuarioLocal.localId })
    .from(usuarioLocal)
    .where(eq(usuarioLocal.usuarioId, usuarioId));
  return {
    id: fila.id,
    rol: fila.rol,
    locales: locales.map((l) => l.localId),
    activo: fila.activo,
    vigenteHasta: fila.vigenteHasta,
    nombre: fila.name,
    username: fila.username,
    debeCambiarClave: fila.debeCambiarClave,
    dosFactoresActivo: fila.twoFactorEnabled,
    debeConfigurarDosFactores: debeConfigurarDosFactores({
      rol: fila.rol,
      dosFactoresActivo: fila.twoFactorEnabled,
    }),
  };
}

// ── Intentos de ingreso ─────────────────────────────────────────────────────

export type MotivoIngresoFallido =
  "credenciales" | "codigo" | "inactivo" | "vencido" | "bloqueado" | "limite_ip";

/** La contraseña errada y el código de 2FA errado suman al mismo bloqueo (acceso.md, 13.2.6). */
const MOTIVOS_QUE_SUMAN: readonly MotivoIngresoFallido[] = ["credenciales", "codigo"];

/** Suma el fallo al usuario (si existe) y lo audita. Devuelve si el usuario quedó bloqueado. */
export async function anotarIngresoFallido(entrada: {
  usuarioId: string | null;
  motivo: MotivoIngresoFallido;
  ip: string | null;
  ahora?: Date;
}): Promise<{ bloqueado: boolean }> {
  const { usuarioId, motivo, ip, ahora = new Date() } = entrada;
  return obtenerDb().transaction(async (tx) => {
    let bloqueado = false;
    if (usuarioId && MOTIVOS_QUE_SUMAN.includes(motivo)) {
      const [actual] = await tx
        .select({
          intentosFallidos: usuario.intentosFallidos,
          bloqueadoHasta: usuario.bloqueadoHasta,
        })
        .from(usuario)
        .where(eq(usuario.id, usuarioId))
        .for("update");
      if (actual) {
        const nuevo = registrarFallo(actual, ahora);
        await tx
          .update(usuario)
          .set({ intentosFallidos: nuevo.intentosFallidos, bloqueadoHasta: nuevo.bloqueadoHasta })
          .where(eq(usuario.id, usuarioId));
        bloqueado = nuevo.seBloqueo;
        if (nuevo.seBloqueo) {
          await registrarAuditoria(tx, {
            usuarioId: null,
            accion: "bloquear",
            entidad: "usuario",
            entidadId: usuarioId,
            despues: { bloqueadoHasta: nuevo.bloqueadoHasta },
            ip,
          });
        }
      }
    }
    await registrarAuditoria(tx, {
      usuarioId: null,
      accion: "ingreso_fallido",
      entidad: "usuario",
      entidadId: usuarioId,
      despues: { motivo },
      ip,
    });
    return { bloqueado };
  });
}

export function usuarioBloqueado(u: UsuarioParaIngreso, ahora = new Date()): boolean {
  return estaBloqueado(u, ahora);
}

/**
 * Ingreso completo (con el código, si usa 2FA): reinicia los fallos y lo audita. `detalle` va a la
 * auditoría (por ejemplo, que entró con un código de respaldo y cuántos le quedan; nunca el código).
 */
export async function anotarIngresoExitoso(
  usuarioId: string,
  ip: string | null,
  detalle?: Record<string, unknown>,
): Promise<void> {
  await obtenerDb().transaction(async (tx) => {
    await tx
      .update(usuario)
      .set({ intentosFallidos: 0, bloqueadoHasta: null })
      .where(eq(usuario.id, usuarioId));
    await registrarAuditoria(tx, {
      usuarioId,
      accion: "ingresar",
      entidad: "sesion",
      ...(detalle ? { despues: detalle } : {}),
      ip,
    });
  });
}

export async function anotarSalida(usuarioId: string, ip: string | null): Promise<void> {
  await registrarAuditoria(obtenerDb(), { usuarioId, accion: "salir", entidad: "sesion", ip });
}

// ── Sesiones ────────────────────────────────────────────────────────────────

/**
 * Revisa la sesión (inactividad según su contexto y duración máxima). Si ya no vale, la borra
 * (cierra); si vale, anota la actividad. Con `contexto`, la sesión pasa a ese contexto desde esta
 * solicitud: el ERP manda `pos` en un navegador vinculado a una caja (docs/modulos/pos.md,
 * sección 3) y `erp` en los demás.
 */
export async function revisarSesion(
  sesionId: string,
  ahora = new Date(),
  contexto?: ContextoSesion,
): Promise<EstadoSesion> {
  const db = obtenerDb();
  const [fila] = await db
    .select({
      contexto: sesion.contexto,
      creadaEn: sesion.createdAt,
      ultimaActividadEn: sesion.ultimaActividadEn,
    })
    .from(sesion)
    .where(eq(sesion.id, sesionId));
  if (!fila) return "vencida";

  const estado = estadoSesion(fila, ahora);
  if (estado !== "vigente") {
    await db.delete(sesion).where(eq(sesion.id, sesionId));
  } else if (contexto !== undefined && contexto !== fila.contexto) {
    await db
      .update(sesion)
      .set({ contexto, ultimaActividadEn: ahora })
      .where(eq(sesion.id, sesionId));
  } else if (ahora.getTime() - fila.ultimaActividadEn.getTime() >= REFRESCO_ACTIVIDAD_MS) {
    await db.update(sesion).set({ ultimaActividadEn: ahora }).where(eq(sesion.id, sesionId));
  }
  return estado;
}

export async function marcarContextoSesion(
  sesionId: string,
  contexto: ContextoSesion,
): Promise<void> {
  await obtenerDb().update(sesion).set({ contexto }).where(eq(sesion.id, sesionId));
}

export async function cerrarSesionesDeUsuario(
  usuarioId: string,
  db: Ejecutor = obtenerDb(),
): Promise<void> {
  await db.delete(sesion).where(eq(sesion.userId, usuarioId));
}

// ── Usuarios ────────────────────────────────────────────────────────────────

export interface DatosNuevoUsuario {
  nombre: string;
  usuario: string;
  email?: string | null;
  rol: Rol;
  locales: readonly string[];
  vigenteHasta?: string | null;
  claveInicial: string;
  /** `false` solo para el primer admin, que elige su propia contraseña en la terminal. */
  debeCambiarClave?: boolean;
}

/** Interno del módulo (lo usa gestion-usuarios.ts). */
export async function contarAdminsActivos(db: Ejecutor): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(usuario)
    .where(and(eq(usuario.rol, "admin"), eq(usuario.activo, true)));
  return fila?.total ?? 0;
}

/** Interno del módulo (lo usa gestion-usuarios.ts). */
export async function insertarUsuario(
  tx: Ejecutor,
  datos: DatosNuevoUsuario,
  creadoPor: string | null,
  ip: string | null,
): Promise<string> {
  const nombreUsuario = esquemaUsuario.parse(datos.usuario.trim().toLowerCase());
  esquemaClave.parse(datos.claveInicial);
  const email = datos.email?.trim().toLowerCase() || correoInterno(nombreUsuario);

  const [creado] = await tx
    .insert(usuario)
    .values({
      name: datos.nombre.trim(),
      email,
      username: nombreUsuario,
      displayUsername: nombreUsuario,
      rol: datos.rol,
      vigenteHasta: datos.vigenteHasta ?? null,
      debeCambiarClave: datos.debeCambiarClave ?? true,
      createdBy: creadoPor,
    })
    .returning({ id: usuario.id });
  if (!creado) throw new Error("No se pudo crear el usuario.");

  // Cuenta "credential" de Better Auth: accountId es el id del usuario.
  await tx.insert(cuenta).values({
    accountId: creado.id,
    providerId: "credential",
    userId: creado.id,
    password: await hashPassword(datos.claveInicial),
  });
  if (datos.locales.length > 0) {
    await tx
      .insert(usuarioLocal)
      .values(
        datos.locales.map((localId) => ({ usuarioId: creado.id, localId, createdBy: creadoPor })),
      );
  }
  await registrarAuditoria(tx, {
    usuarioId: creadoPor,
    accion: "crear",
    entidad: "usuario",
    entidadId: creado.id,
    despues: {
      nombre: datos.nombre,
      usuario: nombreUsuario,
      email: esCorreoInterno(email) ? null : email,
      rol: datos.rol,
      locales: datos.locales,
      vigenteHasta: datos.vigenteHasta ?? null,
    },
    ip,
  });
  return creado.id;
}

/** Si ya existe algún admin (activo o no). El comando crear-admin lo revisa antes de preguntar. */
export async function existeAdmin(): Promise<boolean> {
  const [fila] = await obtenerDb()
    .select({ total: count() })
    .from(usuario)
    .where(eq(usuario.rol, "admin"));
  return (fila?.total ?? 0) > 0;
}

/** Solo funciona si no existe ningún admin. Lo usa el comando `pnpm db:crear-admin`. */
export async function crearPrimerAdmin(
  datos: Omit<DatosNuevoUsuario, "rol" | "locales" | "debeCambiarClave">,
): Promise<string> {
  return obtenerDb().transaction(async (tx) => {
    // Evita que dos ejecuciones simultáneas creen dos "primeros" admin.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('aspire.crear_primer_admin'))`);
    const [fila] = await tx
      .select({ total: count() })
      .from(usuario)
      .where(eq(usuario.rol, "admin"));
    if ((fila?.total ?? 0) > 0) {
      throw new ErrorDeNegocio(
        "YA_EXISTE_ADMIN",
        "Ya existe un admin. Entra con él y crea los demás usuarios en Usuarios.",
      );
    }
    return insertarUsuario(
      tx,
      { ...datos, rol: "admin", locales: [], debeCambiarClave: false },
      null,
      null,
    );
  });
}

/**
 * Solo desarrollo y pruebas (seed demo, e2e): crea el usuario si no existe o, si existe,
 * le pone esta contraseña, lo reactiva y limpia sus bloqueos. Nunca corre en producción.
 */
export async function prepararUsuarioDePrueba(
  datos: DatosNuevoUsuario & { localesPorCodigo?: readonly string[] },
): Promise<string> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("prepararUsuarioDePrueba no se usa en producción.");
  }
  return obtenerDb().transaction(async (tx) => {
    const locales = datos.localesPorCodigo?.length
      ? (
          await tx
            .select({ id: local.id })
            .from(local)
            .where(inArray(local.codigo, [...datos.localesPorCodigo]))
        ).map((l) => l.id)
      : datos.locales;
    if (datos.localesPorCodigo?.length && locales.length !== datos.localesPorCodigo.length) {
      throw new Error("Faltan locales demo: corre antes `pnpm db:seed:demo`.");
    }
    validarCambioUsuario({
      quien: { id: "sistema", rol: "admin", activo: true, locales: [] },
      antes: null,
      despues: { id: "", rol: datos.rol, activo: true, locales },
      adminsActivos: 1,
    });

    const [existente] = await tx
      .select({ id: usuario.id })
      .from(usuario)
      .where(eq(usuario.username, datos.usuario));
    if (!existente) return insertarUsuario(tx, { ...datos, locales }, null, null);

    await tx
      .update(usuario)
      .set({
        name: datos.nombre,
        rol: datos.rol,
        activo: true,
        vigenteHasta: datos.vigenteHasta ?? null,
        debeCambiarClave: datos.debeCambiarClave ?? true,
        intentosFallidos: 0,
        bloqueadoHasta: null,
        pinAprobacionHash: null,
        // Cada corrida empieza sin 2FA; las e2e lo preparan aparte (prepararDosFactoresDePrueba).
        twoFactorEnabled: false,
      })
      .where(eq(usuario.id, existente.id));
    // Cada corrida empieza sin bloqueos de PIN ni sus avisos, en todas las cajas.
    await tx
      .update(pinIntento)
      .set({
        intentosFallidos: 0,
        bloqueadoHasta: null,
        bloqueadoEn: null,
        bloqueoSolicitadoPor: null,
        localId: null,
        avisoVistoEn: null,
        avisoVistoPor: null,
      })
      .where(eq(pinIntento.aprobadorId, existente.id));
    await tx.delete(dosFactores).where(eq(dosFactores.userId, existente.id));
    await tx
      .update(cuenta)
      .set({ password: await hashPassword(esquemaClave.parse(datos.claveInicial)) })
      .where(and(eq(cuenta.userId, existente.id), eq(cuenta.providerId, "credential")));
    await tx.delete(usuarioLocal).where(eq(usuarioLocal.usuarioId, existente.id));
    if (locales.length > 0) {
      await tx
        .insert(usuarioLocal)
        .values(locales.map((localId) => ({ usuarioId: existente.id, localId })));
    }
    await cerrarSesionesDeUsuario(existente.id, tx);
    return existente.id;
  });
}

/** Después de que Better Auth cambió la contraseña: quita la obligación y lo audita. */
export async function marcarClaveCambiada(usuarioId: string, ip: string | null): Promise<void> {
  await obtenerDb().transaction(async (tx) => {
    await tx.update(usuario).set({ debeCambiarClave: false }).where(eq(usuario.id, usuarioId));
    await registrarAuditoria(tx, {
      usuarioId,
      accion: "modificar",
      entidad: "usuario",
      entidadId: usuarioId,
      despues: { cambioDeContrasena: true },
      ip,
    });
  });
}
