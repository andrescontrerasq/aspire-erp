// Errores que se pueden escribir en un registro sin datos personales (pedido-web.md, regla 13 y
// PW-45; seguridad: «nunca escribir datos personales en logs»).
//
// Un error de Drizzle trae la consulta y sus parámetros (el DNI, el teléfono, la dirección de la
// clienta) y uno de PostgreSQL trae `detail` («Key (numero_documento)=(45678912) already exists»)
// y a veces el valor en el mensaje («invalid input syntax for type uuid: "…"»). De ellos solo se
// guarda lo técnico: el código SQLSTATE, la tabla, la columna y la restricción. Un error de negocio
// guarda su código y su mensaje, que escribe el ERP. De cualquier otro error, solo su tipo.
import { DrizzleQueryError } from "drizzle-orm/errors";
import { esErrorDeNegocio } from "./index";

export interface ErrorRegistrable {
  tipo: string;
  /** Código del error de negocio o SQLSTATE de PostgreSQL. */
  codigo?: string;
  mensaje?: string;
  tabla?: string;
  columna?: string;
  restriccion?: string;
  /** Lo que el llamador agrega sabiendo que no es personal (un id de pedido, una ruta). */
  contexto?: Record<string, string>;
}

interface ErrorDePostgres {
  code: string;
  severity?: string;
  table_name?: string;
  column_name?: string;
  constraint_name?: string;
}

function esErrorDePostgres(e: unknown): e is Error & ErrorDePostgres {
  if (!(e instanceof Error)) return false;
  const p = e as Error & Partial<ErrorDePostgres>;
  return typeof p.code === "string" && /^[0-9A-Z]{5}$/.test(p.code) && "severity" in p;
}

/** Lo que se puede registrar de un error, recorriendo sus causas. */
export function errorRegistrable(
  error: unknown,
  contexto?: Record<string, string>,
): ErrorRegistrable {
  const con = (r: ErrorRegistrable): ErrorRegistrable => (contexto ? { ...r, contexto } : r);
  if (esErrorDeNegocio(error)) {
    return con({ tipo: error.name, codigo: error.codigo, mensaje: error.message });
  }
  let actual: unknown = error;
  for (let i = 0; i < 5 && actual instanceof Error; i++) {
    if (esErrorDePostgres(actual)) {
      const r: ErrorRegistrable = { tipo: "ErrorDePostgres", codigo: actual.code };
      if (actual.table_name) r.tabla = actual.table_name;
      if (actual.column_name) r.columna = actual.column_name;
      if (actual.constraint_name) r.restriccion = actual.constraint_name;
      return con(r);
    }
    if (esErrorDeNegocio(actual)) {
      return con({ tipo: actual.name, codigo: actual.codigo, mensaje: actual.message });
    }
    actual = actual.cause;
  }
  if (error instanceof DrizzleQueryError) return con({ tipo: "ErrorDeConsulta" });
  if (error instanceof ErrorSeguro) return con(error.datos);
  if (error instanceof Error) return con({ tipo: error.name });
  return con({ tipo: typeof error });
}

/** Una línea JSON para la consola. */
export function textoDeError(error: unknown, contexto?: Record<string, string>): string {
  return JSON.stringify(errorRegistrable(error, contexto));
}

/**
 * Un error que ya no trae datos personales: su mensaje es el JSON de `errorRegistrable` y no tiene
 * causa. Se lanza en lugar del original donde el error sale del proceso (la salida de un trabajo de
 * pg-boss se guarda en la base; la consola de Next.js imprime la causa completa).
 */
export class ErrorSeguro extends Error {
  override readonly name = "ErrorSeguro";
  readonly datos: ErrorRegistrable;

  constructor(datos: ErrorRegistrable) {
    super(JSON.stringify(datos));
    this.datos = datos;
  }
}

export function errorSeguro(error: unknown, contexto?: Record<string, string>): ErrorSeguro {
  if (error instanceof ErrorSeguro && !contexto) return error;
  const e = new ErrorSeguro(errorRegistrable(error, contexto));
  // La pila dice dónde pasó y no lleva datos (solo rutas y nombres de funciones).
  if (error instanceof Error && error.stack) {
    const lineas = error.stack.split("\n").filter((l) => /^\s+at /.test(l));
    e.stack = [`ErrorSeguro: ${e.message}`, ...lineas].join("\n");
  }
  return e;
}

type Consola = Pick<Console, "error" | "warn" | "info" | "log">;

/**
 * Cambia `console.error`, `warn`, `info` y `log` para que todo `Error` que reciban se escriba
 * limpio. Es el único lugar por app (instrumentation.ts del ERP, el arranque del worker y de la
 * API): así también pasa por aquí lo que imprime Next.js o pg-boss por su cuenta. Los textos que
 * escribe el código propio no se tocan: ya no llevan datos personales.
 */
export function instalarConsolaSegura(consola: Consola = console): void {
  const marca = consola as Consola & { __segura?: boolean };
  if (marca.__segura) return;
  marca.__segura = true;
  for (const nivel of ["error", "warn", "info", "log"] as const) {
    const original = consola[nivel].bind(consola);
    consola[nivel] = (...args: unknown[]) => {
      original(...args.map((a) => (a instanceof Error ? limpiarParaConsola(a) : a)));
    };
  }
}

function limpiarParaConsola(error: Error): string {
  const e = errorSeguro(error);
  return e.stack ?? e.message;
}
