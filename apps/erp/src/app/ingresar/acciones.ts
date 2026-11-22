"use server";

import {
  LIMITES_ACCESO,
  anotarIngresoExitoso,
  anotarIngresoFallido,
  buscarUsuarioParaIngreso,
  crearLimitador,
  estaVigente,
  identificarCredencial,
  rutaDestinoSegura,
  usuarioBloqueado,
  type MotivoIngresoFallido,
} from "@aspire/core";
import { APIError } from "better-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { obtenerAuth } from "@/servidor/auth";
import { obtenerIp } from "@/servidor/sesion";

export interface EstadoIngreso {
  error?: string;
}

const MENSAJE_CREDENCIALES = "Usuario o contraseña incorrectos.";
const MENSAJE_BLOQUEO = "Demasiados intentos. Vuelve a intentar en 15 minutos.";

const esquema = z.object({
  identificador: z.string().trim().min(1).max(254),
  clave: z.string().min(1).max(128),
});

const global = globalThis as typeof globalThis & {
  __limitadorIngreso?: ReturnType<typeof crearLimitador>;
};
const limitadorIp = (global.__limitadorIngreso ??= crearLimitador({
  maximo: LIMITES_ACCESO.fallosMaximosPorIp,
  ventanaMs: LIMITES_ACCESO.ventanaIpMs,
}));

export async function ingresar(
  _previo: EstadoIngreso,
  formulario: FormData,
): Promise<EstadoIngreso> {
  const entrada = esquema.safeParse({
    identificador: formulario.get("identificador"),
    clave: formulario.get("clave"),
  });
  if (!entrada.success) return { error: "Escribe tu usuario (o correo) y tu contraseña." };

  const ip = await obtenerIp();
  const ahora = new Date();
  const credencial = identificarCredencial(entrada.data.identificador);
  const encontrado = await buscarUsuarioParaIngreso(credencial);

  const fallar = async (motivo: MotivoIngresoFallido, mensaje = MENSAJE_CREDENCIALES) => {
    // Solo los fallos cuentan para el límite por IP.
    if (ip && motivo !== "limite_ip") limitadorIp.registrarFallo(ip, ahora);
    const { bloqueado } = await anotarIngresoFallido({
      usuarioId: encontrado?.id ?? null,
      motivo,
      ip,
      ahora,
    });
    return { error: bloqueado ? MENSAJE_BLOQUEO : mensaje };
  };

  // En producción Caddy envía la IP del cliente. Sin IP no se limita por IP; el bloqueo
  // por usuario sigue activo.
  if (ip && limitadorIp.bloqueado(ip, ahora)) return fallar("limite_ip", MENSAJE_BLOQUEO);
  if (!encontrado) return fallar("credenciales");
  if (usuarioBloqueado(encontrado, ahora)) return fallar("bloqueado", MENSAJE_BLOQUEO);
  // Inactivo o vencido: mismo mensaje que credenciales, para no revelar qué cuentas existen.
  if (!encontrado.activo) return fallar("inactivo");
  if (!estaVigente(encontrado.vigenteHasta, ahora)) return fallar("vencido");

  try {
    const auth = obtenerAuth();
    const h = await headers();
    if (credencial.tipo === "usuario") {
      await auth.api.signInUsername({
        body: { username: credencial.valor, password: entrada.data.clave },
        headers: h,
      });
    } else {
      await auth.api.signInEmail({
        body: { email: credencial.valor, password: entrada.data.clave },
        headers: h,
      });
    }
  } catch (error) {
    if (error instanceof APIError) return fallar("credenciales");
    throw error;
  }

  await anotarIngresoExitoso(encontrado.id, ip);
  // Si debe cambiar su contraseña, ese paso va primero y luego se respeta `desde`.
  const desde = rutaDestinoSegura(formulario.get("desde"));
  if (encontrado.debeCambiarClave) {
    redirect(
      desde === "/" ? "/cambiar-clave" : `/cambiar-clave?desde=${encodeURIComponent(desde)}`,
    );
  }
  redirect(desde);
}
