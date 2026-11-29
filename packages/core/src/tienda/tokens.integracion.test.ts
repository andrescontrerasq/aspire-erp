// Tokens de servicio de la tienda contra PostgreSQL (docs/modulos/tienda.md, sección 11; entrega
// W1c1, migración 0027). Corren como `aspire_app`. Se corren con `pnpm test:integracion`.
//
// Cada prueba crea sus propios tokens con nombre al azar; al terminar quedan desactivados (los
// tokens no se borran: se desactivan).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { registroAuditoria, tokenServicio } from "@aspire/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { codigoDe } from "../pruebas/integracion";
import {
  autenticarTokenServicio,
  crearTokenServicio,
  desactivarTokenServicio,
  listarTokensServicio,
} from "./servicio-tokens";
import { generarToken, hashearToken } from "./tokens";

const creados: string[] = [];

afterAll(async () => {
  for (const nombre of creados) await desactivarTokenServicio(nombre);
  await cerrarDb();
});

const nombreNuevo = () => `tienda-it-${randomBytes(4).toString("hex")}`;

async function nuevoToken() {
  const nombre = nombreNuevo();
  creados.push(nombre);
  return { nombre, ...(await crearTokenServicio({ nombre })) };
}

async function filaDe(id: string) {
  const [fila] = await obtenerDb().select().from(tokenServicio).where(eq(tokenServicio.id, id));
  return fila;
}

/** El mensaje o la restricción con que PostgreSQL rechazó la sentencia (undefined si pasó). */
async function rechazo(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    let actual: unknown = error;
    while (actual instanceof Error) {
      const datos = actual as { constraint_name?: string; code?: string; message: string };
      if (datos.constraint_name) return datos.constraint_name;
      if (datos.code === "42501" || datos.code === "23514") return datos.message;
      actual = actual.cause;
    }
    return String(error);
  }
}

describe("crearTokenServicio", () => {
  it("devuelve el token una sola vez y guarda solo su hash", async () => {
    const { id, token } = await nuevoToken();
    expect(token).toMatch(/^asp_[A-Za-z0-9_-]{43}$/);

    const fila = await filaDe(id);
    expect(fila).toMatchObject({ activo: true, ultimoUsoEn: null, desactivadoEn: null });
    expect(fila?.hash).toBe(hashearToken(token));
    // El token en claro no está en ninguna columna.
    expect(JSON.stringify(fila)).not.toContain(token);
  });

  it("no repite nombre y valida su largo", async () => {
    const { nombre } = await nuevoToken();
    expect(await codigoDe(crearTokenServicio({ nombre }))).toBe("TOKEN_DUPLICADO");
    for (const malo of ["", "ab", "x".repeat(61), "   "]) {
      expect(await codigoDe(crearTokenServicio({ nombre: malo }))).toBe("NOMBRE_INVALIDO");
    }
  });

  it("deja el alta en la auditoría, sin el token ni su hash", async () => {
    const { id, token } = await nuevoToken();
    const filas = await obtenerDb()
      .select()
      .from(registroAuditoria)
      .where(
        and(eq(registroAuditoria.entidad, "token_servicio"), eq(registroAuditoria.entidadId, id)),
      );
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ accion: "crear", usuarioId: null });
    const texto = JSON.stringify(filas[0]);
    expect(texto).not.toContain(token);
    expect(texto).not.toContain(hashearToken(token));
  });
});

describe("autenticarTokenServicio", () => {
  it("reconoce un token activo y devuelve su id y nombre", async () => {
    const { id, nombre, token } = await nuevoToken();
    expect(await autenticarTokenServicio(token)).toEqual({ id, nombre });
  });

  it("no reconoce un token que no existe, ni basura, ni vacío", async () => {
    expect(await autenticarTokenServicio(generarToken())).toBeNull();
    for (const basura of ["", "asp_", "Bearer x", "cualquier cosa", "asp_" + "a".repeat(43)]) {
      expect(await autenticarTokenServicio(basura)).toBeNull();
    }
  });

  it("un token desactivado deja de valer", async () => {
    const { nombre, token } = await nuevoToken();
    expect(await autenticarTokenServicio(token)).not.toBeNull();
    expect(await desactivarTokenServicio(nombre)).toBe(true);
    expect(await autenticarTokenServicio(token)).toBeNull();
  });

  it("anota el último uso, pero escribe a lo más una vez por minuto", async () => {
    const { id, token } = await nuevoToken();
    const t0 = new Date("2030-01-01T10:00:00.000Z");

    await autenticarTokenServicio(token, { ahora: t0 });
    expect((await filaDe(id))?.ultimoUsoEn?.getTime()).toBe(t0.getTime());

    await autenticarTokenServicio(token, { ahora: new Date(t0.getTime() + 30_000) });
    expect((await filaDe(id))?.ultimoUsoEn?.getTime()).toBe(t0.getTime());

    const t2 = new Date(t0.getTime() + 61_000);
    await autenticarTokenServicio(token, { ahora: t2 });
    expect((await filaDe(id))?.ultimoUsoEn?.getTime()).toBe(t2.getTime());
  });

  it("un token no autenticado no deja rastro de uso", async () => {
    const { id } = await nuevoToken();
    await autenticarTokenServicio(generarToken());
    expect((await filaDe(id))?.ultimoUsoEn).toBeNull();
  });
});

describe("rotación: dos tokens activos a la vez", () => {
  it("con los dos activos ambos valen; al desactivar el viejo, solo vale el nuevo", async () => {
    const viejo = await nuevoToken();
    const nuevo = await nuevoToken();
    expect(await autenticarTokenServicio(viejo.token)).not.toBeNull();
    expect(await autenticarTokenServicio(nuevo.token)).not.toBeNull();

    expect(await desactivarTokenServicio(viejo.nombre)).toBe(true);
    expect(await autenticarTokenServicio(viejo.token)).toBeNull();
    expect(await autenticarTokenServicio(nuevo.token)).not.toBeNull();
  });
});

describe("desactivarTokenServicio", () => {
  it("devuelve true la primera vez, y false si ya estaba desactivado o no existe", async () => {
    const { nombre } = await nuevoToken();
    expect(await desactivarTokenServicio(nombre)).toBe(true);
    expect(await desactivarTokenServicio(nombre)).toBe(false);
    expect(await desactivarTokenServicio("no-existe-" + randomBytes(3).toString("hex"))).toBe(
      false,
    );
  });

  it("anota la hora y deja el hecho en la auditoría", async () => {
    const { id, nombre } = await nuevoToken();
    await desactivarTokenServicio(nombre);
    const fila = await filaDe(id);
    expect(fila?.activo).toBe(false);
    expect(fila?.desactivadoEn).toBeInstanceOf(Date);
    const filas = await obtenerDb()
      .select()
      .from(registroAuditoria)
      .where(
        and(eq(registroAuditoria.entidad, "token_servicio"), eq(registroAuditoria.entidadId, id)),
      );
    expect(filas.map((f) => f.accion).sort()).toEqual(["crear", "desactivar"]);
  });
});

describe("listarTokensServicio", () => {
  it("lista nombre, estado y último uso, nunca el hash", async () => {
    const { id, nombre, token } = await nuevoToken();
    const lista = await listarTokensServicio();
    const el = lista.find((t) => t.id === id);
    expect(el).toMatchObject({ nombre, activo: true, ultimoUsoEn: null });
    expect(el?.creadoEn).toBeInstanceOf(Date);
    const texto = JSON.stringify(lista);
    expect(texto).not.toContain(hashearToken(token));
    expect(Object.keys(el ?? {})).not.toContain("hash");
  });
});

describe("protecciones de la tabla (revisión manual)", () => {
  it("la app no puede cambiar el hash ni el nombre de un token, ni borrarlo", async () => {
    const { id } = await nuevoToken();
    for (const columna of ["hash", "nombre", "created_at"]) {
      const valor =
        columna === "hash" ? "a".repeat(64) : columna === "nombre" ? "otro-nombre" : "now()";
      const texto =
        columna === "created_at"
          ? sql`update erp.token_servicio set created_at = now() where id = ${id}`
          : sql`update erp.token_servicio set ${sql.identifier(columna)} = ${valor} where id = ${id}`;
      expect(await rechazo(obtenerDb().execute(texto)), columna).toMatch(/token_servicio/);
    }
    expect(
      await rechazo(obtenerDb().execute(sql`delete from erp.token_servicio where id = ${id}`)),
    ).toMatch(/token_servicio/);
  });

  it("un token desactivado no se puede reactivar", async () => {
    const { id, nombre } = await nuevoToken();
    await desactivarTokenServicio(nombre);
    const r = await rechazo(
      obtenerDb().execute(
        sql`update erp.token_servicio set activo = true, desactivado_en = null where id = ${id}`,
      ),
    );
    expect(r).toMatch(/token_servicio/);
    expect((await filaDe(id))?.activo).toBe(false);
  });

  it("el hash tiene que ser SHA-256 en hexadecimal y el estado tiene que ser coherente", async () => {
    const malo = obtenerDb()
      .insert(tokenServicio)
      .values({ nombre: nombreNuevo(), hash: "no-es-un-hash" });
    expect(await rechazo(malo)).toBe("token_servicio_hash_formato");

    const incoherente = obtenerDb()
      .insert(tokenServicio)
      .values({ nombre: nombreNuevo(), hash: hashearToken(generarToken()), activo: false });
    expect(await rechazo(incoherente)).toBe("token_servicio_desactivado_coherente");
  });

  it("el hash no se repite", async () => {
    const { token } = await nuevoToken();
    const repetido = obtenerDb()
      .insert(tokenServicio)
      .values({ nombre: nombreNuevo(), hash: hashearToken(token) });
    expect(await rechazo(repetido)).toBe("token_servicio_hash_unico");
  });
});
