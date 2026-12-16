"use server";

// Puntos desde la ficha del cliente (puntos.md, entrega 7.1d-b): inscribir, retirar y el ajuste
// del admin. Toda la autorización y la validación la hace `core`.
import { ajustarPuntos, inscribirEnPuntos, retirarDePuntos, type Actor } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida igual.
const esquemaId = z.uuid();

/**
 * El programa es de toda la empresa: la encargada y la vendedora («L») actúan desde una de sus
 * tiendas, cualquiera. `core` verifica que la tienda sea suya.
 */
function contexto(actor: Actor, ip: string | null) {
  const localId = actor.locales[0];
  return localId === undefined ? { ip } : { localId, ip };
}

export async function accionInscribirPuntosFicha(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let terminosEnviados = false;
  const resultado = await ejecutar(async () => {
    const r = await inscribirEnPuntos(
      actor,
      {
        clienteId: esquemaId.parse(id),
        aceptaTerminos: texto(formulario, "aceptaTerminos") === "si",
        canal: "tienda",
      },
      contexto(actor, ip),
    );
    terminosEnviados = r.terminosEnviados;
  });
  revalidatePath(`/clientes/${id}`);
  if (resultado.error) return resultado;
  return {
    ok: terminosEnviados
      ? "Cliente inscrito. Le enviamos los términos a su correo."
      : "Cliente inscrito. No tiene correo: los términos no se enviaron.",
  };
}

export async function accionRetirarPuntosFicha(
  id: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let perdidos = 0;
  const resultado = await ejecutar(async () => {
    perdidos = (await retirarDePuntos(actor, esquemaId.parse(id), contexto(actor, ip)))
      .puntosPerdidos;
  });
  revalidatePath(`/clientes/${id}`);
  if (resultado.error) return resultado;
  return {
    ok:
      perdidos > 0
        ? `Cliente retirado del programa. Perdió ${perdidos.toLocaleString("es-PE")} puntos.`
        : "Cliente retirado del programa.",
  };
}

/** Ajuste a mano (regla 27): solo `admin`, con motivo. Los puntos llevan signo. */
export async function accionAjustarPuntos(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const valor = texto(formulario, "puntos");
  const puntos = valor !== null && /^[+-]?\d+$/.test(valor) ? Number(valor) : Number.NaN;
  const motivo = texto(formulario, "motivo") ?? "";
  const resultado = await ejecutar(
    () => ajustarPuntos(actor, esquemaId.parse(id), { puntos, motivo }, ip),
    "Ajuste registrado.",
  );
  revalidatePath(`/clientes/${id}`);
  return resultado;
}
