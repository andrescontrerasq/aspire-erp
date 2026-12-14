"use server";

import {
  confirmarConfiguracionDosFactores,
  esErrorDeNegocio,
  iniciarConfiguracionDosFactores,
} from "@aspire/core";
import { headers } from "next/headers";
import { obtenerAuth } from "@/servidor/auth";
import { svgQrDosFactores } from "@/servidor/codigo-barras";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Configurar el doble factor (docs/modulos/acceso.md, 13.2.3). La clave y los códigos viajan solo en
// la respuesta a quien los configura; nunca se registran.

export interface EstadoInicio {
  error?: string;
  /** Se bloqueó por intentos y se cerró su sesión: debe volver a ingresar. */
  salir?: boolean;
  qrSvg?: string;
  clave?: string;
}

export interface EstadoConfirmacion {
  error?: string;
  salir?: boolean;
  codigosRespaldo?: string[];
}

function comoError(error: unknown): { error: string; salir?: boolean } {
  if (!esErrorDeNegocio(error)) throw error;
  return {
    error: error.message,
    ...(error.codigo === "USUARIO_BLOQUEADO" ? { salir: true } : {}),
  };
}

export async function empezarConfiguracion(
  _previo: EstadoInicio,
  formulario: FormData,
): Promise<EstadoInicio> {
  const { actor } = await requerirSesion({ permitirConfiguracion2fa: true });
  const clave = formulario.get("clave");
  if (typeof clave !== "string" || clave === "") return { error: "Escribe tu contraseña." };
  try {
    const datos = await iniciarConfiguracionDosFactores({
      auth: obtenerAuth(),
      headers: await headers(),
      actor,
      clave,
      ip: await obtenerIp(),
    });
    return { qrSvg: svgQrDosFactores(datos.uri), clave: datos.clave };
  } catch (error) {
    return comoError(error);
  }
}

export async function confirmarConfiguracion(
  _previo: EstadoConfirmacion,
  formulario: FormData,
): Promise<EstadoConfirmacion> {
  const { actor } = await requerirSesion({ permitirConfiguracion2fa: true });
  const codigo = formulario.get("codigo");
  if (typeof codigo !== "string" || codigo.trim() === "") return { error: "Escribe el código." };
  try {
    const { codigosRespaldo } = await confirmarConfiguracionDosFactores({
      auth: obtenerAuth(),
      headers: await headers(),
      actor,
      codigo: codigo.slice(0, 32),
      ip: await obtenerIp(),
    });
    return { codigosRespaldo };
  } catch (error) {
    return comoError(error);
  }
}
