import { pingBaseDatos } from "@aspire/db";
import { evaluarEstadoSistema, type EstadoSistema } from "./estado";

export type { EstadoServicio, EstadoSistema } from "./estado";

/** Estado de los servicios del ERP usando la base de datos real. */
export function obtenerEstadoSistema(): Promise<EstadoSistema> {
  return evaluarEstadoSistema({ pingBaseDatos });
}

/** Cierra la conexión a la base de datos. Para scripts y pruebas; la app no lo necesita. */
export { cerrarDb as cerrarConexion } from "@aspire/db";
