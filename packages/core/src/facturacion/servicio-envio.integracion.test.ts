// Envío de comprobantes a Nubefact contra PostgreSQL (docs/modulos/facturacion.md, secciones 5 y 6
// y la revisión del 2026-11-27; entrega D2). El proveedor es el doble programable de
// `pruebas/proveedor`: estas pruebas nunca llaman a Nubefact. Se corren con `pnpm test:integracion`.
//
// `procesarComprobante` es la única entrada: la usan el cobro en caja (tope de 5 s), el worker y el
// reintento manual. Decide qué hacer según el estado del comprobante (emitir, consultar, dar de
// baja o consultar la baja), guarda el resultado y cada intento en `envio_sunat`, y devuelve el
// siguiente paso para quien lo llamó (el worker reprograma con esa espera).
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  cliente,
  comprobante,
  comprobanteLinea,
  envioSunat,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { rucAlAzar } from "../pruebas/integracion";
import { cajaLista, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import {
  baja,
  crearProveedorDePrueba,
  falla,
  qrAjeno,
  sunat,
  type ProveedorDePrueba,
} from "../pruebas/proveedor";
import { anularVenta } from "../ventas/servicio-anulacion";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import type { DocumentoNubefact } from "./documento";
import { INTENTOS_MAXIMOS } from "./respuesta";
import { listarPorConciliar, procesarComprobante } from "./servicio-envio";

const db = () => obtenerDb();
let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let caja: { cajaId: string; token: string };
let skuId: string;

beforeAll(async () => {
  ({ admin, encargada1, vendedora } = await prepararPos("it.fact"));
  caja = await cajaLista();
  skuId = await skuConStock({ precio: "59.90", stock: 500, costo: "20" });
});

afterAll(async () => {
  await cerrarDb();
});

/** Boleta VARIOS de 3 × S/ 59.90 = S/ 179.70, recién cobrada (pendiente). */
async function boleta(extra: Parameters<typeof ventaSimple>[3] = {}) {
  return registrarVenta(vendedora, caja.token, ventaSimple(skuId, 3, "179.70", extra), null);
}

async function comprobanteDe(id: string) {
  const [fila] = await db().select().from(comprobante).where(eq(comprobante.id, id));
  if (!fila) throw new Error(`No existe el comprobante ${id}.`);
  return fila;
}

async function intentosDe(id: string) {
  return db()
    .select()
    .from(envioSunat)
    .where(eq(envioSunat.comprobanteId, id))
    .orderBy(asc(envioSunat.createdAt), asc(envioSunat.id));
}

const worker = (p: ProveedorDePrueba) => ({ proveedor: p.proveedor, origen: "worker" as const });
const enCaja = (p: ProveedorDePrueba) => ({
  proveedor: p.proveedor,
  origen: "caja" as const,
  timeoutMs: 5_000,
});
const aMano = (p: ProveedorDePrueba) => ({
  proveedor: p.proveedor,
  origen: "manual" as const,
  solicitadoPor: admin.id,
});

const emisiones = (p: ProveedorDePrueba) => p.llamadas.filter((l) => l.operacion === "emitir");

describe("emitir", () => {
  it("una boleta aceptada guarda estado, hash, QR y enlaces, y deja su intento", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    const r = await procesarComprobante(v.comprobanteId, enCaja(p));

    expect(r.estado).toBe("aceptado");
    expect(r.siguiente).toEqual({ tipo: "nada" });
    expect(r.hash).toMatch(/^hash-2-/);
    expect(r.qrCadena).toContain(`| 03 | ${v.serie} |`);
    // La caja pasa su tope de 5 s al proveedor.
    expect(p.llamadas[0]?.opciones?.timeoutMs).toBe(5_000);

    const c = await comprobanteDe(v.comprobanteId);
    expect(c).toMatchObject({
      estadoSunat: "aceptado",
      codigoRespuesta: "0",
      hash: r.hash,
      qrCadena: r.qrCadena,
    });
    expect(c.enlaceXml).toMatch(/\.xml$/);
    expect(c.enlaceCdr).toMatch(/\.cdr$/);
    expect(c.enlacePdf).toMatch(/\.pdf$/);

    const intentos = await intentosDe(v.comprobanteId);
    expect(intentos).toHaveLength(1);
    expect(intentos[0]).toMatchObject({
      operacion: "emitir",
      origen: "caja",
      intento: 1,
      exito: true,
      codigoRespuesta: "0",
      siguiente: "nada",
      createdBy: null,
    });
    expect(intentos[0]?.duracionMs).toBeGreaterThanOrEqual(0);
  });

  it("transcribe lo guardado: serie, número, fecha de Lima, VARIOS y montos del comprobante", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    await procesarComprobante(v.comprobanteId, worker(p));
    const doc = emisiones(p)[0]?.cuerpo as DocumentoNubefact;
    const c = await comprobanteDe(v.comprobanteId);
    const [aaaa, mm, dd] = c.fechaEmision.split("-");
    expect(doc).toMatchObject({
      tipo_de_comprobante: 2,
      serie: v.serie,
      numero: v.correlativo,
      fecha_de_emision: `${dd ?? ""}-${mm ?? ""}-${aaaa ?? ""}`,
      cliente_tipo_de_documento: "-",
      cliente_denominacion: "VARIOS",
      total_gravada: "152.29",
      total_igv: "27.41",
      total: "179.70",
      cliente_email: "",
      enviar_automaticamente_al_cliente: false,
    });
    expect(doc.items).toHaveLength(1);
  });

  it("una factura va con el RUC y la dirección de la empresa", async () => {
    const p = crearProveedorDePrueba();
    const ruc = rucAlAzar();
    const [empresa] = await db()
      .insert(cliente)
      .values({
        tipoDocumento: "6",
        numeroDocumento: ruc,
        nombre: "Club Facturación IT SAC",
        direccion: "Av. Prueba 789, Lima",
        createdBy: vendedora.id,
      })
      .returning({ id: cliente.id });
    const v = await boleta({ clienteId: empresa?.id ?? null, tipoComprobante: "01" });
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r.estado).toBe("aceptado");
    expect(emisiones(p)[0]?.cuerpo).toMatchObject({
      tipo_de_comprobante: 1,
      cliente_tipo_de_documento: "6",
      cliente_numero_de_documento: ruc,
      cliente_direccion: "Av. Prueba 789, Lima",
    });
  });

  it("una nota de crédito lleva el documento que modifica y su motivo", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    await procesarComprobante(v.comprobanteId, worker(p));
    const lineasVenta = await db()
      .select({ id: ventaLinea.id })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, v.ventaId));
    const dev = await registrarDevolucion(
      encargada1,
      caja.token,
      {
        ventaId: v.ventaId,
        lineas: [{ ventaLineaId: lineasVenta[0]?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    const r = await procesarComprobante(dev.notaCreditoId, worker(p));
    expect(r.estado).toBe("aceptado");
    expect(emisiones(p)[1]?.cuerpo).toMatchObject({
      tipo_de_comprobante: 3,
      total: "59.90",
      documento_que_se_modifica_tipo: 2,
      documento_que_se_modifica_serie: v.serie,
      documento_que_se_modifica_numero: v.correlativo,
      tipo_de_nota_de_credito: 7,
    });
  });

  it("observado: aceptado con nota de SUNAT; queda observado y terminado", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("observado"));
    const v = await boleta();
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({ estado: "observado", siguiente: { tipo: "nada" } });
    expect((await comprobanteDe(v.comprobanteId)).descripcionRespuesta).toContain("Observación");
  });

  it("rechazado con 2010 (emisor no activo): queda rechazado y pausa la cola (revisión 2026-12-23)", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("rechazado_cuenta"));
    const v = await boleta();
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "rechazado",
      siguiente: { tipo: "detenido", motivo: "pausar_cola" },
    });
    expect((await comprobanteDe(v.comprobanteId)).codigoRespuesta).toBe("2010");
  });

  it("rechazado: terminal; volver a procesarlo no llama a Nubefact", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("rechazado"));
    const v = await boleta();
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({ estado: "rechazado", siguiente: { tipo: "nada" } });
    expect((await comprobanteDe(v.comprobanteId)).codigoRespuesta).toBe("2017");

    const otra = await procesarComprobante(v.comprobanteId, worker(p));
    expect(otra).toMatchObject({ estado: "rechazado", siguiente: { tipo: "nada" } });
    expect(p.llamadas).toHaveLength(1);
  });

  it("SUNAT aún no responde: queda enviado y se consulta después", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("enviado"));
    const v = await boleta();
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "enviado",
      siguiente: { tipo: "consultar", esperaMs: 30_000 },
    });

    // La siguiente vez consulta (no vuelve a emitir) y toma el estado.
    const r2 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r2).toMatchObject({ estado: "aceptado", siguiente: { tipo: "nada" } });
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir", "consultar"]);
    const intentos = await intentosDe(v.comprobanteId);
    expect(intentos.map((i) => [i.operacion, i.intento, i.siguiente])).toEqual([
      ["emitir", 1, "consultar"],
      ["consultar", 1, "nada"],
    ]);
  });
});

describe("fallos y reintentos", () => {
  it("timeout y red: sigue pendiente y reintenta con espera creciente", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", falla({ tipo: "timeout" }), falla({ tipo: "red" }));
    const v = await boleta();
    const r1 = await procesarComprobante(v.comprobanteId, enCaja(p));
    expect(r1).toMatchObject({
      estado: "pendiente",
      hash: null,
      qrCadena: null,
      siguiente: { tipo: "reintentar", esperaMs: 30_000 },
    });
    const r2 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r2.siguiente).toEqual({ tipo: "reintentar", esperaMs: 60_000 });
    const r3 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r3.estado).toBe("aceptado");

    const intentos = await intentosDe(v.comprobanteId);
    expect(intentos.map((i) => [i.origen, i.intento, i.exito, i.codigoRespuesta])).toEqual([
      ["caja", 1, false, "timeout"],
      ["worker", 2, false, "red"],
      ["worker", 3, true, "0"],
    ]);
    // El mensaje guardado es el del proveedor (sin token ni ruta, ya lo limpia el adaptador).
    expect(intentos[0]?.mensaje).toBe("Fallo simulado: timeout.");
  });

  it(`tras ${String(INTENTOS_MAXIMOS)} intentos fallidos se detiene y ya no llama`, async () => {
    const p = crearProveedorDePrueba();
    p.programar(
      "emitir",
      ...Array.from({ length: INTENTOS_MAXIMOS }, () => falla({ tipo: "http", estado: 500 })),
    );
    const v = await boleta();
    let ultimo;
    for (let i = 0; i < INTENTOS_MAXIMOS; i++) {
      ultimo = await procesarComprobante(v.comprobanteId, worker(p));
    }
    expect(ultimo).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "detenido", motivo: "intentos_agotados" },
    });
    expect(emisiones(p)).toHaveLength(INTENTOS_MAXIMOS);

    const otra = await procesarComprobante(v.comprobanteId, worker(p));
    expect(otra.siguiente).toEqual({ tipo: "detenido", motivo: "intentos_agotados" });
    expect(emisiones(p)).toHaveLength(INTENTOS_MAXIMOS);

    // El reintento manual (admin o contador) sí lo intenta una vez más.
    const manual = await procesarComprobante(v.comprobanteId, aMano(p));
    expect(manual.estado).toBe("aceptado");
    const ultimoIntento = (await intentosDe(v.comprobanteId)).at(-1);
    expect(ultimoIntento).toMatchObject({ origen: "manual", createdBy: admin.id });
  });

  it.each([
    [{ tipo: "nubefact", codigo: 20 } as const, "corregir"],
    [{ tipo: "nubefact", codigo: 21 } as const, "corregir"],
    [{ tipo: "http", estado: 400 } as const, "corregir"],
    [{ tipo: "nubefact", codigo: 22 } as const, "fuera_de_plazo"],
    [{ tipo: "nubefact", codigo: 10 } as const, "pausar_cola"],
    [{ tipo: "nubefact", codigo: 51 } as const, "pausar_cola"],
    [{ tipo: "http", estado: 401 } as const, "pausar_cola"],
  ])("%o se detiene con motivo %s y el worker no lo repite", async (fallo, motivo) => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", falla(fallo));
    const v = await boleta();
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({ estado: "pendiente", siguiente: { tipo: "detenido", motivo } });
    expect((await intentosDe(v.comprobanteId))[0]).toMatchObject({
      exito: false,
      siguiente: motivo,
    });

    const otra = await procesarComprobante(v.comprobanteId, worker(p));
    expect(otra.siguiente).toEqual({ tipo: "detenido", motivo });
    expect(emisiones(p)).toHaveLength(1);
  });

  it("23 «ya existe» y es nuestro documento: consulta y toma su estado", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    // Nubefact lo recibió, pero la respuesta se perdió: el reintento recibe el 23.
    p.programar("emitir", falla({ tipo: "timeout" }));
    await procesarComprobante(v.comprobanteId, enCaja(p));
    const enviado = p.llamadas[0]?.cuerpo as DocumentoNubefact;
    p.yaEmitido(enviado);

    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r.estado).toBe("aceptado");
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir", "emitir", "consultar"]);
    const intentos = await intentosDe(v.comprobanteId);
    expect(intentos.map((i) => [i.operacion, i.exito, i.codigoRespuesta])).toEqual([
      ["emitir", false, "timeout"],
      ["emitir", false, "23"],
      ["consultar", true, "0"],
    ]);
  });

  it("23 con otro documento (el correlativo ya se usó): queda pendiente y nunca aceptado", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    const nuestro = await comprobanteDe(v.comprobanteId);
    // Otro documento con el mismo número, de otro monto.
    p.yaEmitido({
      tipo_de_comprobante: 2,
      serie: nuestro.serie,
      numero: nuestro.correlativo,
    } as DocumentoNubefact);
    p.programar(
      "consultar",
      qrAjeno(
        `20000000001 | 03 | ${nuestro.serie} | ${String(nuestro.correlativo)} | 1.53 | 10.00 | 01-01-2026 | - | 00000000 | otro`,
      ),
    );
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "pendiente",
      hash: null,
      siguiente: { tipo: "detenido", motivo: "correlativo_usado" },
    });
    const c = await comprobanteDe(v.comprobanteId);
    expect(c.hash).toBeNull();
    expect((await intentosDe(v.comprobanteId)).at(-1)).toMatchObject({
      operacion: "consultar",
      exito: false,
      siguiente: "correlativo_usado",
    });
  });

  it("un comprobante que no cuadra no se envía: se detiene para corregir el código", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    // Defecto de montos simulado: una línea de más que descuadra la cabecera.
    const [linea] = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, v.comprobanteId));
    if (!linea) throw new Error("Sin línea.");
    await db()
      .insert(comprobanteLinea)
      .values({ ...linea, id: undefined, createdAt: undefined });

    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "detenido", motivo: "corregir" },
    });
    expect(p.llamadas).toHaveLength(0);
    expect((await intentosDe(v.comprobanteId))[0]).toMatchObject({
      operacion: "emitir",
      exito: false,
      codigoRespuesta: "CUADRE_INVALIDO",
      siguiente: "corregir",
    });
  });

  it("el reintento manual exige quién lo pidió", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    await expect(
      procesarComprobante(v.comprobanteId, { proveedor: p.proveedor, origen: "manual" }),
    ).rejects.toMatchObject({ codigo: "SOLICITANTE_REQUERIDO" });
    expect(p.llamadas).toHaveLength(0);
  });
});

describe("dos procesos a la vez", () => {
  it("la caja y el worker con el mismo comprobante: uno emite y el otro queda ocupado", async () => {
    const p = crearProveedorDePrueba();
    p.retrasoMs = 300;
    const v = await boleta();
    const [a, b] = await Promise.all([
      procesarComprobante(v.comprobanteId, enCaja(p)),
      procesarComprobante(v.comprobanteId, worker(p)),
    ]);
    const tipos = [a.siguiente.tipo, b.siguiente.tipo].sort();
    expect(tipos).toEqual(["nada", "ocupado"]);
    expect(emisiones(p)).toHaveLength(1);
    expect(await intentosDe(v.comprobanteId)).toHaveLength(1);
    expect((await comprobanteDe(v.comprobanteId)).estadoSunat).toBe("aceptado");
  });
});

describe("baja de una venta anulada", () => {
  async function anulada(motivo = "Cobro duplicado") {
    const v = await boleta();
    await anularVenta(
      vendedora,
      caja.token,
      { ventaId: v.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo },
      null,
    );
    return v;
  }

  it("aceptada: da de baja con el motivo de la anulación y guarda el ticket", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    expect((await procesarComprobante(v.comprobanteId, worker(p))).estado).toBe("aceptado");
    await anularVenta(
      vendedora,
      caja.token,
      { ventaId: v.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "Cobro duplicado" },
      null,
    );
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({ estado: "de_baja", siguiente: { tipo: "nada" } });
    expect(p.llamadas.at(-1)?.cuerpo).toMatchObject({
      operacion: "generar_anulacion",
      serie: v.serie,
      numero: v.correlativo,
      motivo: "Cobro duplicado",
    });
    const c = await comprobanteDe(v.comprobanteId);
    expect(c.ticketBaja).toMatch(/^\d+$/);
    expect(c.hash).not.toBeNull();
    expect((await intentosDe(v.comprobanteId)).at(-1)).toMatchObject({
      operacion: "baja",
      exito: true,
      siguiente: "nada",
    });
  });

  it("anulada con el comprobante pendiente: se emite primero y después se da de baja", async () => {
    const p = crearProveedorDePrueba();
    const v = await anulada();
    const r1 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r1).toMatchObject({ estado: "aceptado", siguiente: { tipo: "dar_de_baja" } });
    const r2 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r2.estado).toBe("de_baja");
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir", "anular"]);
  });

  it("SUNAT procesa la baja después: se guarda el ticket y se consulta", async () => {
    const p = crearProveedorDePrueba();
    const v = await anulada();
    await procesarComprobante(v.comprobanteId, worker(p));
    p.programar("anular", baja("en_proceso"));
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "aceptado",
      siguiente: { tipo: "consultar_baja", esperaMs: 30_000 },
    });
    const ticket = (await comprobanteDe(v.comprobanteId)).ticketBaja;
    expect(ticket).not.toBeNull();

    const r2 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r2.estado).toBe("de_baja");
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir", "anular", "consultarAnulacion"]);
    expect((await comprobanteDe(v.comprobanteId)).ticketBaja).toBe(ticket);
  });

  it("baja rechazada: el comprobante sigue aceptado y se detiene con alerta", async () => {
    const p = crearProveedorDePrueba();
    const v = await anulada();
    await procesarComprobante(v.comprobanteId, worker(p));
    p.programar("anular", baja("rechazada"));
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "aceptado",
      siguiente: { tipo: "detenido", motivo: "baja_rechazada" },
    });
    const otra = await procesarComprobante(v.comprobanteId, worker(p));
    expect(otra.siguiente).toEqual({ tipo: "detenido", motivo: "baja_rechazada" });
    expect(p.llamadas.filter((l) => l.operacion === "anular")).toHaveLength(1);
  });

  // Revisión 2026-12-23 (pasada contra la demo, casos 4 y 5).
  it("caso 4: Nubefact responde 21 «ya fue anulado»: se consulta la baja y queda de baja", async () => {
    const p = crearProveedorDePrueba();
    const v = await anulada();
    await procesarComprobante(v.comprobanteId, worker(p));
    p.yaAnulado({ tipo_de_comprobante: 2, serie: v.serie, numero: v.correlativo });
    p.programar(
      "anular",
      falla({
        tipo: "nubefact",
        codigo: 21,
        detalle: "Voided document lines invoice Este documento ya fue anulado",
      }),
    );
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({ estado: "de_baja", siguiente: { tipo: "nada" } });
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir", "anular", "consultarAnulacion"]);
    expect((await comprobanteDe(v.comprobanteId)).ticketBaja).toMatch(/^\d+$/);
    expect((await intentosDe(v.comprobanteId)).slice(-2)).toMatchObject([
      { operacion: "baja", exito: false, codigoRespuesta: "21", siguiente: "consultar_baja" },
      { operacion: "consultar_baja", exito: true, siguiente: "nada" },
    ]);
  });

  it("caso 5: otro 21 al dar de baja sigue detenido para corregir", async () => {
    const p = crearProveedorDePrueba();
    const v = await anulada();
    await procesarComprobante(v.comprobanteId, worker(p));
    p.programar(
      "anular",
      falla({
        tipo: "nubefact",
        codigo: 21,
        detalle: "Serie No puedes emitir comprobantes con esta serie'",
      }),
    );
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({
      estado: "aceptado",
      siguiente: { tipo: "detenido", motivo: "corregir" },
    });
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir", "anular"]);
  });

  it("una boleta rechazada no se da de baja: no hay nada en SUNAT", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("rechazado"));
    const v = await anulada();
    const r = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r).toMatchObject({ estado: "rechazado", siguiente: { tipo: "nada" } });
    const r2 = await procesarComprobante(v.comprobanteId, worker(p));
    expect(r2.siguiente).toEqual({ tipo: "nada" });
    expect(p.llamadas.map((l) => l.operacion)).toEqual(["emitir"]);
  });
});

// Casos RB-02 a RB-05 (2026-12-30): SUNAT responde por las boletas con el resumen diario.
describe("boletas que esperan el resumen diario", () => {
  const HORA = 3_600_000;
  const horasDespues = (desde: Date, horas: number) => new Date(desde.getTime() + horas * HORA);
  const enviados = (n: number) => Array.from({ length: n }, () => sunat("enviado"));

  /** Emite y consulta 20 veces sin respuesta de SUNAT. */
  async function sinRespuesta(p: ProveedorDePrueba, id: string) {
    p.programar("emitir", sunat("enviado"));
    p.programar("consultar", ...enviados(INTENTOS_MAXIMOS));
    let r = await procesarComprobante(id, worker(p));
    for (let i = 0; i < INTENTOS_MAXIMOS; i++) r = await procesarComprobante(id, worker(p));
    return r;
  }

  it("RB-02 y RB-03: sigue cada 2 h, también tras un corte, y se detiene a las 72 h", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    const { createdAt } = await comprobanteDe(v.comprobanteId);
    const r = await sinRespuesta(p, v.comprobanteId);
    expect(r).toMatchObject({
      estado: "enviado",
      siguiente: { tipo: "consultar", esperaMs: 2 * HORA },
    });

    p.programar("consultar", falla({ tipo: "timeout" }), sunat("enviado"));
    const corte = await procesarComprobante(v.comprobanteId, {
      ...worker(p),
      ahora: horasDespues(createdAt, 30),
    });
    expect(corte.siguiente).toEqual({ tipo: "consultar", esperaMs: 2 * HORA });

    const fin = await procesarComprobante(v.comprobanteId, {
      ...worker(p),
      ahora: horasDespues(createdAt, 72),
    });
    expect(fin).toMatchObject({
      estado: "enviado",
      siguiente: { tipo: "detenido", motivo: "intentos_agotados" },
    });
  });

  it("RB-04: la baja también se consulta cada 2 h, hasta 72 h desde que se mandó", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    await procesarComprobante(v.comprobanteId, worker(p));
    await anularVenta(
      vendedora,
      caja.token,
      { ventaId: v.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "Error" },
      null,
    );
    p.programar("anular", baja("en_proceso"));
    p.programar(
      "consultarAnulacion",
      ...Array.from({ length: INTENTOS_MAXIMOS + 1 }, () => baja("en_proceso")),
    );
    let r = await procesarComprobante(v.comprobanteId, worker(p));
    for (let i = 0; i < INTENTOS_MAXIMOS; i++) {
      r = await procesarComprobante(v.comprobanteId, worker(p));
    }
    expect(r.siguiente).toEqual({ tipo: "consultar_baja", esperaMs: 2 * HORA });

    const mandada = (await intentosDe(v.comprobanteId)).find((i) => i.operacion === "baja");
    if (!mandada) throw new Error("Sin intento de baja.");
    const fin = await procesarComprobante(v.comprobanteId, {
      ...worker(p),
      ahora: horasDespues(mandada.createdAt, 72),
    });
    expect(fin.siguiente).toEqual({ tipo: "detenido", motivo: "intentos_agotados" });
  });

  it("RB-05: una factura sin respuesta se detiene tras 20 consultas, como antes", async () => {
    const [empresa] = await db()
      .insert(cliente)
      .values({
        tipoDocumento: "6",
        numeroDocumento: rucAlAzar(),
        nombre: "Club Resumen IT SAC",
        direccion: "Av. Prueba 789, Lima",
        createdBy: vendedora.id,
      })
      .returning({ id: cliente.id });
    const v = await boleta({ clienteId: empresa?.id ?? null, tipoComprobante: "01" });
    const r = await sinRespuesta(crearProveedorDePrueba(), v.comprobanteId);
    expect(r.siguiente).toEqual({ tipo: "detenido", motivo: "intentos_agotados" });
  });
});

describe("conciliación", () => {
  const enUnaHora = () => new Date(Date.now() + 60 * 60 * 1000);

  it("lista lo que quedó sin terminar hace más de N minutos y omite lo terminado o detenido", async () => {
    const p = crearProveedorDePrueba();
    // La base de pruebas acumula comprobantes de otras corridas: solo los de esta prueba.
    const creadosDesde = new Date(Date.now() - 1_000);
    const sinIntentos = await boleta();
    const enviado = await boleta();
    p.programar("emitir", sunat("enviado"));
    await procesarComprobante(enviado.comprobanteId, worker(p));
    const aceptado = await boleta();
    await procesarComprobante(aceptado.comprobanteId, worker(p));
    const detenido = await boleta();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 20 }));
    await procesarComprobante(detenido.comprobanteId, worker(p));
    const porDarDeBaja = await boleta();
    await procesarComprobante(porDarDeBaja.comprobanteId, worker(p));
    await anularVenta(
      vendedora,
      caja.token,
      { ventaId: porDarDeBaja.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "Error" },
      null,
    );

    const ids = (await listarPorConciliar({ ahora: enUnaHora(), minutos: 10, creadosDesde })).map(
      (c) => c.comprobanteId,
    );
    expect(ids).toEqual(
      expect.arrayContaining([
        sinIntentos.comprobanteId,
        enviado.comprobanteId,
        porDarDeBaja.comprobanteId,
      ]),
    );
    expect(ids).not.toContain(aceptado.comprobanteId);
    expect(ids).not.toContain(detenido.comprobanteId);

    // Recién creados o recién intentados: todavía no (los atiende su propio trabajo).
    const ahora = (await listarPorConciliar({ ahora: new Date(), minutos: 10, creadosDesde })).map(
      (c) => c.comprobanteId,
    );
    expect(ahora).not.toContain(sinIntentos.comprobanteId);
    expect(ahora).not.toContain(enviado.comprobanteId);
  });

  it("la venta sigue intacta: el envío solo toca las columnas de estado del comprobante", async () => {
    const p = crearProveedorDePrueba();
    const v = await boleta();
    const [antes] = await db().select().from(venta).where(eq(venta.id, v.ventaId));
    await procesarComprobante(v.comprobanteId, worker(p));
    const [despues] = await db().select().from(venta).where(eq(venta.id, v.ventaId));
    expect(despues).toEqual(antes);
  });
});
