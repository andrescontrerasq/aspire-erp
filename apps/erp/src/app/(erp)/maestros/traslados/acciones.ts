"use server";

// Vehículos y conductores frecuentes (docs/modulos/facturacion.md, 13.11 y 13.12). `core` verifica
// el permiso y no escribe los datos del conductor en la auditoría; aquí tampoco se registran.
import { desactivarConductor, guardarConductor, guardarVehiculo } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los ids llegan ligados con `.bind`, pero viajan por el cliente: se validan.
const esquemaId = z.uuid();
const esquemaIdONuevo = esquemaId.nullable();
const RUTA = "/maestros/traslados";

export async function accionGuardarVehiculo(
  id: string | null,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      guardarVehiculo(
        actor,
        {
          id: esquemaIdONuevo.parse(id),
          placa: texto(f, "placa") ?? "",
          vehiculoM1L: f.get("vehiculoM1L") === "1",
          activo: id === null || f.get("activo") === "1",
        },
        ip,
      ),
    id === null ? "Vehículo agregado." : "Vehículo guardado.",
  );
  revalidatePath(RUTA);
  return resultado;
}

export async function accionGuardarConductor(
  id: string | null,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      guardarConductor(
        actor,
        {
          id: esquemaIdONuevo.parse(id),
          tipoDocumento: z
            .enum(["1", "4", "7"], { error: "Elige el tipo de documento." })
            .parse(f.get("tipoDocumento")),
          numeroDocumento: texto(f, "numeroDocumento") ?? "",
          nombres: texto(f, "nombres") ?? "",
          apellidos: texto(f, "apellidos") ?? "",
          licencia: texto(f, "licencia") ?? "",
        },
        ip,
      ),
    id === null ? "Conductor agregado." : "Conductor guardado.",
  );
  revalidatePath(RUTA);
  return resultado;
}

export async function accionDesactivarConductor(id: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => desactivarConductor(actor, esquemaId.parse(id), ip),
    "Conductor desactivado: se borraron su documento y su licencia de la lista.",
  );
  revalidatePath(RUTA);
  return resultado;
}
