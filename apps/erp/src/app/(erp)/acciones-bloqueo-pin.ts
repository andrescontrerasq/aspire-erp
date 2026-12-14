"use server";

// «Marcar como visto» el aviso de un PIN bloqueado (docs/modulos/pos.md, sección 7, «Bloqueo del
// PIN por caja»). Quién puede marcar cuál (el admin, la encargada de esa tienda) y la auditoría los
// decide `core`; los ids se validan allí con Zod. **Revisión manual.**
import { marcarAvisoBloqueoPinVisto } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

export async function accionMarcarBloqueoPinVisto(ids: string[]): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(async () => {
    await marcarAvisoBloqueoPinVisto(actor, ids, { ip });
  });
  revalidatePath("/", "layout");
  return resultado;
}
