/**
 * Contrato con el proveedor de facturación electrónica (PSE/OSE).
 *
 * BORRADOR: el proveedor aún no está elegido (ver docs/ESTADO.md, decisiones abiertas).
 * Los tipos de comprobante y los datos de cada documento se completan en el paso 8 del
 * roadmap, junto con docs/modulos/facturacion.md. Cada proveedor (Nubefact u otro) será
 * un adaptador que implemente esta interfaz, y las pruebas usarán un adaptador falso.
 */

/** Códigos de SUNAT (catálogo 01) de los documentos que emite la V1. */
export type TipoDocumentoElectronico =
  | "01" // Factura
  | "03" // Boleta de venta
  | "07" // Nota de crédito
  | "09"; // Guía de remisión remitente

export interface IdentificadorDocumento {
  tipo: TipoDocumentoElectronico;
  serie: string;
  correlativo: number;
}

export type EstadoEnvio = "aceptado" | "aceptado_con_observaciones" | "rechazado" | "pendiente";

export interface ResultadoEnvio {
  documento: IdentificadorDocumento;
  estado: EstadoEnvio;
  /** Código y descripción que devuelve SUNAT o el proveedor. */
  codigoRespuesta?: string;
  descripcionRespuesta?: string;
  /** Enlaces al XML, CDR y PDF cuando el proveedor los entrega. */
  enlaces?: { xml?: string; cdr?: string; pdf?: string };
}

export interface ProveedorComprobantes {
  /** Envía un documento ya armado. Debe ser idempotente por serie y correlativo. */
  emitir(documento: unknown): Promise<ResultadoEnvio>;
  /** Consulta el estado de un documento enviado antes (para la cola de reintentos). */
  consultar(documento: IdentificadorDocumento): Promise<ResultadoEnvio>;
  /** Comunicación de baja o resumen de anulación, según el tipo de documento. */
  anular(documento: IdentificadorDocumento, motivo: string): Promise<ResultadoEnvio>;
}
