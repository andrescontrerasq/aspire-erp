// CRM contra el PostgreSQL local (docs/modulos/crm.md, CR-26, CR-31, CR-32 y CR-35 a CR-40).
// Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import { cliente, clienteContacto, crmParametro, registroAuditoria } from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import { crearCliente, editarCliente } from "../clientes/servicio-ficha";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import { PARAMETROS_CRM_POR_DEFECTO } from "./reglas";
import {
  guardarParametrosCrm,
  leerClienteCrmEnCaja,
  leerFichaComercial,
  leerParametrosCrm,
  listarParaContactar,
  registrarContacto,
  resumenSegmentos,
} from "./servicio-crm";

const DIA_MS = 24 * 60 * 60 * 1000;
const dentroDe = (dias: number) => new Date(Date.now() + dias * DIA_MS);
const dni = () => String(10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999)).slice(0, 8);

let admin: ActorConDatos;
let encargadaTda2: ActorConDatos;
let encargadaTda1: ActorConDatos;
let vendedora: ActorConDatos;
let tienda2: string;
let tokenCaja: string;
/** 3 compras, marketing y celular. */
let ana: string;
/** 3 compras, sin marketing. */
let beto: string;
/** 3 compras, marketing y teléfono fijo. */
let carla: string;
/** 3 compras, marketing y celular: pedirá no recibir mensajes. */
let dora: string;

async function clienteConCompras(
  nombre: string,
  telefono: string,
  marketing: boolean,
  token: string,
  skuId: string,
): Promise<string> {
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni(),
    nombre,
    telefono,
    email: null,
    direccion: null,
    aceptaMarketing: marketing,
  });
  for (let i = 0; i < 3; i++) {
    await registrarVenta(
      vendedora,
      token,
      ventaSimple(skuId, 1, "50.00", { clienteId: c.id }),
      null,
    );
  }
  return c.id;
}

beforeAll(async () => {
  const ctx = await prepararPos("it.crm");
  admin = ctx.admin;
  encargadaTda2 = ctx.encargada1;
  vendedora = ctx.vendedora;
  tienda2 = ctx.tienda2;
  const id = await prepararUsuarioDePrueba({
    nombre: "IT CRM encargada TDA1",
    usuario: "it.crm.encargada.tda1",
    rol: "encargada",
    locales: [],
    localesPorCodigo: ["TDA1"],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const actor = await obtenerActor(id);
  if (!actor) throw new Error("No se creó la encargada de TDA1.");
  encargadaTda1 = actor;

  const { token } = await cajaLista();
  tokenCaja = token;
  const skuId = await skuConStock({ precio: "50.00", stock: 20, costo: "20" });
  ana = await clienteConCompras("ANA LUCIA PRUEBA CRM", "987 654 321", true, token, skuId);
  beto = await clienteConCompras("BETO PRUEBA CRM", "987 111 222", false, token, skuId);
  carla = await clienteConCompras("CARLA PRUEBA CRM", "01 4567890", true, token, skuId);
  dora = await clienteConCompras("DORA PRUEBA CRM", "987 333 444", true, token, skuId);
});

describe("ficha comercial (sección 3; CR-36 a CR-39)", () => {
  it("admin ve indicadores, segmento y margen", async () => {
    const f = await leerFichaComercial(admin, ana);
    expect(f.indicadores.numeroCompras).toBe(3);
    expect(f.indicadores.totalComprado).toBe("150.00");
    expect(f.indicadores.ticketPromedio).toBe("50.00");
    expect(f.indicadores.localPrincipal).toBe(tienda2);
    expect(f.indicadores.canalPrincipal).toBe("tienda");
    expect(f.segmento).toBe("nuevo");
    expect(f.margen?.costo).toBe("60.00");
    expect(f.margen?.ventaNeta).toBe("127.11");
    expect(f.contactos).toEqual([]);
    // Con 3 compras hoy, a los 120 días está en riesgo.
    expect((await leerFichaComercial(admin, ana, dentroDe(120))).segmento).toBe("en_riesgo");
  });

  it("CR-38: ventas_online ve los indicadores sin margen", async () => {
    const f = await leerFichaComercial(await actorDemo("demo.ventas_online"), ana);
    expect(f.margen).toBeNull();
    expect(f.indicadores.numeroCompras).toBe(3);
  });

  it("CR-36: la encargada de otra tienda no ve la ficha comercial", async () => {
    expect(await codigoDe(leerFichaComercial(encargadaTda1, ana))).toBe("NO_AUTORIZADO");
    const f = await leerFichaComercial(encargadaTda2, ana);
    expect(f.margen).toBeNull();
  });

  it("CR-39: la vendedora en caja ve el segmento y los hábitos, nada más", async () => {
    const r = await leerClienteCrmEnCaja(vendedora, tokenCaja, ana);
    expect(Object.keys(r ?? {}).sort()).toEqual(["habitos", "segmento"]);
    expect(r?.segmento).toBe("nuevo");
    // ventas_online no ve el CRM en una caja: la caja sigue sin él.
    expect(
      await leerClienteCrmEnCaja(await actorDemo("demo.ventas_online"), tokenCaja, ana),
    ).toBeNull();
  });

  it("CR-40: contador y operaciones no entran", async () => {
    for (const u of ["demo.contador", "demo.operaciones"]) {
      const a = await actorDemo(u);
      expect(await codigoDe(leerFichaComercial(a, ana))).toBe("NO_AUTORIZADO");
      expect(await codigoDe(listarParaContactar(a))).toBe("NO_AUTORIZADO");
      expect(await codigoDe(resumenSegmentos(a))).toBe("NO_AUTORIZADO");
    }
  });
});

describe("lista para contactar (sección 4)", () => {
  const ids = (l: Awaited<ReturnType<typeof listarParaContactar>>) =>
    l.filas.map((f) => f.clienteId);

  it("CR-26, CR-27 y CR-29: con marketing y celular; el fijo solo si se pide", async () => {
    const l = await listarParaContactar(admin, { segmentos: ["en_riesgo"] }, dentroDe(120));
    const filaAna = l.filas.find((f) => f.clienteId === ana);
    expect(filaAna?.enlaceWhatsapp?.startsWith("https://wa.me/51987654321?text=Hola%20Ana")).toBe(
      true,
    );
    expect(filaAna?.segmento).toBe("en_riesgo");
    expect(ids(l)).not.toContain(beto);
    expect(ids(l)).not.toContain(carla);
    const conFijo = await listarParaContactar(
      admin,
      { segmentos: ["en_riesgo"], incluirSinWhatsapp: true },
      dentroDe(120),
    );
    expect(conFijo.filas.find((f) => f.clienteId === carla)?.enlaceWhatsapp).toBeNull();
  });

  it("CR-35: la encargada ve solo los clientes de su tienda", async () => {
    const tda2 = await listarParaContactar(encargadaTda2, {}, dentroDe(120));
    expect(ids(tda2)).toContain(ana);
    const tda1 = await listarParaContactar(encargadaTda1, {}, dentroDe(120));
    expect(ids(tda1)).not.toContain(ana);
  });

  it("CR-37: el gerente no ve la lista con teléfonos, pero sí el resumen", async () => {
    const gerente = await actorDemo("demo.gerente");
    expect(await codigoDe(listarParaContactar(gerente))).toBe("NO_AUTORIZADO");
    const r = await resumenSegmentos(gerente);
    const suma = Object.values(r.porSegmento).reduce((s, v) => s + v.clientes, 0);
    expect(suma).toBe(r.total);
  });

  it("CR-30: contactado hoy sale de la lista durante la pausa", async () => {
    await registrarContacto(encargadaTda2, {
      clienteId: ana,
      resultado: "respondio",
      nota: "Pidió fotos de polos",
      localId: tienda2,
    });
    const conPausa = await listarParaContactar(admin, { segmentos: ["nuevo"] });
    expect(ids(conPausa)).not.toContain(ana);
    const sinPausa = await listarParaContactar(admin, { segmentos: ["nuevo"], pausaDias: 0 });
    expect(ids(sinPausa)).toContain(ana);
    const f = await leerFichaComercial(admin, ana);
    expect(f.contactos?.[0]).toMatchObject({
      segmento: "nuevo",
      resultado: "respondio",
      nota: "Pidió fotos de polos",
    });
  });

  it("CR-31: «pidió no recibir mensajes» retira el marketing y queda en la auditoría", async () => {
    await registrarContacto(admin, { clienteId: dora, resultado: "no_contactar" });
    const db = obtenerDb();
    const [fila] = await db
      .select({ acepta: cliente.aceptaMarketing, en: cliente.consentimientoEn })
      .from(cliente)
      .where(eq(cliente.id, dora));
    expect(fila).toEqual({ acepta: false, en: null });
    const [auditoria] = await db
      .select({ despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidad, "cliente"), eq(registroAuditoria.entidadId, dora)))
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    expect(auditoria?.despues).toMatchObject({ consentimiento: "marketing_retirado" });
    const l = await listarParaContactar(admin, { pausaDias: 0 });
    expect(ids(l)).not.toContain(dora);
  });

  it("CR-32: «número equivocado» marca la ficha hasta que cambie el teléfono", async () => {
    await registrarContacto(admin, { clienteId: carla, resultado: "numero_equivocado" });
    expect((await leerFichaComercial(admin, carla)).telefonoARevisar).toBe(true);
    const l = await listarParaContactar(admin, { pausaDias: 0, incluirSinWhatsapp: true });
    expect(ids(l)).not.toContain(carla);
    await editarCliente(admin, carla, { telefono: "987 555 666" });
    expect((await leerFichaComercial(admin, carla)).telefonoARevisar).toBe(false);
  });

  it("CR-33 y la encargada de otra tienda no registra contactos de esta", async () => {
    expect(
      await codigoDe(
        registrarContacto(admin, { clienteId: ana, resultado: "escrito", nota: "a".repeat(301) }),
      ),
    ).toBe("CRM_NOTA_LARGA");
    expect(
      await codigoDe(registrarContacto(encargadaTda1, { clienteId: ana, resultado: "escrito" })),
    ).toBe("NO_AUTORIZADO");
  });

  it("un contacto no se edita ni se borra", async () => {
    const db = obtenerDb();
    await expect(
      db
        .update(clienteContacto)
        .set({ nota: "cambiada" })
        .where(eq(clienteContacto.clienteId, ana)),
    ).rejects.toThrow();
    await expect(
      db.delete(clienteContacto).where(eq(clienteContacto.clienteId, ana)),
    ).rejects.toThrow();
  });
});

describe("parámetros (reglas 17 y 18)", () => {
  it("solo admin; el cambio cierra el vigente y deja historial", async () => {
    expect(await codigoDe(guardarParametrosCrm(encargadaTda2, PARAMETROS_CRM_POR_DEFECTO))).toBe(
      "NO_AUTORIZADO",
    );
    expect(
      await codigoDe(
        guardarParametrosCrm(admin, { ...PARAMETROS_CRM_POR_DEFECTO, nuevoDias: 120 }),
      ),
    ).toBe("CRM_PARAMETROS_INVALIDOS");

    await guardarParametrosCrm(admin, { ...PARAMETROS_CRM_POR_DEFECTO, nuevoDias: 89 });
    const antes = await leerParametrosCrm(admin);
    expect(antes.vigente.nuevoDias).toBe(89);
    // A los 70 días de comprar, con «nuevo» de 89 días, Beto sigue siendo nuevo.
    expect((await leerFichaComercial(admin, beto, dentroDe(70))).segmento).toBe("nuevo");

    // Vuelve a los valores de la spec para no afectar otras pruebas.
    await guardarParametrosCrm(admin, PARAMETROS_CRM_POR_DEFECTO);
    const despues = await leerParametrosCrm(admin);
    expect(despues.vigente).toEqual(PARAMETROS_CRM_POR_DEFECTO);
    expect(despues.historial.filter((h) => h.vigenteHasta === null)).toHaveLength(1);
    expect(despues.historial.length).toBeGreaterThanOrEqual(2);

    // El cerrado no se reabre ni se edita.
    const db = obtenerDb();
    await expect(
      db.update(crmParametro).set({ nuevoDias: 10 }).where(eq(crmParametro.nuevoDias, 89)),
    ).rejects.toThrow();
  });
});
