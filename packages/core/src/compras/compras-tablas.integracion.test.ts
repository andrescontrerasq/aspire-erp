// Proveedores, montos de liberación y candados de la base contra PostgreSQL
// (docs/modulos/compras.md, secciones 3, 5 y 12). Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  liberacionCompra,
  ordenCompra,
  politicaLiberacionCompra,
  proveedor,
  registroAuditoria,
} from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import {
  actorDemo,
  almacenDeLocal,
  codigoDe,
  crearSkuDePrueba,
  rucAlAzar,
} from "../pruebas/integracion";
import { crearOrden, enviarOrdenALiberacion, liberarOrden } from ".";
import { cambiarPoliticaLiberacion, obtenerPoliticaLiberacion } from "./servicio-politica";
import {
  cambiarEstadoProveedor,
  crearProveedor,
  editarProveedor,
  listarProveedores,
  obtenerProveedor,
} from "./servicio-proveedores";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let gerente: ActorConDatos;
let encargada: ActorConDatos;
let contador: ActorConDatos;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  gerente = await actorDemo("demo.gerente");
  encargada = await actorDemo("demo.encargada");
  contador = await actorDemo("demo.contador");
});

afterAll(async () => {
  await cerrarDb();
});

function datosProveedor(ruc = rucAlAzar()) {
  return {
    ruc,
    razonSocial: `Proveedor de prueba ${ruc}`,
    contacto: "Persona de prueba",
    telefono: "999 888 777",
    email: null,
    direccion: null,
  };
}

/** La restricción de PostgreSQL que rechazó la operación, buscando en las causas del error. */
async function restriccionDe(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    let actual: unknown = error;
    while (actual instanceof Error) {
      const nombre = (actual as { constraint_name?: string }).constraint_name;
      if (nombre) return nombre;
      // Un trigger de registro protegido o, antes que él, la falta de permiso de aspire_app
      // (ADR 0017): las dos barreras rechazan con el código 42501.
      if (
        /registro protegido/.test(actual.message) ||
        (actual as { code?: string }).code === "42501"
      ) {
        return "registro_protegido";
      }
      actual = actual.cause;
    }
    return String(error);
  }
}

describe("proveedores", () => {
  it("crea, edita, desactiva y reactiva, con auditoría sin datos personales", async () => {
    const datos = datosProveedor();
    const { id } = await crearProveedor(compras, datos, null);
    expect(await obtenerProveedor(compras, id)).toMatchObject({
      ruc: datos.ruc,
      contacto: "Persona de prueba",
      activo: true,
    });

    await editarProveedor(operaciones, id, { ...datos, telefono: "01 555 0000" }, null);
    expect((await obtenerProveedor(admin, id)).telefono).toBe("01 555 0000");

    await cambiarEstadoProveedor(admin, id, false, null);
    expect((await obtenerProveedor(admin, id)).activo).toBe(false);
    await cambiarEstadoProveedor(admin, id, true, null);
    expect((await listarProveedores(admin)).find((p) => p.id === id)?.activo).toBe(true);

    const registros = await obtenerDb()
      .select({
        accion: registroAuditoria.accion,
        antes: registroAuditoria.antes,
        despues: registroAuditoria.despues,
      })
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidad, "proveedor"), eq(registroAuditoria.entidadId, id)))
      .orderBy(registroAuditoria.fecha, registroAuditoria.id);
    expect(registros.map((r) => r.accion)).toEqual([
      "crear",
      "modificar",
      "desactivar",
      "reactivar",
    ]);
    const texto = JSON.stringify(registros);
    expect(texto).not.toContain("Persona de prueba");
    expect(texto).not.toContain("555 0000");
    expect(registros[1]?.despues).toMatchObject({ camposCambiados: ["telefono"] });
  });

  it("rechaza un RUC repetido, al crear y al editar", async () => {
    const primero = datosProveedor();
    const segundo = datosProveedor();
    await crearProveedor(admin, primero, null);
    const { id } = await crearProveedor(admin, segundo, null);
    expect(await codigoDe(crearProveedor(admin, primero, null))).toBe("RUC_REPETIDO");
    expect(await codigoDe(editarProveedor(admin, id, { ...segundo, ruc: primero.ruc }, null))).toBe(
      "RUC_REPETIDO",
    );
  });

  it("solo los ve y los cambia quien tiene proveedores.gestionar", async () => {
    for (const actor of [encargada, contador, gerente]) {
      expect(await codigoDe(listarProveedores(actor))).toBe("NO_AUTORIZADO");
      expect(await codigoDe(crearProveedor(actor, datosProveedor(), null))).toBe("NO_AUTORIZADO");
    }
  });

  it("la base rechaza un documento que no es un RUC de 11 dígitos", async () => {
    const insertar = obtenerDb()
      .insert(proveedor)
      .values({ numeroDocumento: "123", razonSocial: "Sin RUC" });
    expect(await restriccionDe(insertar)).toBe("proveedor_documento_segun_tipo");
  });
});

describe("montos de liberación", () => {
  it("el admin los cambia y queda en auditoría; después se restauran", async () => {
    const original = await obtenerPoliticaLiberacion(admin);
    try {
      await cambiarPoliticaLiberacion(
        admin,
        { limiteNivel1: "1500", limiteNivel2: "8000.50" },
        null,
      );
      expect(await obtenerPoliticaLiberacion(admin)).toEqual({
        limiteNivel1: "1500.00",
        limiteNivel2: "8000.50",
      });
      const [ultimo] = await obtenerDb()
        .select({ antes: registroAuditoria.antes, despues: registroAuditoria.despues })
        .from(registroAuditoria)
        .where(eq(registroAuditoria.entidad, "politica_liberacion_compra"))
        .orderBy(desc(registroAuditoria.fecha), desc(registroAuditoria.id))
        .limit(1);
      expect(ultimo).toEqual({
        antes: original,
        despues: { limiteNivel1: "1500.00", limiteNivel2: "8000.50" },
      });
    } finally {
      await cambiarPoliticaLiberacion(admin, original, null);
    }
    expect(await obtenerPoliticaLiberacion(admin)).toEqual(original);
  });

  // Va en este archivo, junto a la otra prueba que cambia los montos: los archivos corren en
  // paralelo y dos que los cambien a la vez se pisarían.
  it("un cambio de montos no altera una orden que ya está en liberación", async () => {
    const original = await obtenerPoliticaLiberacion(admin);
    const { id: proveedorId } = await crearProveedor(admin, datosProveedor(), null);
    // 50 × S/ 20.00 + IGV = S/ 1,180.00: dos liberaciones con los montos del seed.
    const datos = {
      proveedorId,
      almacenDestinoId: await almacenDeLocal("CEN"),
      fecha: "2026-11-14",
      conCreditoFiscal: true,
      observacion: "",
      lineas: [
        {
          skuId: await crearSkuDePrueba(admin.id),
          cantidad: 50,
          afectacionIgv: "10" as const,
          precio: { tipo: "valor_unitario" as const, monto: "20.00" },
        },
      ],
    };
    const { id: antes } = await crearOrden(compras, datos, null);
    expect(await enviarOrdenALiberacion(compras, antes, null)).toEqual({ nivelesRequeridos: 2 });
    try {
      await cambiarPoliticaLiberacion(
        admin,
        { limiteNivel1: "1500", limiteNivel2: "8000.50" },
        null,
      );
      // La que ya estaba en curso conserva sus dos niveles.
      expect(await liberarOrden(operaciones, antes, null)).toEqual({ nivel: 1, completa: false });
      // Una igual enviada después del cambio necesita solo una.
      const { id: despues } = await crearOrden(compras, datos, null);
      expect(await enviarOrdenALiberacion(compras, despues, null)).toEqual({
        nivelesRequeridos: 1,
      });
    } finally {
      await cambiarPoliticaLiberacion(admin, original, null);
    }
  });

  it("no los cambia nadie más, ni con montos inválidos", async () => {
    const cambio = { limiteNivel1: "2000.00", limiteNivel2: "9000.00" };
    for (const actor of [operaciones, compras, gerente]) {
      expect(await codigoDe(cambiarPoliticaLiberacion(actor, cambio, null))).toBe("NO_AUTORIZADO");
    }
    await expect(
      cambiarPoliticaLiberacion(admin, { limiteNivel1: "5000", limiteNivel2: "5000" }, null),
    ).rejects.toThrow();
  });

  it("la base solo admite los niveles 1 y 2", async () => {
    const insertar = obtenerDb()
      .insert(politicaLiberacionCompra)
      .values({ nivel: 3, montoHasta: "9000.00" });
    expect(await restriccionDe(insertar)).toBe("politica_liberacion_nivel");
  });
});

describe("candados de la base en las liberaciones", () => {
  /** Una orden por liberar con 3 niveles, creada por compras, insertada directo en la base. */
  async function ordenPorLiberar(): Promise<string> {
    const { id: proveedorId } = await crearProveedor(admin, datosProveedor(), null);
    const [orden] = await obtenerDb()
      .insert(ordenCompra)
      .values({
        proveedorId,
        almacenDestinoId: await almacenDeLocal("CEN"),
        fecha: "2026-11-14",
        estado: "por_liberar",
        nivelesRequeridos: 3,
        baseImponible: "5084.75",
        igv: "915.25",
        total: "6000.00",
        createdBy: compras.id,
      })
      .returning({ id: ordenCompra.id });
    if (!orden) throw new Error("No se pudo crear la orden de prueba.");
    return orden.id;
  }

  function liberar(ordenCompraId: string, nivel: number, usuarioId: string, ronda = 0) {
    return obtenerDb()
      .insert(liberacionCompra)
      .values({ ordenCompraId, ronda, nivel, decision: "liberada", usuarioId });
  }

  it("rechaza la liberación de quien creó la compra", async () => {
    const orden = await ordenPorLiberar();
    expect(await restriccionDe(liberar(orden, 1, compras.id))).toBe("liberacion_no_del_creador");
  });

  it("rechaza dos liberaciones de la misma persona y dos del mismo nivel", async () => {
    const orden = await ordenPorLiberar();
    await liberar(orden, 1, operaciones.id);
    expect(await restriccionDe(liberar(orden, 2, operaciones.id))).toBe("liberacion_orden_usuario");
    expect(await restriccionDe(liberar(orden, 1, admin.id))).toBe("liberacion_orden_nivel");
    await liberar(orden, 2, admin.id);
    await liberar(orden, 3, gerente.id);
  });

  it("al subir la ronda, las liberaciones anteriores quedan y se puede liberar de nuevo", async () => {
    const orden = await ordenPorLiberar();
    await liberar(orden, 1, operaciones.id);
    await obtenerDb().update(ordenCompra).set({ ronda: 1 }).where(eq(ordenCompra.id, orden));

    expect(await restriccionDe(liberar(orden, 1, admin.id, 0))).toBe("liberacion_ronda_vigente");
    await liberar(orden, 1, operaciones.id, 1);
    const filas = await obtenerDb()
      .select({ ronda: liberacionCompra.ronda })
      .from(liberacionCompra)
      .where(eq(liberacionCompra.ordenCompraId, orden))
      .orderBy(liberacionCompra.ronda);
    expect(filas.map((f) => f.ronda)).toEqual([0, 1]);
  });

  it("una liberación no se edita ni se borra, y un rechazo exige motivo", async () => {
    const orden = await ordenPorLiberar();
    await liberar(orden, 1, operaciones.id);
    const db = obtenerDb();
    expect(
      await restriccionDe(
        db
          .update(liberacionCompra)
          .set({ nivel: 2 })
          .where(eq(liberacionCompra.ordenCompraId, orden)),
      ),
    ).toBe("registro_protegido");
    expect(
      await restriccionDe(
        db.delete(liberacionCompra).where(eq(liberacionCompra.ordenCompraId, orden)),
      ),
    ).toBe("registro_protegido");
    expect(
      await restriccionDe(
        db.insert(liberacionCompra).values({
          ordenCompraId: orden,
          nivel: 2,
          decision: "rechazada",
          motivo: "  ",
          usuarioId: admin.id,
        }),
      ),
    ).toBe("liberacion_rechazo_con_motivo");
  });
});
