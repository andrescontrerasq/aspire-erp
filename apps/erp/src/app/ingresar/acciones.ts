"use server";

import {
  anotarIngresoExitoso,
  anotarIngresoFallido,
  buscarUsuarioParaIngreso,
  identificarCredencial,
  revisarIngreso,
  rutaDestinoSegura,
  type MotivoIngresoFallido,
} from "@aspire/core";
import { APIError } from "better-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { obtenerAuth } from "@/servidor/auth";
import {
  MENSAJE_BLOQUEO,
  intentosSinCuenta,
  limitadorIngreso as limitadorIp,
} from "@/servidor/limite-ingreso";
import { obtenerIp } from "@/servidor/sesion";

export interface EstadoIngreso {
  error?: string;
}

const MENSAJE_CREDENCIALES = "Usuario o contraseña incorrectos.";

const esquema = z.object({
  identificador: z.string().trim().min(1).max(254),
  clave: z.string().min(1).max(128),
});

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
  // Inexistente, inactivo o vencido: mismo mensaje, mismo bloqueo y mismo tiempo que una contraseña
  // errada, para no revelar qué cuentas existen.
  const revision = await revisarIngreso({
    usuario: encontrado,
    identificador: credencial.valor,
    clave: entrada.data.clave,
    ahora,
    sinCuenta: intentosSinCuenta,
  });
  if (!revision.puede) {
    return fallar(revision.motivo, revision.bloqueado ? MENSAJE_BLOQUEO : MENSAJE_CREDENCIALES);
  }

  let pideCodigo = false;
  try {
    const auth = obtenerAuth();
    const h = await headers();
    const respuesta =
      credencial.tipo === "usuario"
        ? await auth.api.signInUsername({
            body: { username: credencial.valor, password: entrada.data.clave },
            headers: h,
          })
        : await auth.api.signInEmail({
            body: { email: credencial.valor, password: entrada.data.clave },
            headers: h,
          });
    // Con doble factor, el plugin no abre la sesión: deja un reto de 10 minutos (acceso.md, 13.2.4).
    pideCodigo = "twoFactorRedirect" in respuesta && respuesta.twoFactorRedirect === true;
  } catch (error) {
    if (error instanceof APIError) return fallar("credenciales");
    throw error;
  }

  const desde = rutaDestinoSegura(formulario.get("desde"));
  // Sin el código todavía no entra: la racha de fallos sigue hasta que acierte (13.2.6).
  if (pideCodigo) {
    redirect(
      desde === "/" ? "/ingresar/codigo" : `/ingresar/codigo?desde=${encodeURIComponent(desde)}`,
    );
  }

  await anotarIngresoExitoso(revision.usuario.id, ip);
  // Si debe cambiar su contraseña, ese paso va primero y luego se respeta `desde`; requerirSesion
  // manda después a configurar el doble factor si su rol lo exige.
  if (revision.usuario.debeCambiarClave) {
    redirect(
      desde === "/" ? "/cambiar-clave" : `/cambiar-clave?desde=${encodeURIComponent(desde)}`,
    );
  }
  redirect(desde);
}
