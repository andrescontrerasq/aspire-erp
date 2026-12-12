/**
 * Contrato del correo transaccional (docs/modulos/correo.md, regla 1). El worker llama a
 * `enviar`; quien lo implementa solo transporta. Este paquete nunca registra el destinatario,
 * el asunto ni el cuerpo (regla 6): si registra algo, es el id y el tipo.
 */
export interface CorreoParaEnviar {
  /** `correo.id`: sirve de `Idempotency-Key`, así un reintento no duplica el envío (regla 3). */
  id: string;
  /** Solo lo usa el adaptador de archivo para nombrar el archivo. */
  tipo?: string;
  para: string;
  asunto: string;
  html: string;
  texto: string;
}

export interface CorreoEnviado {
  proveedorId: string;
}

export interface ProveedorCorreo {
  enviar(correo: CorreoParaEnviar): Promise<CorreoEnviado>;
}

/** Red caída, tiempo agotado o respuesta 5xx: el worker reintenta según `siguienteIntento`. */
export class ErrorTemporal extends Error {
  readonly reintentable = true;
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorTemporal";
  }
}

/** Respuesta 4xx (correo inválido, dominio sin verificar): no se reintenta, pasa a `fallido`. */
export class ErrorPermanente extends Error {
  readonly reintentable = false;
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorPermanente";
  }
}
