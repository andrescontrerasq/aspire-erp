// Doble factor con app autenticadora (docs/modulos/acceso.md, sección 13). Lo criptográfico (secreto,
// TOTP, códigos de respaldo cifrados, reto de ingreso) lo hace el plugin twoFactor de Better Auth,
// llamado con `auth.api` (ADR 0001: sin rutas HTTP). Aquí van nuestras reglas alrededor: el código
// fallido suma al mismo bloqueo que la contraseña (13.2.6), la auditoría (13.2.11) y quitar el 2FA
// de alguien (13.2.7). El secreto, la URI `otpauth://` y los códigos nunca se registran (13.2.9).
import { obtenerDb } from "@aspire/db";
import { dosFactores, usuario } from "@aspire/db/schema";
import { APIError } from "better-auth/api";
import { generateRandomString, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import type { Auth } from "./auth";
import {
  DOS_FACTORES,
  aBase32,
  datosParaApp,
  normalizarCodigo,
  validarQuitarDosFactores,
  type TipoCodigo,
} from "./dos-factores";
import type { Actor } from "./permisos";
import { estaBloqueado } from "./politicas";
import {
  anotarIngresoExitoso,
  anotarIngresoFallido,
  cerrarSesionesDeUsuario,
  type ActorConDatos,
} from "./servicio";
import { verificarPinAprobador } from "./servicio-pin";
import { estaVigente } from "./vigencia";

/** Errores del plugin que indican que el reto de ingreso ya no vale (venció o se agotó). */
const RETO_INVALIDO = new Set(["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"]);

function codigoDeError(error: APIError): string | undefined {
  const cuerpo = error.body as { code?: unknown } | undefined;
  return typeof cuerpo?.code === "string" ? cuerpo.code : undefined;
}

async function leerEstadoIngreso(usuarioId: string) {
  const [fila] = await obtenerDb()
    .select({
      activo: usuario.activo,
      vigenteHasta: usuario.vigenteHasta,
      intentosFallidos: usuario.intentosFallidos,
      bloqueadoHasta: usuario.bloqueadoHasta,
      debeCambiarClave: usuario.debeCambiarClave,
      dosFactoresActivo: usuario.twoFactorEnabled,
    })
    .from(usuario)
    .where(eq(usuario.id, usuarioId));
  return fila ?? null;
}

async function codigosRestantes(auth: Auth, usuarioId: string): Promise<number> {
  const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId: usuarioId } });
  return backupCodes.length;
}

// ── Ingreso: el código después de la contraseña ─────────────────────────────

export type ResultadoCodigoIngreso =
  | { estado: "ok"; usuarioId: string; debeCambiarClave: boolean; codigosRestantes: number | null }
  /** No hay un ingreso a medias (o venció a los 10 minutos): hay que volver a la contraseña. */
  | { estado: "reto_vencido" }
  | { estado: "incorrecto" }
  | { estado: "bloqueado" };

/** Usuario cuyo ingreso espera el código, según la cookie firmada del plugin; `null` si no hay. */
export async function usuarioDelReto(auth: Auth, headers: Headers): Promise<string | null> {
  const { usuarioId } = await auth.api.usuarioDelRetoDosFactores({ headers });
  return usuarioId;
}

/**
 * Segundo paso del ingreso (reglas 13.2.4 a 13.2.6). Si el código es correcto, el plugin crea la
 * sesión (su cookie la pone `nextCookies` en la app). Un código errado (o con otra forma) suma un
 * fallo al usuario: con la contraseña, 5 seguidos lo bloquean 15 minutos.
 */
export async function verificarCodigoDeIngreso(entrada: {
  auth: Auth;
  headers: Headers;
  codigo: string;
  tipo: TipoCodigo;
  ip: string | null;
  ahora?: Date;
}): Promise<ResultadoCodigoIngreso> {
  const { auth, headers, tipo, ip, ahora = new Date() } = entrada;
  const usuarioId = await usuarioDelReto(auth, headers);
  if (!usuarioId) return { estado: "reto_vencido" };
  const estado = await leerEstadoIngreso(usuarioId);
  if (!estado) return { estado: "reto_vencido" };

  const fallar = async (motivo: "codigo" | "bloqueado" | "inactivo" | "vencido") => {
    const { bloqueado } = await anotarIngresoFallido({ usuarioId, motivo, ip, ahora });
    if (motivo === "bloqueado" || bloqueado) return { estado: "bloqueado" } as const;
    return { estado: "incorrecto" } as const;
  };

  if (estaBloqueado(estado, ahora)) return fallar("bloqueado");
  // Lo desactivaron o venció su acceso entre la contraseña y el código.
  if (!estado.activo) return fallar("inactivo");
  if (!estaVigente(estado.vigenteHasta, ahora)) return fallar("vencido");

  const codigo = normalizarCodigo(entrada.codigo, tipo);
  if (!codigo) return fallar("codigo");
  try {
    if (tipo === "app") await auth.api.verifyTOTP({ body: { code: codigo }, headers });
    else await auth.api.verifyBackupCode({ body: { code: codigo }, headers });
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
    const resultado = await fallar("codigo");
    if (resultado.estado === "incorrecto" && RETO_INVALIDO.has(codigoDeError(error) ?? "")) {
      return { estado: "reto_vencido" };
    }
    return resultado;
  }

  const restantes = tipo === "respaldo" ? await codigosRestantes(auth, usuarioId) : null;
  await anotarIngresoExitoso(
    usuarioId,
    ip,
    restantes === null ? undefined : { conCodigoDeRespaldo: true, codigosRestantes: restantes },
  );
  return {
    estado: "ok",
    usuarioId,
    debeCambiarClave: estado.debeCambiarClave,
    codigosRestantes: restantes,
  };
}

// ── Configurar (regla 13.2.3) ───────────────────────────────────────────────

/** Antes de intentar con la sesión abierta: si está bloqueado, no se intenta nada. */
async function exigirNoBloqueado(usuarioId: string, ahora: Date): Promise<void> {
  const estado = await leerEstadoIngreso(usuarioId);
  if (estado && estaBloqueado(estado, ahora)) {
    throw new ErrorDeNegocio(
      "USUARIO_BLOQUEADO",
      "Demasiados intentos. Vuelve a intentar en 15 minutos.",
    );
  }
}

/**
 * Un fallo con la sesión abierta (contraseña o código al configurar o regenerar) cuenta igual que
 * al entrar. Si con él se bloquea, se cierran sus sesiones: vuelve a entrar en 15 minutos.
 */
async function fallarConSesion(
  usuarioId: string,
  motivo: "credenciales" | "codigo",
  ip: string | null,
  ahora: Date,
): Promise<never> {
  const { bloqueado } = await anotarIngresoFallido({ usuarioId, motivo, ip, ahora });
  if (bloqueado) {
    await cerrarSesionesDeUsuario(usuarioId);
    throw new ErrorDeNegocio(
      "USUARIO_BLOQUEADO",
      "Demasiados intentos. Vuelve a intentar en 15 minutos.",
    );
  }
  if (motivo === "credenciales") {
    throw new ErrorDeNegocio("CLAVE_INCORRECTA", "Tu contraseña no es correcta.");
  }
  throw new ErrorDeNegocio("CODIGO_INCORRECTO", "El código no es correcto.");
}

/**
 * Paso 1: confirma la contraseña (el plugin la exige) y genera un secreto nuevo, todavía sin
 * activar. Devuelve la URI para el QR y la clave para escribir a mano. Si la persona recarga, se
 * genera otro y el anterior deja de servir (nunca llegó a activarse).
 */
export async function iniciarConfiguracionDosFactores(entrada: {
  auth: Auth;
  headers: Headers;
  actor: ActorConDatos;
  clave: string;
  ip: string | null;
  ahora?: Date;
}): Promise<{ uri: string; clave: string }> {
  const { auth, headers, actor, ip, ahora = new Date() } = entrada;
  if (actor.dosFactoresActivo) {
    throw new ErrorDeNegocio("DOS_FACTORES_ACTIVO", "Ya tienes configurada tu app autenticadora.");
  }
  await exigirNoBloqueado(actor.id, ahora);
  let uriDelPlugin: string;
  try {
    const respuesta = await auth.api.enableTwoFactor({
      body: { password: entrada.clave.slice(0, 128), issuer: DOS_FACTORES.emisor },
      headers,
    });
    if (!("totpURI" in respuesta) || !respuesta.totpURI) {
      throw new Error("El plugin no devolvió la URI de la app autenticadora.");
    }
    uriDelPlugin = respuesta.totpURI;
  } catch (error) {
    if (error instanceof APIError) return fallarConSesion(actor.id, "credenciales", ip, ahora);
    throw error;
  }
  return datosParaApp(uriDelPlugin, actor.username);
}

/**
 * Paso 2 (2F-02, 2F-03): con un código válido de la app se activa el 2FA; el plugin cambia la sesión
 * por una nueva (cookie vía `nextCookies`). Devuelve los 10 códigos de respaldo, que se muestran
 * una sola vez. Un código inválido no activa nada y cuenta para el bloqueo.
 */
export async function confirmarConfiguracionDosFactores(entrada: {
  auth: Auth;
  headers: Headers;
  actor: ActorConDatos;
  codigo: string;
  ip: string | null;
  ahora?: Date;
}): Promise<{ codigosRespaldo: string[] }> {
  const { auth, headers, actor, ip, ahora = new Date() } = entrada;
  if (actor.dosFactoresActivo) {
    throw new ErrorDeNegocio("DOS_FACTORES_ACTIVO", "Ya tienes configurada tu app autenticadora.");
  }
  await exigirNoBloqueado(actor.id, ahora);
  const codigo = normalizarCodigo(entrada.codigo, "app");
  if (!codigo) return fallarConSesion(actor.id, "codigo", ip, ahora);
  try {
    await auth.api.verifyTOTP({ body: { code: codigo }, headers });
  } catch (error) {
    if (error instanceof APIError) {
      if (codigoDeError(error) === "TOTP_NOT_ENABLED") {
        throw new ErrorDeNegocio(
          "DOS_FACTORES_SIN_EMPEZAR",
          "Primero escribe tu contraseña para ver el código QR.",
        );
      }
      return fallarConSesion(actor.id, "codigo", ip, ahora);
    }
    throw error;
  }

  const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId: actor.id } });
  await obtenerDb().transaction(async (tx) => {
    // Un acierto corta la racha de fallos, como un ingreso correcto.
    await tx
      .update(usuario)
      .set({ intentosFallidos: 0, bloqueadoHasta: null })
      .where(eq(usuario.id, actor.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "usuario",
      entidadId: actor.id,
      despues: { dosFactores: "configurado" },
      ip,
    });
  });
  return { codigosRespaldo: backupCodes };
}

// ── Mi cuenta ───────────────────────────────────────────────────────────────

/** Cuántos códigos de respaldo le quedan (para «Mi cuenta»); `null` si no usa 2FA. */
export async function codigosRespaldoRestantes(
  auth: Auth,
  usuarioId: string,
): Promise<number | null> {
  const [fila] = await obtenerDb()
    .select({ activo: usuario.twoFactorEnabled })
    .from(usuario)
    .where(eq(usuario.id, usuarioId));
  if (!fila?.activo) return null;
  return codigosRestantes(auth, usuarioId);
}

/**
 * Regla 13.2.5: 10 códigos nuevos (los anteriores dejan de servir). Pide un código de la app y,
 * porque el plugin lo exige para generarlos, la contraseña. Los fallos cuentan para el bloqueo.
 */
export async function regenerarCodigosRespaldo(entrada: {
  auth: Auth;
  headers: Headers;
  actor: ActorConDatos;
  codigo: string;
  clave: string;
  ip: string | null;
  ahora?: Date;
}): Promise<{ codigosRespaldo: string[] }> {
  const { auth, headers, actor, ip, ahora = new Date() } = entrada;
  if (!actor.dosFactoresActivo) {
    throw new ErrorDeNegocio("DOS_FACTORES_INACTIVO", "No tienes app autenticadora configurada.");
  }
  await exigirNoBloqueado(actor.id, ahora);
  const codigo = normalizarCodigo(entrada.codigo, "app");
  if (!codigo) return fallarConSesion(actor.id, "codigo", ip, ahora);
  try {
    await auth.api.verifyTOTP({ body: { code: codigo }, headers });
  } catch (error) {
    if (error instanceof APIError) return fallarConSesion(actor.id, "codigo", ip, ahora);
    throw error;
  }
  let codigos: string[];
  try {
    const respuesta = await auth.api.generateBackupCodes({
      body: { password: entrada.clave.slice(0, 128) },
      headers,
    });
    codigos = respuesta.backupCodes;
  } catch (error) {
    if (error instanceof APIError) return fallarConSesion(actor.id, "credenciales", ip, ahora);
    throw error;
  }
  await registrarAuditoria(obtenerDb(), {
    usuarioId: actor.id,
    accion: "modificar",
    entidad: "usuario",
    entidadId: actor.id,
    despues: { dosFactores: "codigos_regenerados" },
    ip,
  });
  return { codigosRespaldo: codigos };
}

// ── Quitar el 2FA (regla 13.2.7) ────────────────────────────────────────────

async function quitar(usuarioId: string, quien: string | null, origen: string, ip: string | null) {
  await obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .select({ activo: usuario.twoFactorEnabled })
      .from(usuario)
      .where(eq(usuario.id, usuarioId))
      .for("update");
    if (!fila) throw new ErrorDeNegocio("USUARIO_NO_EXISTE", "Ese usuario no existe.");
    const borradas = await tx
      .delete(dosFactores)
      .where(eq(dosFactores.userId, usuarioId))
      .returning({ id: dosFactores.id });
    if (!fila.activo && borradas.length === 0) {
      throw new ErrorDeNegocio("DOS_FACTORES_INACTIVO", "Ese usuario no tiene doble factor.");
    }
    await tx.update(usuario).set({ twoFactorEnabled: false }).where(eq(usuario.id, usuarioId));
    await cerrarSesionesDeUsuario(usuarioId, tx);
    await registrarAuditoria(tx, {
      usuarioId: quien,
      accion: "modificar",
      entidad: "usuario",
      entidadId: usuarioId,
      antes: { dosFactores: fila.activo ? "activo" : "a_medias" },
      despues: { dosFactores: "quitado", origen },
      ip,
    });
  });
}

/**
 * Celular perdido (2F-09, 2F-10): otro admin lo quita desde la ficha, confirmando con su PIN. Se
 * cierran las sesiones de esa persona y, si su rol lo exige, configura de nuevo al entrar.
 */
export async function quitarDosFactores(
  actor: Actor,
  usuarioId: string,
  pin: string,
  ip: string | null,
): Promise<void> {
  validarQuitarDosFactores(actor, usuarioId);
  // Fuera de una caja: su propio ámbito (caja nula), aparte de sus aprobaciones en las cajas
  // (pos.md, sección 7, «Bloqueo del PIN por caja»).
  await verificarPinAprobador({
    aprobadorId: actor.id,
    solicitanteId: actor.id,
    ambito: { cajaId: null, localId: null },
    pin,
    ip,
  });
  await quitar(usuarioId, actor.id, "ficha", ip);
}

/** Para `pnpm db:quitar-2fa <usuario>`: cuando el único admin perdió su celular y sus códigos. */
export async function quitarDosFactoresPorComando(nombreUsuario: string): Promise<void> {
  const [fila] = await obtenerDb()
    .select({ id: usuario.id })
    .from(usuario)
    .where(eq(usuario.username, nombreUsuario.trim().toLowerCase()));
  if (!fila) throw new ErrorDeNegocio("USUARIO_NO_EXISTE", "Ese usuario no existe.");
  await quitar(fila.id, null, "comando", null);
}

// ── Solo desarrollo y pruebas ───────────────────────────────────────────────

/**
 * Solo desarrollo y pruebas (e2e): deja el 2FA activo con una clave nueva al azar, como si la
 * persona lo hubiera configurado, y devuelve la clave en Base32 (lo que se lee del QR) y sus
 * códigos de respaldo. Cifra con la configuración del mismo `auth`. Nunca corre en producción.
 */
export async function prepararDosFactoresDePrueba(
  auth: Auth,
  usuarioId: string,
): Promise<{ claveBase32: string; codigosRespaldo: string[] }> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("prepararDosFactoresDePrueba no se usa en producción.");
  }
  const contexto = await auth.$context;
  const secreto = generateRandomString(32);
  const codigos = Array.from({ length: DOS_FACTORES.codigosRespaldo }, () => {
    const c = generateRandomString(10, "a-z", "0-9", "A-Z");
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
  const datos = {
    secret: await symmetricEncrypt({ key: contexto.secretConfig, data: secreto }),
    backupCodes: await symmetricEncrypt({
      key: contexto.secretConfig,
      data: JSON.stringify(codigos),
    }),
    verified: true,
    failedVerificationCount: 0,
    lockedUntil: null,
  };
  await obtenerDb().transaction(async (tx) => {
    await tx
      .insert(dosFactores)
      .values({ userId: usuarioId, ...datos })
      .onConflictDoUpdate({ target: dosFactores.userId, set: datos });
    await tx.update(usuario).set({ twoFactorEnabled: true }).where(eq(usuario.id, usuarioId));
  });
  return { claveBase32: aBase32(new TextEncoder().encode(secreto)), codigosRespaldo: codigos };
}
