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

/**
 * Devuelve el valor o lanza `INVARIANTE_ROTA`. Sustituye al `?? "0"` y al `?? ""` donde la
 * ausencia del dato significa un error de programación o datos inconsistentes: un valor por
 * defecto ahí escribiría un costo S/ 0 o un id vacío en el kardex sin avisar.
 */
export function exigir<T>(valor: T | null | undefined, mensaje: string): T {
  if (valor === null || valor === undefined) {
    throw new ErrorDeNegocio("INVARIANTE_ROTA", mensaje);
  }
  return valor;
}

export {
  errorRegistrable,
  errorSeguro,
  ErrorSeguro,
  instalarConsolaSegura,
  textoDeError,
  type ErrorRegistrable,
} from "./registro";
