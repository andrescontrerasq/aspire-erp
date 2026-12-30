import { obtenerDb } from "@aspire/db";
import { autorizar, type Actor } from "../acceso/permisos";
import { turnosAbiertosDeLocal } from "../caja/pendientes-local";
import { pedidosPendientesDeLocal } from "../pedidos/pendientes-local";
import { personalizacionesPendientesDeLocal } from "../personalizacion/pendientes-local";
import { pedidosWebPendientesDeLocal } from "../tienda/pendientes-local";
import type { PendientesDeLocal } from "./aviso-desactivar";

/** Los pedidos y turnos que quedarían pendientes si se desactiva el local. Solo cuenta: no lo impide. */
export async function pendientesDeLocal(
  actor: Actor,
  localId: string,
  ahora: Date = new Date(),
): Promise<PendientesDeLocal> {
  autorizar(actor, "maestros.gestionar");
  const db = obtenerDb();
  const [chat, web, personalizacion, turnosAbiertos] = await Promise.all([
    pedidosPendientesDeLocal(db, localId, ahora),
    pedidosWebPendientesDeLocal(db, localId, ahora),
    personalizacionesPendientesDeLocal(db, localId),
    turnosAbiertosDeLocal(db, localId),
  ]);
  return {
    porEntregar: chat.pagados + web.pagados,
    esperandoPago: chat.esperandoPago + web.esperandoPago,
    personalizacion,
    turnosAbiertos,
  };
}
