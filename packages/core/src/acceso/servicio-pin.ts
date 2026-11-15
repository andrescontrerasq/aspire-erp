// Verificación del PIN de aprobación con bloqueo (docs/modulos/pos.md, sección 7).
// Cada intento se guarda en SU PROPIA transacción, antes de usar la aprobación: si se guardara
// dentro de la venta, un PIN errado desharía la venta y con ella el fallo, y el bloqueo nunca
// llegaría.
import { obtenerDb } from "@aspire/db";
import { usuario } from "@aspire/db/schema";
import { verifyPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { intentarPin, type ResultadoPin } from "./pin";
import { obtenerActor, type ActorConDatos } from "./servicio";

const FORMATO_PIN = /^\d{6}$/;

async function intentar(
  aprobadorId: string,
  pin: string,
  ahora: Date,
  ip: string | null,
): Promise<ResultadoPin | "sin_pin"> {
  return obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .select({
        hash: usuario.pinAprobacionHash,
        intentosFallidos: usuario.pinIntentosFallidos,
        bloqueadoHasta: usuario.pinBloqueadoHasta,
      })
      .from(usuario)
      .where(eq(usuario.id, aprobadorId))
      .for("update");
    if (!fila?.hash) return "sin_pin";

    // Un PIN con otro formato cuenta como errado, sin gastar tiempo en el hash.
    const coincide =
      FORMATO_PIN.test(pin) && (await verifyPassword({ hash: fila.hash, password: pin }));
    const { resultado, estado, seBloqueo } = intentarPin({
      estado: { intentosFallidos: fila.intentosFallidos, bloqueadoHasta: fila.bloqueadoHasta },
      coincide,
      ahora,
    });
    if (resultado === "bloqueado" && !seBloqueo) return resultado;

    await tx
      .update(usuario)
      .set({
        pinIntentosFallidos: estado.intentosFallidos,
        pinBloqueadoHasta: estado.bloqueadoHasta,
      })
      .where(eq(usuario.id, aprobadorId));
    if (seBloqueo) {
      await registrarAuditoria(tx, {
        usuarioId: aprobadorId,
        accion: "bloquear",
        entidad: "usuario",
        entidadId: aprobadorId,
        despues: { bloqueoDePin: true, hasta: estado.bloqueadoHasta },
        ip,
      });
    }
    return resultado;
  });
}

/**
 * Verifica el PIN de quien aprueba y devuelve su actor (para revisar rol y local después).
 * Lanza `ErrorDeNegocio`: `PIN_NO_DEFINIDO`, `PIN_INCORRECTO` o `PIN_BLOQUEADO` (5 errados
 * seguidos bloquean 15 minutos, aunque luego se escriba el correcto).
 */
export async function verificarPinAprobador(datos: {
  aprobadorId: string;
  pin: string;
  ip: string | null;
  ahora?: Date;
}): Promise<ActorConDatos> {
  const resultado = await intentar(
    datos.aprobadorId,
    datos.pin,
    datos.ahora ?? new Date(),
    datos.ip,
  );
  if (resultado === "sin_pin") {
    throw new ErrorDeNegocio(
      "PIN_NO_DEFINIDO",
      "Esa persona no tiene PIN de aprobación. Lo define en «Mi cuenta».",
    );
  }
  if (resultado === "bloqueado") {
    throw new ErrorDeNegocio(
      "PIN_BLOQUEADO",
      "El PIN está bloqueado por 15 minutos tras 5 intentos errados.",
    );
  }
  if (resultado === "incorrecto") {
    throw new ErrorDeNegocio("PIN_INCORRECTO", "El PIN no es correcto.");
  }
  const actor = await obtenerActor(datos.aprobadorId);
  if (!actor) throw new ErrorDeNegocio("PIN_NO_DEFINIDO", "Ese usuario no existe.");
  return actor;
}
