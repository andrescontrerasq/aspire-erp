"use server";

import { anotarSalida } from "@aspire/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { obtenerAuth } from "@/servidor/auth";
import { obtenerIp, obtenerSesionActual } from "@/servidor/sesion";

export async function cerrarSesion(): Promise<void> {
  const sesion = await obtenerSesionActual();
  await obtenerAuth().api.signOut({ headers: await headers() });
  if (sesion) await anotarSalida(sesion.actor.id, await obtenerIp());
  redirect("/ingresar");
}
