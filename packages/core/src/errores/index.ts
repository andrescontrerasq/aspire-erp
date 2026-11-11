/**
 * Error de una regla de negocio (stock insuficiente, descuento sobre el tope, etc.).
 * Cada módulo define sus propios errores extendiendo esta clase, con un `codigo` estable
 * para que las pantallas reaccionen sin depender del texto del mensaje.
 */
export class ErrorDeNegocio extends Error {
  override readonly name: string = "ErrorDeNegocio";
  readonly codigo: string;

  constructor(codigo: string, mensaje: string, options?: ErrorOptions) {
    super(mensaje, options);
    this.codigo = codigo;
  }
}

export function esErrorDeNegocio(error: unknown): error is ErrorDeNegocio {
  return error instanceof ErrorDeNegocio;
}
