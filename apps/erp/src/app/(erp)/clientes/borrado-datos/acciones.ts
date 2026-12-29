"use server";

import {
  atenderSolicitudSinFicha,
  registrarSolicitudSinFicha,
  type EntradaSolicitudSinFicha,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";
import { marcasDeCancelacion } from "../marcas-cancelacion";

const RUTA = "/clientes/borrado-datos";

/** C16: registra la solicitud de quien no tiene ficha (solo admin; lo revisa `core`). */
export async function accionRegistrarSolicitudSinFicha(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const numero = texto(formulario, "numeroDocumento");
  let ficha: string | null = null;
  const resultado = await ejecutar(async () => {
    const r = await registrarSolicitudSinFicha(
      actor,
      {
        documento: numero
          ? ({ tipo: texto(formulario, "tipoDocumento") ?? "", numero } as NonNullable<
              EntradaSolicitudSinFicha["documento"]
            >)
          : null,
        correo: texto(formulario, "correo"),
        casoNumero: texto(formulario, "casoNumero"),
        canal: (texto(formulario, "canal") ?? "") as EntradaSolicitudSinFicha["canal"],
        recibidaEl: texto(formulario, "recibidaEl") ?? "",
        verificacion: texto(formulario, "verificacion") ?? "",
      },
      ip,
    );
    ficha = r.clienteId;
  }, "Solicitud registrada: el plazo ya corre.");
  if (resultado.error) return resultado;
  if (ficha) redirect(`/clientes/${ficha as string}?solicitud=1#cancelacion`);
  revalidatePath(RUTA);
  return resultado;
}

/** Atiende la solicitud: borra los datos y no se deshace (CA-19 y CA-39). */
export async function accionAtenderSolicitudSinFicha(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const solicitudId = z.uuid().parse(id);
  const resultado = await ejecutar(() =>
    atenderSolicitudSinFicha(
      actor,
      {
        solicitudId,
        confirmacion: texto(formulario, "confirmacion") ?? "",
        ...marcasDeCancelacion(formulario),
      },
      ip,
    ),
  );
  if (resultado.error) return resultado;
  redirect(`${RUTA}?atendida=1`);
}
