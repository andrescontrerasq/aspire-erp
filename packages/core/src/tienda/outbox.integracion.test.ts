// `outbox` y servicios de la frontera con la tienda contra PostgreSQL
// (docs/modulos/tienda.md, secciones 4.5, 4.6, 12 y 13; entrega W1b2, migración 0025).
// Se corren con `pnpm test:integracion`.
//
// El `outbox` es de toda la base: cada prueba usa entidades nuevas (UUID al azar), pide el lote
// solo de ellas (`entidades`) y, al terminar, deja sus eventos como `enviado` para que ningún
// publicador real los mande a la tienda.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { disponibilidadWebNivel, empresa, outbox, producto } from "@aspire/db/schema";
import { esquemaEvento } from "@aspire/contratos";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, cerrarEventosDePrueba, crearSkuDePrueba } from "../pruebas/integracion";
import {
  ARRENDAMIENTO_MS,
  depurar,
  encolarEvento,
  EventoInvalido,
  guardarNivelWeb,
  leerNivelWeb,
  marcarEnviado,
  registrarFallo,
  tomarLote,
} from "./servicio-outbox";

let encargada: ActorConDatos;
const usadas = new Set<string>();

beforeAll(async () => {
  encargada = await actorDemo("demo.encargada");
});

afterAll(async () => {
  // Nada de lo que crearon estas pruebas debe llegar a una tienda real ni dejar el aviso encendido.
  await cerrarEventosDePrueba([...usadas]);
  await cerrarDb();
});

function entidadNueva(): string {
  const id = randomUUID();
  usadas.add(id);
  return id;
}

const precio = (valor = "59.90") => ({ precio: valor, precio_anterior: null });

async function encolarPrecio(entidadId: string, valor = "59.90") {
  return obtenerDb().transaction((tx) =>
    encolarEvento(tx, { tipo: "precio", entidadId, datos: precio(valor) }),
  );
}

async function filas(entidadId: string) {
  return obtenerDb().select().from(outbox).where(eq(outbox.entidadId, entidadId));
}

/** La restricción o el mensaje del trigger o permiso que rechazó la operación. */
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

describe("encolarEvento: en la misma transacción que el cambio (sección 4.5)", () => {
  it("un cambio que se revierte no deja evento", async () => {
    const entidadId = entidadNueva();
    await expect(
      obtenerDb().transaction(async (tx) => {
        await encolarEvento(tx, { tipo: "precio", entidadId, datos: precio() });
        throw new Error("el cambio se revierte");
      }),
    ).rejects.toThrow("el cambio se revierte");
    expect(await filas(entidadId)).toHaveLength(0);
  });

  it("un cambio confirmado deja el evento pendiente, con su sobre completo", async () => {
    const entidadId = entidadNueva();
    const { id, version } = await encolarPrecio(entidadId);

    const [fila] = await filas(entidadId);
    expect(fila).toMatchObject({
      id,
      tipo: "precio",
      entidadId,
      esquema: 1,
      estado: "pendiente",
      intentos: 0,
      datos: { precio: "59.90", precio_anterior: null },
      ultimoError: null,
      enviadoEn: null,
    });
    expect(String(fila?.version)).toBe(version);
    expect(version).toMatch(/^\d+$/);
  });

  it("la version crece con cada evento y no se repite", async () => {
    const entidadId = entidadNueva();
    const versiones: bigint[] = [];
    for (const v of ["10.00", "11.00", "12.00"]) {
      versiones.push(BigInt((await encolarPrecio(entidadId, v)).version));
    }
    expect(versiones[1]).toBeGreaterThan(versiones[0] as bigint);
    expect(versiones[2]).toBeGreaterThan(versiones[1] as bigint);
  });

  it("la version se toma al encolar, no al abrir la transacción", async () => {
    const a = entidadNueva();
    const b = entidadNueva();
    const resultadoA = obtenerDb().transaction(async (tx) => {
      await tx.execute(sql`select 1`); // abre antes que B...
      await new Promise((r) => setTimeout(r, 150));
      return encolarEvento(tx, { tipo: "precio", entidadId: a, datos: precio() }); // ...encola después
    });
    const versionB = (await encolarPrecio(b)).version;
    const versionA = (await resultadoA).version;
    expect(BigInt(versionA)).toBeGreaterThan(BigInt(versionB));
  });

  it("rechaza un evento que no pasa el esquema del contrato y no escribe nada", async () => {
    const entidadId = entidadNueva();
    const malo = obtenerDb().transaction((tx) =>
      encolarEvento(tx, { tipo: "precio", entidadId, datos: { precio: 59.9 } }),
    );
    await expect(malo).rejects.toThrow(EventoInvalido);
    expect(await filas(entidadId)).toHaveLength(0);
  });

  it("rechaza un tipo que el contrato no conoce", async () => {
    const entidadId = entidadNueva();
    const malo = obtenerDb().transaction((tx) =>
      encolarEvento(tx, { tipo: "cliente", entidadId, datos: { nombre: "x" } }),
    );
    await expect(malo).rejects.toThrow(EventoInvalido);
    expect(await filas(entidadId)).toHaveLength(0);
  });
});

describe("tomarLote (sección 4.5)", () => {
  it("entrega el sobre válido del contrato y lo deja arrendado", async () => {
    const entidadId = entidadNueva();
    const { id, version } = await encolarPrecio(entidadId);
    const ahora = new Date(Date.now() + 1000);

    const lote = await tomarLote({ ahora, entidades: [entidadId] });
    expect(lote).toHaveLength(1);
    const [evento] = lote;
    expect(esquemaEvento.safeParse(evento?.evento).success).toBe(true);
    expect(evento?.id).toBe(id);
    expect(evento?.evento).toMatchObject({
      id,
      tipo: "precio",
      entidad_id: entidadId,
      version,
      esquema: 1,
      datos: { precio: "59.90", precio_anterior: null },
    });

    // Tomado: cuenta un intento y no lo toma otro hasta que venza el arrendamiento.
    const [fila] = await filas(entidadId);
    expect(fila?.intentos).toBe(1);
    expect(fila?.proximoIntentoEn.getTime()).toBe(ahora.getTime() + ARRENDAMIENTO_MS);
    expect(await tomarLote({ ahora, entidades: [entidadId] })).toHaveLength(0);
  });

  it("si el worker se cae, pasado el arrendamiento el evento vuelve a tomarse", async () => {
    const entidadId = entidadNueva();
    await encolarPrecio(entidadId);
    const ahora = new Date(Date.now() + 1000);
    expect(await tomarLote({ ahora, entidades: [entidadId] })).toHaveLength(1);

    const despues = new Date(ahora.getTime() + ARRENDAMIENTO_MS + 1);
    expect(await tomarLote({ ahora: despues, entidades: [entidadId] })).toHaveLength(1);
  });

  it("dos cambios seguidos de la misma entidad envían solo el último", async () => {
    const entidadId = entidadNueva();
    const primero = await encolarPrecio(entidadId, "50.00");
    const segundo = await encolarPrecio(entidadId, "55.00");

    const lote = await tomarLote({ entidades: [entidadId] });
    expect(lote.map((e) => e.id)).toEqual([segundo.id]);
    expect(lote[0]?.evento).toMatchObject({ datos: { precio: "55.00", precio_anterior: null } });

    const porId = new Map((await filas(entidadId)).map((f) => [f.id, f.estado]));
    expect(porId.get(primero.id)).toBe("reemplazado");
    expect(porId.get(segundo.id)).toBe("pendiente");
  });

  it("entidades distintas salen en orden de version", async () => {
    const [a, b, c] = [entidadNueva(), entidadNueva(), entidadNueva()];
    const ea = await encolarPrecio(a);
    const eb = await encolarPrecio(b);
    const ec = await encolarPrecio(c);
    // Un segundo de margen: el último evento pudo encolarse en el mismo milisegundo que `ahora`
    // y quedar «en el futuro» por los microsegundos de now() (ver «dos workers a la vez»).
    const lote = await tomarLote({ entidades: [c, a, b], ahora: new Date(Date.now() + 1000) });
    expect(lote.map((e) => e.id)).toEqual([ea.id, eb.id, ec.id]);
  });

  it("respeta el límite del lote y deja el resto para el siguiente", async () => {
    const entidades = Array.from({ length: 5 }, entidadNueva);
    for (const e of entidades) await encolarPrecio(e);

    const ahora = new Date(Date.now() + 1000);
    const primero = await tomarLote({ entidades, limite: 2, ahora });
    const segundo = await tomarLote({ entidades, limite: 10, ahora });
    expect(primero).toHaveLength(2);
    expect(segundo).toHaveLength(3);
    const ids = [...primero, ...segundo].map((e) => e.id);
    expect(new Set(ids).size).toBe(5);
  });

  it("dos workers a la vez nunca toman el mismo evento", async () => {
    const entidades = Array.from({ length: 20 }, entidadNueva);
    for (const e of entidades) await encolarPrecio(e);

    // `proximo_intento_en` lo pone now() de PostgreSQL, con microsegundos; `ahora` de Node solo
    // tiene milisegundos. Si el último evento se encoló en el mismo milisegundo, quedaba «en el
    // futuro» y ningún worker lo tomaba (19 en vez de 20). Un segundo de margen lo evita.
    const ahora = new Date(Date.now() + 1000);
    const [a, b] = await Promise.all([
      tomarLote({ entidades, limite: 100, ahora }),
      tomarLote({ entidades, limite: 100, ahora }),
    ]);
    const idsA = new Set(a.map((e) => e.id));
    expect(b.filter((e) => idsA.has(e.id))).toEqual([]);
    expect(a.length + b.length).toBe(20);
  });

  it("no toma lo que ya se envió ni lo que quedó fallido", async () => {
    const enviada = entidadNueva();
    const fallida = entidadNueva();
    const e1 = await encolarPrecio(enviada);
    const e2 = await encolarPrecio(fallida);
    await tomarLote({ entidades: [enviada, fallida] });
    await marcarEnviado(e1.id);
    await registrarFallo({ id: e2.id, estadoHttp: 422, error: "esquema" });

    const despues = new Date(Date.now() + 365 * 24 * 3600_000);
    expect(await tomarLote({ ahora: despues, entidades: [enviada, fallida] })).toHaveLength(0);
  });
});

describe("marcarEnviado y registrarFallo (secciones 4.4 y 4.5)", () => {
  it("marcarEnviado deja el estado y la hora de envío", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    await tomarLote({ entidades: [entidadId] });
    const antes = Date.now();
    await marcarEnviado(id);

    const [fila] = await filas(entidadId);
    expect(fila?.estado).toBe("enviado");
    expect(fila?.enviadoEn?.getTime()).toBeGreaterThanOrEqual(antes - 1000);
  });

  it("un 422 deja el evento fallido de inmediato, sin reintentos", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    await tomarLote({ entidades: [entidadId] });

    const r = await registrarFallo({ id, estadoHttp: 422, error: "El precio no pasó el esquema" });
    expect(r).toBe("fallido");
    const [fila] = await filas(entidadId);
    expect(fila).toMatchObject({ estado: "fallido", intentos: 1 });
    expect(fila?.ultimoError).toContain("esquema");
  });

  it("la tienda caída: reintenta a 1, 5, 15 min, 1 h y cada 6 h, y a las 24 h queda fallido", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    const [creado] = await filas(entidadId);
    const creadoEn = (creado?.createdAt ?? new Date()).getTime();

    let ahora = new Date(creadoEn + 1000);
    const resultados: string[] = [];
    const esperasMin: number[] = [];
    for (let vuelta = 0; vuelta < 12; vuelta++) {
      const lote = await tomarLote({ ahora, entidades: [entidadId] });
      expect(lote).toHaveLength(1);
      const r = await registrarFallo({ id, estadoHttp: 503, error: "tienda caída", ahora });
      resultados.push(r);
      const [fila] = await filas(entidadId);
      if (r === "fallido") break;
      const proximo = fila?.proximoIntentoEn.getTime() ?? 0;
      esperasMin.push((proximo - ahora.getTime()) / 60_000);
      ahora = new Date(proximo);
    }

    expect(esperasMin.slice(0, 5)).toEqual([1, 5, 15, 60, 360]);
    expect(esperasMin.slice(5).every((m) => m === 360)).toBe(true);
    expect(resultados.at(-1)).toBe("fallido");
    expect(resultados.slice(0, -1).every((r) => r === "reintentar")).toBe(true);

    const [final] = await filas(entidadId);
    expect(final?.estado).toBe("fallido");
    expect(final?.intentos).toBe(resultados.length);
    // Nunca se reintentó pasadas las 24 h de creado.
    expect(ahora.getTime() - creadoEn).toBeLessThanOrEqual(24 * 3600_000);
  });

  it("sin respuesta de la tienda (estado nulo) también se reintenta", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    await tomarLote({ entidades: [entidadId] });
    expect(await registrarFallo({ id, estadoHttp: null, error: "tiempo agotado" })).toBe(
      "reintentar",
    );
    const [fila] = await filas(entidadId);
    expect(fila?.estado).toBe("pendiente");
  });

  it("guarda el motivo recortado: nunca más de 200 caracteres", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    await tomarLote({ entidades: [entidadId] });
    await registrarFallo({ id, estadoHttp: 500, error: "x".repeat(2000) });
    const [fila] = await filas(entidadId);
    expect(fila?.ultimoError?.length).toBeLessThanOrEqual(200);
  });
});

describe("protecciones de la tabla (revisión manual)", () => {
  it("la app no puede cambiar el contenido de un evento", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    for (const columna of ["datos", "tipo", "entidad_id", "version", "esquema", "created_at"]) {
      const valor =
        columna === "datos"
          ? sql`'{"precio":"1.00"}'::jsonb`
          : columna === "tipo"
            ? sql`'marca'`
            : columna === "entidad_id"
              ? sql`${randomUUID()}::uuid`
              : columna === "version"
                ? sql`999999999999`
                : columna === "esquema"
                  ? sql`2`
                  : sql`now()`;
      const r = await rechazo(
        obtenerDb().execute(
          sql`update erp.outbox set ${sql.identifier(columna)} = ${valor} where id = ${id}`,
        ),
      );
      expect(r, columna).toMatch(/outbox/);
    }
    const [fila] = await filas(entidadId);
    expect(fila?.datos).toEqual({ precio: "59.90", precio_anterior: null });
  });

  it("solo valen las transiciones de estado válidas: lo enviado, reemplazado o fallido no vuelve", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    await tomarLote({ entidades: [entidadId] });
    await marcarEnviado(id);

    for (const destino of ["pendiente", "fallido", "reemplazado"]) {
      const r = await rechazo(
        obtenerDb().execute(sql`update erp.outbox set estado = ${destino} where id = ${id}`),
      );
      expect(r, destino).toMatch(/outbox/);
    }
  });

  it("el estado y la version tienen sus restricciones", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    expect(
      await rechazo(
        obtenerDb().execute(sql`update erp.outbox set estado = 'inventado' where id = ${id}`),
      ),
    ).toBe("outbox_estado_valido");
    expect(
      await rechazo(obtenerDb().execute(sql`update erp.outbox set intentos = -1 where id = ${id}`)),
    ).toBe("outbox_intentos_no_negativo");

    const [fila] = await filas(entidadId);
    const repetida = obtenerDb()
      .insert(outbox)
      .values({
        tipo: "precio",
        entidadId: entidadNueva(),
        version: fila?.version ?? "0",
        datos: precio(),
      });
    expect(await rechazo(repetida)).toBe("outbox_version_unico");
  });

  it("no se borra un evento pendiente, fallido ni enviado hace poco", async () => {
    const entidadId = entidadNueva();
    const { id } = await encolarPrecio(entidadId);
    expect(
      await rechazo(obtenerDb().execute(sql`delete from erp.outbox where id = ${id}`)),
    ).toMatch(/outbox/);

    await tomarLote({ entidades: [entidadId] });
    await marcarEnviado(id);
    expect(
      await rechazo(obtenerDb().execute(sql`delete from erp.outbox where id = ${id}`)),
    ).toMatch(/outbox/);
  });
});

describe("depurar (sección 4.5: lo enviado con más de 30 días)", () => {
  const diasAtras = (n: number) => new Date(Date.now() - n * 24 * 3600_000);

  async function insertar(
    estado: "pendiente" | "enviado" | "reemplazado" | "fallido",
    dias: number,
  ) {
    const entidadId = entidadNueva();
    const [fila] = await obtenerDb()
      .insert(outbox)
      .values({
        tipo: "precio",
        entidadId,
        datos: precio(),
        estado,
        createdAt: diasAtras(dias),
      })
      .returning({ id: outbox.id });
    return { entidadId, id: fila?.id ?? "" };
  }

  async function masNuevo(entidadId: string) {
    await obtenerDb()
      .insert(outbox)
      .values({ tipo: "precio", entidadId, datos: precio("10.00"), estado: "enviado" });
  }

  it("conserva el último evento de cada entidad aunque tenga más de 30 días (la instantánea)", async () => {
    const unico = await insertar("enviado", 60);
    await depurar({});
    expect(await filas(unico.entidadId)).toHaveLength(1);
  });

  it("borra lo enviado y lo reemplazado de hace más de 30 días, y nada más", async () => {
    const viejoEnviado = await insertar("enviado", 31);
    const viejoReemplazado = await insertar("reemplazado", 45);
    // Lo viejo se borra solo si la entidad tiene un evento más nuevo (el último se conserva).
    await masNuevo(viejoEnviado.entidadId);
    await masNuevo(viejoReemplazado.entidadId);
    const recienteEnviado = await insertar("enviado", 29);
    const viejoPendiente = await insertar("pendiente", 90);
    const viejoFallido = await insertar("fallido", 90);

    const borrados = await depurar({});
    expect(borrados).toBeGreaterThanOrEqual(2);

    expect(await filas(viejoEnviado.entidadId)).toHaveLength(1);
    expect(await filas(viejoReemplazado.entidadId)).toHaveLength(1);
    expect(await filas(recienteEnviado.entidadId)).toHaveLength(1);
    expect(await filas(viejoPendiente.entidadId)).toHaveLength(1);
    expect(await filas(viejoFallido.entidadId)).toHaveLength(1);
  });
});

describe("nivel de disponibilidad ya emitido (sección 4.6)", () => {
  it("un SKU sin nivel guardado devuelve null", async () => {
    const skuId = await crearSkuDePrueba(encargada.id);
    expect(await leerNivelWeb(skuId)).toBeNull();
  });

  it("guardar y volver a guardar deja solo el último nivel", async () => {
    const skuId = await crearSkuDePrueba(encargada.id);
    await obtenerDb().transaction((tx) => guardarNivelWeb(tx, skuId, "disponible"));
    expect(await leerNivelWeb(skuId)).toBe("disponible");
    await obtenerDb().transaction((tx) => guardarNivelWeb(tx, skuId, "ultimas"));
    expect(await leerNivelWeb(skuId)).toBe("ultimas");
  });

  it("si la transacción se revierte, el nivel no cambia (igual que el evento)", async () => {
    const skuId = await crearSkuDePrueba(encargada.id);
    await obtenerDb().transaction((tx) => guardarNivelWeb(tx, skuId, "disponible"));
    await expect(
      obtenerDb().transaction(async (tx) => {
        await guardarNivelWeb(tx, skuId, "agotado");
        throw new Error("se revierte");
      }),
    ).rejects.toThrow("se revierte");
    expect(await leerNivelWeb(skuId)).toBe("disponible");
  });

  it("rechaza un nivel que no existe", async () => {
    const skuId = await crearSkuDePrueba(encargada.id);
    const malo = obtenerDb()
      .insert(disponibilidadWebNivel)
      .values({ skuId, nivel: "poco" as never });
    expect(await rechazo(malo)).toBe("disponibilidad_web_nivel_valido");
  });
});

describe("columnas nuevas del catálogo y de Empresa (sección 12)", () => {
  it("un producto nuevo no se publica en la web (punto 2)", async () => {
    const skuId = await crearSkuDePrueba(encargada.id);
    const [fila] = await obtenerDb()
      .select({ publicado: producto.publicadoWeb })
      .from(producto)
      .where(sql`${producto.id} = (select producto_id from erp.sku where id = ${skuId})`);
    expect(fila?.publicado).toBe(false);
  });

  it("la unidad que cada tienda se guarda es 1 por defecto y no puede ser negativa", async () => {
    const [fila] = await obtenerDb()
      .select({ unidades: empresa.unidadesGuardadasWeb })
      .from(empresa);
    expect(fila?.unidades).toBe(1);

    const negativa = obtenerDb().transaction((tx) =>
      tx.execute(sql`update erp.empresa set unidades_guardadas_web = -1`),
    );
    expect(await rechazo(negativa)).toBe("empresa_unidades_guardadas_web_valida");
  });
});
