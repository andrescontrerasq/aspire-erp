"use server";

import {
  ROLES_CON_LOCAL,
  borrarPin,
  cambiarEstadoUsuario,
  crearUsuario,
  editarUsuario,
  quitarDosFactores,
  restablecerClave,
  type Rol,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { crudo, ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida igual.
const esquemaId = z.uuid();

function leerDatos(formulario: FormData) {
  const rol = texto(formulario, "rol") as Rol;
  const conLocal = ROLES_CON_LOCAL.includes(rol);
  return {
    nombre: texto(formulario, "nombre") ?? "",
    email: texto(formulario, "email"),
    rol,
    // Admin, operaciones y contador ven todos los locales: se ignoran los marcados.
    locales: conLocal ? formulario.getAll("locales").filter((v) => typeof v === "string") : [],
    vigenteHasta: texto(formulario, "vigenteHasta"),
  };
}

export async function accionCrearUsuario(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let id = "";
  const resultado = await ejecutar(async () => {
    id = await crearUsuario(
      actor,
      {
        ...leerDatos(formulario),
        usuario: (texto(formulario, "usuario") ?? "").toLowerCase(),
        claveInicial: crudo(formulario, "claveInicial"),
      },
      ip,
    );
  });
  if (resultado.error) {
    return {
      ...resultado,
      valores: { ...leerDatos(formulario), usuario: texto(formulario, "usuario") },
    };
  }
  revalidatePath("/usuarios");
  redirect(`/usuarios/${id}?creado=1`);
}

export async function accionEditarUsuario(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const datos = leerDatos(formulario);
  const resultado = await ejecutar(
    () => editarUsuario(actor, esquemaId.parse(id), datos, ip),
    "Cambios guardados.",
  );
  revalidatePath("/usuarios");
  return resultado.error ? { ...resultado, valores: datos } : resultado;
}

export async function accionCambiarEstado(
  id: string,
  activo: boolean,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => cambiarEstadoUsuario(actor, esquemaId.parse(id), z.boolean().parse(activo), ip),
    activo ? "Usuario reactivado." : "Usuario desactivado. Sus sesiones se cerraron.",
  );
  revalidatePath("/usuarios");
  return resultado;
}

export async function accionRestablecerClave(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  return ejecutar(
    () => restablecerClave(actor, esquemaId.parse(id), crudo(formulario, "claveTemporal"), ip),
    "Contraseña temporal guardada. Deberá cambiarla al entrar.",
  );
}

export async function accionBorrarPin(
  id: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => borrarPin(actor, esquemaId.parse(id), ip),
    "PIN borrado. Deberá definirlo de nuevo.",
  );
  revalidatePath("/usuarios");
  return resultado;
}

/** Celular perdido (acceso.md, 13.2.7): otro admin quita el 2FA confirmando con su PIN. */
export async function accionQuitarDosFactores(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => quitarDosFactores(actor, esquemaId.parse(id), crudo(formulario, "pin"), ip),
    "Doble factor quitado. Sus sesiones se cerraron; al entrar lo configura de nuevo.",
  );
  revalidatePath(`/usuarios/${id}`);
  return resultado;
}
