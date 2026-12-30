"use server";

import {
  abrirTurno,
  consultarCaja,
  desvincularEquipo,
  esErrorDeNegocio,
  registrarMovimientoCaja,
  vincularEquipo,
  type Actor,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { borrarTokenEquipo, guardarTokenEquipo, tokenEquipo } from "@/servidor/caja";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

/** Vincula este navegador a la caja elegida (solo el admin) y guarda el token en su cookie. */
export async function accionVincularEquipo(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let token: string | null = null;
  const resultado = await ejecutar(async () => {
    ({ token } = await vincularEquipo(
      actor,
      { cajaId: texto(f, "cajaId") ?? "", nombre: texto(f, "nombre") ?? "" },
      ip,
    ));
  });
  if (resultado.error || token === null) return resultado;
  await guardarTokenEquipo(token);
  redirect("/caja");
}

/** El equipo de este navegador, o `null` si su token ya no sirve (se desvinculó desde Locales). */
async function equipoDeEsteNavegador(actor: Actor): Promise<string | null> {
  try {
    return (await consultarCaja(actor, await tokenEquipo())).caja.equipoId;
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "EQUIPO_NO_VINCULADO") return null;
    throw error;
  }
}

/** Desvincula este navegador (solo el admin): el token deja de servir y se borra su cookie. */
export async function accionDesvincularEsteEquipo(): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(async () => {
    const equipoId = await equipoDeEsteNavegador(actor);
    if (equipoId) await desvincularEquipo(actor, equipoId, ip);
  });
  if (resultado.error) return resultado;
  await borrarTokenEquipo();
  redirect("/caja");
}

export async function accionAbrirTurno(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(async () =>
    abrirTurno(
      actor,
      await tokenEquipo(),
      {
        fondoContado: texto(f, "fondoContado")?.replace(",", ".") ?? "",
        observacion: texto(f, "observacion"),
      },
      ip,
    ),
  );
  if (resultado.error) return resultado;
  // La cabecera de la caja (layout) muestra el estado del turno: se vuelve a pintar.
  revalidatePath("/caja", "layout");
  redirect("/caja");
}

export async function accionMovimientoCaja(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const tipo = texto(f, "tipo");
  const resultado = await ejecutar(
    async () =>
      registrarMovimientoCaja(
        actor,
        await tokenEquipo(),
        {
          // Lo valida core con Zod: un valor distinto de ingreso o egreso se rechaza.
          // «boveda» es un egreso que va a la bóveda de la tienda (contabilidad.md §12.6, CB-18).
          tipo: (tipo === "boveda" ? "egreso" : (tipo ?? "")) as "ingreso" | "egreso",
          aBoveda: tipo === "boveda",
          monto: texto(f, "monto")?.replace(",", ".") ?? "",
          motivo: texto(f, "motivo") ?? "",
        },
        ip,
      ),
    tipo === "ingreso" ? "Ingreso registrado." : "Salida registrada.",
  );
  revalidatePath("/caja/movimientos");
  return resultado;
}
