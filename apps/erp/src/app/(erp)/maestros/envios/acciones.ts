"use server";

import {
  agregarDestinosEnvio,
  cambiarTarifaEnvio,
  cambiarZonaEnvio,
  crearZonaEnvio,
  moverDestinoEnvio,
  quitarDestinoEnvio,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { requerirSesion } from "@/servidor/sesion";

// Tarifario de envío (docs/modulos/envios.md). Solo el admin (`envios.gestionar`); `core` lo
// verifica en cada acción. Los id llegan ligados con `.bind`, pero viajan por el cliente.
const id = z.uuid();
const codigo = z.string().trim().min(1).max(10);

/** Días enteros escritos en el formulario; vacío o texto = NaN (lo rechaza `core`). */
function dias(f: FormData, campo: string): number {
  const valor = texto(f, campo);
  return valor !== null && /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
}

/** Monto con punto o coma; vacío queda vacío (lo rechaza `core` si es obligatorio). */
function soles(f: FormData, campo: string): string | null {
  return texto(f, campo)?.replace(",", ".") ?? null;
}

function datosTarifa(f: FormData) {
  return {
    tarifa: soles(f, "tarifa") ?? "",
    envioGratisDesde: soles(f, "envioGratisDesde"),
    diasMin: dias(f, "diasMin"),
    diasMax: dias(f, "diasMax"),
  };
}

export async function accionCrearZonaEnvio(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  let creada = "";
  const resultado = await ejecutar(async () => {
    const tipo = z.enum(["lima_callao", "provincias"]).parse(texto(f, "tipo"));
    creada = (
      await crearZonaEnvio(actor, { nombre: texto(f, "nombre") ?? "", tipo, ...datosTarifa(f) })
    ).id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/maestros/envios");
  redirect(`/maestros/envios/${creada}?creada=1`);
}

export async function accionRenombrarZonaEnvio(
  zonaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const resultado = await ejecutar(
    () => cambiarZonaEnvio(actor, id.parse(zonaId), { nombre: texto(f, "nombre") ?? "" }),
    "Nombre guardado.",
  );
  revalidatePath(`/maestros/envios/${zonaId}`);
  return resultado;
}

export async function accionEstadoZonaEnvio(
  zonaId: string,
  activa: boolean,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const resultado = await ejecutar(
    () => cambiarZonaEnvio(actor, id.parse(zonaId), { activa: z.boolean().parse(activa) }),
    activa ? "Zona activada: la tienda ya la ofrece." : "Zona desactivada: ya no se despacha ahí.",
  );
  revalidatePath(`/maestros/envios/${zonaId}`);
  revalidatePath("/maestros/envios");
  return resultado;
}

export async function accionCambiarTarifaEnvio(
  zonaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const resultado = await ejecutar(
    () => cambiarTarifaEnvio(actor, id.parse(zonaId), datosTarifa(f)),
    "Tarifa nueva vigente desde ahora. La anterior queda en el historial.",
  );
  revalidatePath(`/maestros/envios/${zonaId}`);
  revalidatePath("/maestros/envios");
  return resultado;
}

export async function accionAgregarDestinosEnvio(
  zonaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const codigos = f.getAll("codigo").filter((c): c is string => typeof c === "string");
  if (codigos.length === 0) return { error: "Marca al menos un destino." };
  const resultado = await ejecutar(
    () => agregarDestinosEnvio(actor, id.parse(zonaId), z.array(codigo).parse(codigos)),
    codigos.length === 1 ? "Destino agregado." : `${String(codigos.length)} destinos agregados.`,
  );
  revalidatePath(`/maestros/envios/${zonaId}`);
  revalidatePath("/maestros/envios");
  return resultado;
}

export async function accionQuitarDestinoEnvio(
  zonaId: string,
  codigoDestino: string,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const resultado = await ejecutar(
    () => quitarDestinoEnvio(actor, codigo.parse(codigoDestino)),
    "Destino quitado: ya no se despacha ahí hasta que vuelva a una zona.",
  );
  revalidatePath(`/maestros/envios/${zonaId}`);
  revalidatePath("/maestros/envios");
  return resultado;
}

export async function accionMoverDestinoEnvio(
  zonaId: string,
  codigoDestino: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  if (!texto(f, "zonaDestino")) return { error: "Elige a qué zona moverlo." };
  const resultado = await ejecutar(
    () => moverDestinoEnvio(actor, codigo.parse(codigoDestino), id.parse(texto(f, "zonaDestino"))),
    "Destino movido.",
  );
  revalidatePath(`/maestros/envios/${zonaId}`);
  revalidatePath("/maestros/envios");
  return resultado;
}
