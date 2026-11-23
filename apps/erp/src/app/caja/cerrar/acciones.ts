"use server";

// Cerrar el turno con arqueo ciego (docs/modulos/pos.md, sección 10; entrega C4a). Toda la
// autorización y la validación la hace `core`, con la caja del token del equipo.
import { cerrarTurno, type DatosCierre, type ResultadoCierre } from "@aspire/core";
import { tokenEquipo } from "@/servidor/caja";
import { obtenerIp } from "@/servidor/sesion";
import { responder, type Respuesta } from "../respuesta";

// Sin revalidatePath: la página se volvería a pintar sin turno y mandaría a /caja antes de que
// la encargada vea las diferencias. La sesión se cierra con «Terminar» (punto 48).
export async function accionCerrarTurno(datos: DatosCierre): Promise<Respuesta<ResultadoCierre>> {
  return responder(async (actor) =>
    cerrarTurno(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}
