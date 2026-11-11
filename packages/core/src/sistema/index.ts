import { pingBaseDatos } from "@aspire/db";
import { evaluarEstadoSistema, type EstadoSistema } from "./estado";

export type { EstadoServicio, EstadoSistema } from "./estado";

/** Estado de los servicios del ERP usando la base de datos real. */
export function obtenerEstadoSistema(): Promise<EstadoSistema> {
  return evaluarEstadoSistema({ pingBaseDatos });
}
