import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "./index";
import {
  errorRegistrable,
  errorSeguro,
  ErrorSeguro,
  instalarConsolaSegura,
  textoDeError,
} from "./registro";

const DNI = "45678912";
const TELEFONO = "987654321";

/** Como el que lanza postgres.js: SQLSTATE, tabla, restricción y un `detail` con el valor. */
function errorDePostgres(): Error {
  return Object.assign(new Error(`duplicate key value violates unique constraint`), {
    name: "PostgresError",
    severity: "ERROR",
    code: "23505",
    table_name: "pedido_web",
    constraint_name: "pedido_web_pedido_tienda_id_unique",
    detail: `Key (numero_documento)=(${DNI}) already exists.`,
  });
}

function errorDeDrizzle(causa: Error = errorDePostgres()): DrizzleQueryError {
  return new DrizzleQueryError(
    'insert into "erp"."pedido_web" ("numero_documento", "telefono") values ($1, $2)',
    [DNI, TELEFONO],
    causa,
  );
}

describe("PW-45: un error de la base no lleva datos personales al registro", () => {
  it("dice el código, la tabla, la restricción y el pedido; no el DNI ni el teléfono", () => {
    const texto = textoDeError(errorDeDrizzle(), { pedido_tienda_id: "tienda-123" });
    expect(JSON.parse(texto)).toEqual({
      tipo: "ErrorDePostgres",
      codigo: "23505",
      tabla: "pedido_web",
      restriccion: "pedido_web_pedido_tienda_id_unique",
      contexto: { pedido_tienda_id: "tienda-123" },
    });
    expect(texto).not.toContain(DNI);
    expect(texto).not.toContain(TELEFONO);
  });

  it("el mensaje de PostgreSQL puede traer el valor: tampoco se guarda", () => {
    const causa = Object.assign(new Error(`invalid input syntax for type uuid: "${DNI}"`), {
      severity: "ERROR",
      code: "22P02",
    });
    const texto = textoDeError(errorDeDrizzle(causa));
    expect(texto).toContain("22P02");
    expect(texto).not.toContain(DNI);
  });

  it("errorSeguro no conserva la causa, la consulta ni los parámetros; sí la pila", () => {
    const e = errorSeguro(errorDeDrizzle(), { pedido_tienda_id: "tienda-123" });
    expect(e).toBeInstanceOf(ErrorSeguro);
    expect(e.cause).toBeUndefined();
    expect(JSON.stringify(e)).not.toContain(DNI);
    expect(e.message).toContain("23505");
    expect(e.stack).toContain("ErrorSeguro:");
    expect(e.stack).not.toContain(DNI);
    expect(e.stack).not.toContain(TELEFONO);
    // Limpiarlo otra vez no cambia nada.
    expect(errorSeguro(e)).toBe(e);
  });

  it("un error de Drizzle sin causa de PostgreSQL deja solo el tipo", () => {
    const sinCausa = new DrizzleQueryError("select $1", [DNI]);
    expect(errorRegistrable(sinCausa)).toEqual({ tipo: "ErrorDeConsulta" });
  });

  it("un error de negocio guarda su código y su mensaje", () => {
    const e = new ErrorDeNegocio("PEDIDO_PAGADO", "Este pedido ya se pagó.");
    expect(errorRegistrable(e)).toEqual({
      tipo: "ErrorDeNegocio",
      codigo: "PEDIDO_PAGADO",
      mensaje: "Este pedido ya se pagó.",
    });
  });

  it("cualquier otro error deja solo su tipo, no el mensaje", () => {
    expect(errorRegistrable(new TypeError(`no se pudo leer ${TELEFONO}`))).toEqual({
      tipo: "TypeError",
    });
    expect(errorRegistrable("texto suelto")).toEqual({ tipo: "string" });
  });
});

describe("instalarConsolaSegura", () => {
  function consolaFalsa() {
    const lineas: unknown[][] = [];
    const guardar = (...args: unknown[]) => {
      lineas.push(args);
    };
    return {
      lineas,
      consola: { error: guardar, warn: guardar, info: guardar, log: guardar },
    };
  }

  it("todo Error que llega a la consola se escribe limpio; los textos propios no cambian", () => {
    const { lineas, consola } = consolaFalsa();
    instalarConsolaSegura(consola);
    consola.error("[worker] fallo:", errorDeDrizzle());
    consola.warn(errorDeDrizzle());
    consola.info("[worker] 3 pedido(s) web vencido(s).");
    const todo = JSON.stringify(lineas);
    expect(todo).not.toContain(DNI);
    expect(todo).not.toContain(TELEFONO);
    expect(todo).toContain("23505");
    expect(lineas[0]?.[0]).toBe("[worker] fallo:");
    expect(lineas[2]).toEqual(["[worker] 3 pedido(s) web vencido(s)."]);
  });

  it("instalarla dos veces no la envuelve dos veces", () => {
    const { lineas, consola } = consolaFalsa();
    instalarConsolaSegura(consola);
    const antes = consola.error;
    instalarConsolaSegura(consola);
    expect(consola.error).toBe(antes);
    consola.error("una");
    expect(lineas).toHaveLength(1);
  });
});
