"use server";

import {
  cambiarEstadoProveedor,
  crearProveedor,
  editarProveedor,
  type DatosProveedor,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const RUTA = "/compras/proveedores";
// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function leerDatos(f: FormData): DatosProveedor {
  return {
    ruc: texto(f, "ruc") ?? "",
    razonSocial: texto(f, "razonSocial") ?? "",
    contacto: texto(f, "contacto"),
    telefono: texto(f, "telefono"),
    email: texto(f, "email"),
    direccion: texto(f, "direccion"),
  };
}

export async function accionCrearProveedor(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let nuevo = "";
  const resultado = await ejecutar(async () => {
    nuevo = (await crearProveedor(actor, leerDatos(f), ip)).id;
  });
  if (resultado.error) return resultado;
  revalidatePath(RUTA);
  redirect(`${RUTA}/${nuevo}?creado=1`);
}

export async function accionEditarProveedor(
  proveedorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => editarProveedor(actor, id.parse(proveedorId), leerDatos(f), ip),
    "Cambios guardados.",
  );
  revalidatePath(RUTA, "layout");
  return resultado;
}

export async function accionEstadoProveedor(
  proveedorId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cambiarEstadoProveedor(actor, id.parse(proveedorId), z.boolean().parse(activo), ip),
    activo ? "Proveedor reactivado." : "Proveedor desactivado.",
  );
  revalidatePath(RUTA, "layout");
  return resultado;
}
