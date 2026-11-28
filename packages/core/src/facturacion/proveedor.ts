// Contrato con el proveedor de facturación electrónica (docs/modulos/facturacion.md, sección 3).
// Vive en `core` porque los servicios de la entrega D lo reciben inyectado; `packages/sunat`
// lo implementa (Nubefact y un doble para pruebas) importando solo estos tipos.
import type { DocumentoNubefact } from "./documento";
import type {
  AnulacionNubefact,
  FalloNubefact,
  RespuestaBajaNubefact,
  RespuestaNubefact,
} from "./respuesta";

/** Cómo se pide un documento ya enviado (consulta del comprobante o de su baja). */
export interface IdentificadorNubefact {
  tipo_de_comprobante: 1 | 2 | 3;
  serie: string;
  numero: number;
}

/**
 * Resultado de una llamada. El proveedor nunca lanza por red, HTTP o un error de Nubefact:
 * devuelve `ok: false` con el fallo (lo clasifica `clasificarErrorNubefact`) y un mensaje sin
 * token ni ruta, apto para `envio_sunat` (el texto de error de Nubefact se guarda tal cual,
 * cortado). Solo lanza ante un error de programación: un monto mal formado en el documento.
 */
export type ResultadoLlamada<T> =
  { ok: true; respuesta: T } | { ok: false; fallo: FalloNubefact; mensaje: string };

export interface OpcionesLlamada {
  /** Tope de espera en milisegundos (el cobro en caja usa 5 s; ver la revisión del 2026-11-27). */
  timeoutMs?: number;
}

export interface ProveedorComprobantes {
  /** `generar_comprobante`. Idempotente por serie y número: un duplicado vuelve con el código 23. */
  emitir(
    documento: DocumentoNubefact,
    opciones?: OpcionesLlamada,
  ): Promise<ResultadoLlamada<RespuestaNubefact>>;
  /** `consultar_comprobante`. */
  consultar(
    id: IdentificadorNubefact,
    opciones?: OpcionesLlamada,
  ): Promise<ResultadoLlamada<RespuestaNubefact>>;
  /** `generar_anulacion` (comunicación de baja). */
  anular(
    anulacion: AnulacionNubefact,
    opciones?: OpcionesLlamada,
  ): Promise<ResultadoLlamada<RespuestaBajaNubefact>>;
  /** `consultar_anulacion`. */
  consultarAnulacion(
    id: IdentificadorNubefact,
    opciones?: OpcionesLlamada,
  ): Promise<ResultadoLlamada<RespuestaBajaNubefact>>;
}
