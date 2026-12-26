// Contrato con el proveedor para las guías de remisión (docs/modulos/facturacion.md, 13.8). Va
// aparte de `ProveedorComprobantes` y sin baja: SUNAT solo la admite en su portal (13.3).
import type { ConductorGuia, GuiaNubefact } from "./guia";
import type { ResultadoGuia } from "./guia-respuesta";
import type { OpcionesLlamada } from "./proveedor";

/** Lo que hay que tapar en los mensajes de Nubefact (13.12). */
export type DatosConductor = Pick<
  ConductorGuia,
  "numeroDocumento" | "licencia" | "nombres" | "apellidos"
>;

export interface ConsultaGuia {
  serie: string;
  numero: number;
  /** No se envía: sirve para taparlo si la respuesta lo repite. `null` en transporte público. */
  conductor: DatosConductor | null;
}

/**
 * Como `ProveedorComprobantes`, nunca lanza por red, HTTP o un error de Nubefact. Los textos que
 * devuelve ya vienen sin token, sin ruta y sin los datos del conductor, aptos para `envio_sunat`.
 */
export interface ProveedorGuias {
  /** `generar_guia`. Un número repetido vuelve con el código 23. */
  emitirGuia(guia: GuiaNubefact, opciones?: OpcionesLlamada): Promise<ResultadoGuia>;
  /** `consultar_guia`. */
  consultarGuia(consulta: ConsultaGuia, opciones?: OpcionesLlamada): Promise<ResultadoGuia>;
}
