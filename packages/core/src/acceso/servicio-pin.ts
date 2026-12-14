// Verificación del PIN de aprobación con bloqueo por caja (docs/modulos/pos.md, sección 7,
// «Bloqueo del PIN por caja»; ADR 0003; aprobado el 2026-12-13).
// - El contador es por aprobador y por caja (`pin_intento`); fuera de una caja («Quitar 2FA»), la
//   fila con caja nula. 5 errados bloquean el PIN de esa persona solo ahí.
// - Cada intento se guarda en SU PROPIA transacción, antes de usar la aprobación: si se guardara
//   dentro de la venta, un PIN errado desharía la venta y con ella el fallo, y el bloqueo nunca
//   llegaría.
// - El intento que bloquea deja el aviso del encabezado (en la misma fila) y una fila de auditoría.
// **Revisión manual** (permisos y aprobaciones).
import { obtenerDb } from "@aspire/db";
import { pinIntento, usuario } from "@aspire/db/schema";
import { verifyPassword } from "better-auth/crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { intentarPinEnCaja, type ResultadoPin } from "./pin";
import { obtenerActor, type ActorConDatos } from "./servicio";

const FORMATO_PIN = /^\d{6}$/;

/** Dónde se escribe el PIN: la caja del equipo (con su tienda) o fuera de caja (nula). */
export type AmbitoPin = { cajaId: string; localId: string } | { cajaId: null; localId: null };

/** La fila del aprobador en ese ámbito (`IS NULL` para fuera de caja). */
function filaDe(aprobadorId: string, cajaId: string | null) {
  return and(
    eq(pinIntento.aprobadorId, aprobadorId),
    cajaId === null ? isNull(pinIntento.cajaId) : eq(pinIntento.cajaId, cajaId),
  );
}

async function intentar(datos: {
  aprobadorId: string;
  solicitanteId: string;
  ambito: AmbitoPin;
  pin: string;
  ahora: Date;
  ip: string | null;
}): Promise<ResultadoPin | "sin_pin"> {
  const { aprobadorId, ambito, ahora } = datos;
  return obtenerDb().transaction(async (tx) => {
    const [aprobador] = await tx
      .select({ hash: usuario.pinAprobacionHash })
      .from(usuario)
      .where(eq(usuario.id, aprobadorId));
    if (!aprobador?.hash) return "sin_pin";

    // La fila se crea la primera vez; luego se bloquea para que dos intentos a la vez en la misma
    // caja cuenten los dos.
    await tx
      .insert(pinIntento)
      .values({ aprobadorId, cajaId: ambito.cajaId })
      .onConflictDoNothing();
    const [fila] = await tx
      .select({
        id: pinIntento.id,
        intentosFallidos: pinIntento.intentosFallidos,
        bloqueadoHasta: pinIntento.bloqueadoHasta,
      })
      .from(pinIntento)
      .where(filaDe(aprobadorId, ambito.cajaId))
      .for("update");
    if (!fila) throw new Error("No se encontró el contador del PIN.");

    // Un PIN con otro formato cuenta como errado, sin gastar tiempo en el hash.
    const coincide =
      FORMATO_PIN.test(datos.pin) &&
      (await verifyPassword({ hash: aprobador.hash, password: datos.pin }));
    const { resultado, estado, guardar, bloqueo } = intentarPinEnCaja({
      estado: { intentosFallidos: fila.intentosFallidos, bloqueadoHasta: fila.bloqueadoHasta },
      coincide,
      ahora,
      solicitanteId: datos.solicitanteId,
      localId: ambito.localId,
    });
    if (!guardar) return resultado;

    await tx
      .update(pinIntento)
      .set({
        intentosFallidos: estado.intentosFallidos,
        bloqueadoHasta: estado.bloqueadoHasta,
        updatedAt: ahora,
        // Un bloqueo nuevo reemplaza el aviso anterior de esta fila y vuelve a mostrarse.
        ...(bloqueo && {
          bloqueadoEn: bloqueo.bloqueadoEn,
          bloqueoSolicitadoPor: bloqueo.solicitadoPor,
          localId: bloqueo.localId,
          avisoVistoEn: null,
          avisoVistoPor: null,
        }),
      })
      .where(eq(pinIntento.id, fila.id));
    if (bloqueo) {
      await registrarAuditoria(tx, {
        usuarioId: datos.solicitanteId,
        accion: "bloquear",
        entidad: "usuario",
        entidadId: aprobadorId,
        despues: {
          // Sin «pin» en las claves: la auditoría quita las que lo llevan (limpiarDatosSensibles).
          bloqueo: "codigo_de_aprobacion",
          hasta: estado.bloqueadoHasta,
          cajaId: ambito.cajaId,
          localId: ambito.localId,
          solicitadoPor: datos.solicitanteId,
        },
        ip: datos.ip,
      });
    }
    return resultado;
  });
}

/**
 * Verifica el PIN de quien aprueba en ese ámbito (la caja del equipo, o fuera de caja) y devuelve
 * su actor (para revisar rol y local después). `solicitanteId` es quien pide el PIN (la sesión de
 * la caja): queda en el aviso si se bloquea. Lanza `ErrorDeNegocio`: `PIN_NO_DEFINIDO`,
 * `PIN_INCORRECTO` o `PIN_BLOQUEADO` (5 errados seguidos en esa caja la bloquean 15 minutos, aunque
 * luego se escriba el correcto; en otra caja sigue aprobando).
 */
export async function verificarPinAprobador(datos: {
  aprobadorId: string;
  solicitanteId: string;
  ambito: AmbitoPin;
  pin: string;
  ip: string | null;
  ahora?: Date;
}): Promise<ActorConDatos> {
  const resultado = await intentar({ ...datos, ahora: datos.ahora ?? new Date() });
  if (resultado === "sin_pin") {
    throw new ErrorDeNegocio(
      "PIN_NO_DEFINIDO",
      "Esa persona no tiene PIN de aprobación. Lo define en «Mi cuenta».",
    );
  }
  if (resultado === "bloqueado") {
    throw new ErrorDeNegocio(
      "PIN_BLOQUEADO",
      datos.ambito.cajaId === null
        ? "El PIN está bloqueado por 15 minutos tras 5 intentos errados."
        : "El PIN está bloqueado en esta caja por 15 minutos tras 5 intentos errados.",
    );
  }
  if (resultado === "incorrecto") {
    throw new ErrorDeNegocio("PIN_INCORRECTO", "El PIN no es correcto.");
  }
  const actor = await obtenerActor(datos.aprobadorId);
  if (!actor) throw new ErrorDeNegocio("PIN_NO_DEFINIDO", "Ese usuario no existe.");
  return actor;
}

/**
 * Definir o borrar el PIN reinicia sus contadores en todas las cajas (no toca los avisos). Va en
 * la transacción de quien cambia el PIN.
 */
export async function reiniciarIntentosPin(
  tx: Ejecutor,
  aprobadorId: string,
  ahora: Date = new Date(),
): Promise<void> {
  await tx
    .update(pinIntento)
    .set({ intentosFallidos: 0, bloqueadoHasta: null, updatedAt: ahora })
    .where(
      and(
        eq(pinIntento.aprobadorId, aprobadorId),
        sql`(${pinIntento.intentosFallidos} > 0 OR ${pinIntento.bloqueadoHasta} IS NOT NULL)`,
      ),
    );
}
