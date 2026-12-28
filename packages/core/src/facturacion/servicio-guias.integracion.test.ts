// La guía de remisión contra PostgreSQL (docs/modulos/facturacion.md, 13.14; entrega G3). El
// proveedor es un doble programable: nunca llama a Nubefact. Los casos que pausan la cola común
// (GR-21 y GR-32) están en `servicio-cola.integracion.test.ts`, que es quien la usa.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  ajusteLinea,
  envioSunat,
  existencia,
  guiaRemision,
  guiaRemisionLinea,
  producto,
  registroAuditoria,
  serie,
  sku,
  transferencia,
} from "@aspire/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../acceso/permisos";
import type { ActorConDatos } from "../acceso/servicio";
import {
  anularTransferencia,
  crearTransferencia,
  enviarTransferencia,
  recibirTransferencia,
} from "../inventario/servicio-transferencias";
import { disponiblePorAlmacen } from "../pedidos/lecturas-formulario";
import { reservasActivasPorAlmacenSku, reservasEnEstadoActiva } from "../pedidos/reservas";
import {
  aceptada,
  AHORA,
  crearSerieGuia,
  enDias,
  falloGuia,
  guiaDe,
  HOY,
  intentosDeGuia,
  localConSerie,
  proveedorDeGuias,
  sinRespuesta,
  transferenciaA,
  trasladoHoy,
  type TransferenciaDePrueba,
} from "../pruebas/guias";
import { actorDemo, codigoDe, esperar } from "../pruebas/integracion";
import { confirmarPago, obtenerPedido } from "../pedidos";
import {
  numeroOperacionNuevo,
  pedidoEsperandoPago,
  ponerPrecio,
  prepararPedidos,
} from "../pruebas/pedidos";
import {
  leerConstanciaGuia,
  leerFormularioGuia,
  leerGuiasDeTransferencia,
} from "./consultas-guias";
import { CONDUCTOR, RUC_TRANSPORTISTA } from "./guia-de-prueba";
import { listarGuiasPorProcesar, procesarGuia } from "./servicio-envio-guia";
import {
  consultarGuiaAhora,
  descartarGuia,
  emitirGuia,
  registrarBajaGuia,
  registrarEventoGuia,
  registrarGuiaDeSunat,
} from "./servicio-guias";

const db = () => obtenerDb();
let admin: ActorConDatos;
let operaciones: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let contador: ActorConDatos;

beforeAll(async () => {
  [admin, operaciones, encargada, vendedora, contador] = await Promise.all([
    actorDemo("demo.admin"),
    actorDemo("demo.operaciones"),
    actorDemo("demo.encargada"),
    actorDemo("demo.vendedora"),
    actorDemo("demo.contador"),
  ]);
});

beforeEach(() => {
  process.env.GUIA_REMISION_DESDE = "2026-01-01";
});

afterAll(async () => {
  delete process.env.GUIA_REMISION_DESDE;
  await cerrarDb();
});

type Doble = ReturnType<typeof proveedorDeGuias>;

/** Emite; si otra prueba tiene la cola pausada en este momento, espera a que la reanude. */
async function emitir(
  tr: TransferenciaDePrueba,
  doble: Doble = proveedorDeGuias(),
  cambios: { traslado?: ReturnType<typeof trasladoHoy>; actor?: Actor; ahora?: Date } = {},
) {
  for (let i = 0; ; i += 1) {
    try {
      return await emitirGuia(
        cambios.actor ?? operaciones,
        { transferenciaId: tr.id, traslado: cambios.traslado ?? trasladoHoy() },
        { proveedor: doble.proveedor, ip: null, ahora: cambios.ahora ?? AHORA },
      );
    } catch (error) {
      if ((error as { codigo?: string }).codigo !== "COLA_PAUSADA" || i >= 40) throw error;
      await esperar(250);
    }
  }
}

const procesar = (id: string, doble: Doble, ahora = enDias(0.01)) =>
  procesarGuia(id, { proveedor: doble.proveedor, origen: "worker", ahora });

/** TR-A con la guía aceptada por SUNAT. */
async function conGuiaAceptada(tr?: TransferenciaDePrueba) {
  const t = tr ?? (await transferenciaA(admin));
  const doble = proveedorDeGuias();
  const { guiaId } = await emitir(t, doble);
  await procesar(guiaId, doble);
  return { tr: t, guiaId };
}

async function ultimo(codigoSerie: string): Promise<number> {
  const [f] = await db()
    .select({ n: serie.ultimoCorrelativo })
    .from(serie)
    .where(eq(serie.serie, codigoSerie));
  return f?.n ?? -1;
}

async function disponible(tr: TransferenciaDePrueba, skuId = tr.sku1): Promise<number> {
  const filas = await disponiblePorAlmacen(admin, [skuId]);
  return filas.find((f) => f.almacenId === tr.origen.almacenId)?.disponible ?? -1;
}

async function saldo(almacenId: string, skuId: string): Promise<number> {
  const [f] = await db()
    .select({ n: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)));
  return f?.n ?? 0;
}

async function transferenciaDe(id: string) {
  const [f] = await db().select().from(transferencia).where(eq(transferencia.id, id));
  return f;
}

const enviar = (tr: TransferenciaDePrueba, ahora = AHORA) =>
  enviarTransferencia(operaciones, tr.id, null, ahora);

const encargadaDe = (localId: string): Actor => ({ ...encargada, locales: [localId] });

describe("emitir y correlativo", () => {
  it("GR-16: toma el correlativo 1, guarda la copia y la transferencia sigue en borrador", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias();
    const r = await emitir(tr, doble);
    expect(r).toMatchObject({ numero: `${tr.origen.serie}-1`, estado: "enviado" });
    expect(await ultimo(tr.origen.serie)).toBe(1);
    expect((await transferenciaDe(tr.id))?.estado).toBe("borrador");
    expect(await guiaDe(r.guiaId)).toMatchObject({
      origen: "erp",
      fechaEmision: HOY,
      modalidad: "privado",
      placa: "ABC123",
      pesoBrutoKg: "8.500",
      partidaLocalId: tr.origen.localId,
      llegadaLocalId: tr.destino.localId,
    });
    const lineas = await db()
      .select({ skuId: guiaRemisionLinea.skuId, cantidad: guiaRemisionLinea.cantidad })
      .from(guiaRemisionLinea)
      .where(eq(guiaRemisionLinea.guiaRemisionId, r.guiaId));
    expect(new Map(lineas.map((l) => [l.skuId, l.cantidad]))).toEqual(
      new Map([
        [tr.sku1, 10],
        [tr.sku2, 5],
      ]),
    );
    expect(doble.llamadas).toHaveLength(1);
    expect(JSON.stringify(doble.llamadas[0]?.cuerpo)).not.toMatch(/costo|precio|valor/i);
  });

  it("GR-17: dos transferencias del mismo local emiten a la vez, sin repetir número", async () => {
    const a = await transferenciaA(admin);
    const b = await transferenciaA(admin, { origen: a.origen });
    const r = await Promise.all([emitir(a), emitir(b)]);
    expect(r.map((x) => x.numero).sort()).toEqual([`${a.origen.serie}-1`, `${a.origen.serie}-2`]);
  });

  it("GR-18: dos personas emiten la misma a la vez: una guía y un solo correlativo", async () => {
    const tr = await transferenciaA(admin);
    const r = await Promise.allSettled([emitir(tr), emitir(tr, undefined, { actor: admin })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const rechazo = r.find((x) => x.status === "rejected");
    expect(rechazo?.reason).toMatchObject({ codigo: "GUIA_YA_EXISTE" });
    expect(await ultimo(tr.origen.serie)).toBe(1);
  });

  it("GR-19: sin serie de guía, o con dos, no guarda nada", async () => {
    const sin = await transferenciaA(admin, { origen: await localConSerie(false) });
    expect(await codigoDe(emitir(sin))).toBe("GUIA_SIN_SERIE");
    const dos = await transferenciaA(admin);
    await crearSerieGuia(dos.origen.localId);
    expect(await codigoDe(emitir(dos))).toBe("GUIA_SERIE_AMBIGUA");
    const guardadas = await db()
      .select({ id: guiaRemision.id })
      .from(guiaRemision)
      .where(inArray(guiaRemision.transferenciaId, [sin.id, dos.id]));
    expect(guardadas).toEqual([]);
  });

  it("GR-05 y GR-20: un dato que falta o el stock insuficiente no gastan correlativo", async () => {
    const tr = await transferenciaA(admin, { stock1: 9 });
    const incompleto = trasladoHoy({ conductor: { ...CONDUCTOR, licencia: "" } });
    expect(await codigoDe(emitir(tr, undefined, { traslado: incompleto }))).toMatch(
      /GUIA_CONDUCTOR_INCOMPLETO|STOCK_INSUFICIENTE/,
    );
    const doble = proveedorDeGuias();
    await expect(emitir(tr, doble)).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
      faltantes: [{ skuId: tr.sku1, disponible: 9, solicitado: 10 }],
    });
    expect(await ultimo(tr.origen.serie)).toBe(0);
    expect(doble.llamadas).toEqual([]);
  });

  it("GR-22: un producto con número de serie todavía no puede ir en una guía", async () => {
    const tr = await transferenciaA(admin);
    const [s] = await db()
      .select({ productoId: sku.productoId })
      .from(sku)
      .where(eq(sku.id, tr.sku1));
    await db()
      .update(producto)
      .set({ controlaSerie: true })
      .where(eq(producto.id, s?.productoId ?? ""));
    expect(await codigoDe(emitir(tr))).toBe("GUIA_CON_SERIE");
  });

  it("apagada, o antes de su fecha, no se emite ninguna guía (GR-P12)", async () => {
    const tr = await transferenciaA(admin);
    delete process.env.GUIA_REMISION_DESDE;
    expect(await codigoDe(emitir(tr))).toBe("GUIA_NO_ACTIVA");
    process.env.GUIA_REMISION_DESDE = "2099-01-01";
    expect(await codigoDe(emitir(tr))).toBe("GUIA_NO_ACTIVA");
    process.env.GUIA_REMISION_DESDE = "15/01/2027";
    expect(await codigoDe(emitir(tr))).toBe("GUIA_CONFIGURACION");
    expect(await codigoDe(enviar(tr))).toBe("GUIA_CONFIGURACION");
  });
});

describe("respuestas del proveedor", () => {
  it("GR-23 y GR-24: enviado, consulta a los 5 s y aceptado con su QR", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias();
    const { guiaId } = await emitir(tr, doble);
    expect((await guiaDe(guiaId)).proximoIntentoEn).toEqual(new Date(AHORA.getTime() + 5_000));
    // Antes de su hora no se llama.
    await procesar(guiaId, doble, AHORA);
    expect(doble.llamadas).toHaveLength(1);

    const r = await procesar(guiaId, doble);
    expect(r).toMatchObject({ estado: "aceptado", siguiente: { tipo: "nada" } });
    const g = await guiaDe(guiaId);
    expect(g.qrCadena).toMatch(/^https:/);
    expect(g.aceptadaEn).not.toBeNull();
    expect(g.proximoIntentoEn).toBeNull();
    expect(await intentosDeGuia(guiaId)).toMatchObject([
      { operacion: "emitir", origen: "manual", intento: 1, exito: true, createdBy: operaciones.id },
      { operacion: "consultar", origen: "worker", intento: 1, exito: true, createdBy: null },
    ]);
  });

  it("GR-26 y GR-27: rechazada libera el stock y la siguiente lleva otro número", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({
      consultar: [{ aceptada_por_sunat: false, sunat_responsecode: "2560" }],
    });
    const { guiaId } = await emitir(tr, doble);
    expect(await disponible(tr)).toBe(2);
    expect((await procesar(guiaId, doble)).estado).toBe("rechazado");
    expect(await disponible(tr)).toBe(12);
    expect((await emitir(tr)).numero).toBe(`${tr.origen.serie}-2`);
    expect((await guiaDe(guiaId)).estadoSunat).toBe("rechazado");
  });

  it("GR-28: timeout, 23 en el reintento y consulta aceptada: una sola guía", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [sinRespuesta, falloGuia(23)] });
    const { guiaId, estado } = await emitir(tr, doble);
    expect(estado).toBe("pendiente");
    expect(await procesar(guiaId, doble)).toMatchObject({ siguiente: { tipo: "consultar" } });
    expect((await procesar(guiaId, doble, enDias(0.02))).estado).toBe("aceptado");
    expect(doble.llamadas.map((l) => l.operacion)).toEqual(["emitir", "emitir", "consultar"]);
  });

  it("GR-29 y GR-53: 23 en el primer intento se detiene; se descarta sin consultar", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [falloGuia(23)] });
    const { guiaId, siguiente } = await emitir(tr, doble);
    expect(siguiente).toEqual({ tipo: "detenido", motivo: "correlativo_usado" });
    await procesar(guiaId, doble, enDias(0.5));
    expect(doble.llamadas).toHaveLength(1);

    await descartarGuia(operaciones, guiaId, {
      proveedor: doble.proveedor,
      ip: null,
      ahora: AHORA,
    });
    expect(doble.llamadas).toHaveLength(1);
    expect((await guiaDe(guiaId)).estadoSunat).toBe("descartada");
    expect(await disponible(tr)).toBe(12);
    expect((await emitir(tr)).numero).toBe(`${tr.origen.serie}-2`);
  });

  it("si el proceso se cayó en plena emisión, el 23 siguiente no permite descartar", async () => {
    const tr = await transferenciaA(admin);
    const caido = proveedorDeGuias({
      emitir: [() => Promise.reject(new Error("se cayó el proceso"))],
    });
    await expect(emitir(tr, caido)).rejects.toThrow("se cayó el proceso");
    const [g] = await db()
      .select({ id: guiaRemision.id })
      .from(guiaRemision)
      .where(eq(guiaRemision.transferenciaId, tr.id));
    const guiaId = g?.id ?? "";
    expect(await intentosDeGuia(guiaId)).toEqual([]);
    const doble = proveedorDeGuias({ emitir: [falloGuia(23)] });
    // Sigue tomada un momento; después el worker la retoma.
    expect((await procesar(guiaId, doble, AHORA)).siguiente).toEqual({ tipo: "ocupado" });
    expect((await procesar(guiaId, doble)).siguiente).toMatchObject({ tipo: "consultar" });
  });

  it("GR-30: 24 al consultar vuelve a emitir con el mismo número", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ consultar: [falloGuia(24)] });
    const { guiaId } = await emitir(tr, doble);
    expect(await procesar(guiaId, doble)).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "reintentar" },
    });
    expect((await procesar(guiaId, doble, enDias(0.02))).estado).toBe("enviado");
    expect(doble.llamadas.map((l) => l.operacion)).toEqual(["emitir", "consultar", "emitir"]);
    expect(await ultimo(tr.origen.serie)).toBe(1);
  });

  it("pasado 1 día no se vuelve a emitir: se detiene fuera de plazo", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [sinRespuesta] });
    const { guiaId } = await emitir(tr, doble);
    expect((await procesar(guiaId, doble, enDias(2))).siguiente).toEqual({
      tipo: "detenido",
      motivo: "fuera_de_plazo",
    });
    expect(doble.llamadas).toHaveLength(1);
    // «Consultar ahora» sí pregunta, porque el primer intento pudo llegar.
    const r = await consultarGuiaAhora(operaciones, guiaId, {
      proveedor: doble.proveedor,
      ip: null,
      ahora: enDias(2),
    });
    expect(r.estado).toBe("aceptado");
  });

  it("GR-35: descarta con 24 confirmado; con timeout no", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({
      emitir: [sinRespuesta],
      consultar: [sinRespuesta, falloGuia(24)],
    });
    const { guiaId } = await emitir(tr, doble);
    const opciones = { proveedor: doble.proveedor, ip: null, ahora: AHORA };
    expect(await codigoDe(descartarGuia(operaciones, guiaId, opciones))).toBe("GUIA_SIN_CONFIRMAR");
    expect(await disponible(tr)).toBe(2);
    await descartarGuia(operaciones, guiaId, opciones);
    expect(await guiaDe(guiaId)).toMatchObject({
      estadoSunat: "descartada",
      proximoIntentoEn: null,
    });
    expect(await disponible(tr)).toBe(12);
  });

  it("dos procesos con la misma guía: el segundo no llama a Nubefact", async () => {
    const tr = await transferenciaA(admin);
    const { guiaId } = await emitir(tr);
    const otro = proveedorDeGuias();
    const doble = proveedorDeGuias({
      consultar: [
        async () => {
          expect((await procesar(guiaId, otro)).siguiente).toEqual({ tipo: "ocupado" });
          return aceptada;
        },
      ],
    });
    expect((await procesar(guiaId, doble)).estado).toBe("aceptado");
    expect(otro.llamadas).toEqual([]);
  });

  it("GR-52: ni envio_sunat ni la auditoría guardan los datos del conductor", async () => {
    const tr = await transferenciaA(admin);
    const texto = `Error con ${CONDUCTOR.numeroDocumento} ${CONDUCTOR.licencia} ${CONDUCTOR.nombres} ${CONDUCTOR.apellidos}`;
    const doble = proveedorDeGuias({
      emitir: [falloGuia(21, texto)],
      consultar: [{ ...aceptada, sunat_description: texto }],
    });
    const { guiaId } = await emitir(tr, doble);
    const g = await guiaDe(guiaId);
    const intentos = await db()
      .select({ mensaje: envioSunat.mensaje })
      .from(envioSunat)
      .where(eq(envioSunat.guiaRemisionId, guiaId));
    const auditoria = await db()
      .select({ antes: registroAuditoria.antes, despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, guiaId));
    expect(intentos).toHaveLength(1);
    expect(auditoria.length).toBeGreaterThan(0);
    const guardado = JSON.stringify([intentos, auditoria, g.descripcionRespuesta]);
    for (const dato of ["12345678", "José", "Pérez"]) expect(guardado).not.toContain(dato);
  });

  it("la lista del worker trae solo las que ya les toca", async () => {
    const tr = await transferenciaA(admin);
    const { guiaId } = await emitir(tr);
    const ids = async (ahora: Date) =>
      (await listarGuiasPorProcesar({ ahora, limite: 5_000 })).map((g) => g.guiaId);
    expect(await ids(AHORA)).not.toContain(guiaId);
    expect(await ids(new Date(AHORA.getTime() + 5_000))).toContain(guiaId);
  });
});

describe("enviar, stock y activación", () => {
  it("GR-36: sin guía, o sin que SUNAT la acepte, la mercadería no sale", async () => {
    const tr = await transferenciaA(admin);
    expect(await codigoDe(enviar(tr))).toBe("GUIA_NO_ACEPTADA");
    const doble = proveedorDeGuias({ consultar: [{ sunat_responsecode: "2560" }] });
    const { guiaId } = await emitir(tr, doble);
    expect(await codigoDe(enviar(tr))).toBe("GUIA_NO_ACEPTADA");
    await procesar(guiaId, doble);
    expect(await codigoDe(enviar(tr))).toBe("GUIA_NO_ACEPTADA");
    expect(await saldo(tr.origen.almacenId, tr.sku1)).toBe(12);
  });

  it("GR-37: con la guía aceptada sale, y queda anotado con cuál", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    await enviar(tr);
    expect(await transferenciaDe(tr.id)).toMatchObject({
      estado: "enviada",
      guiaRemisionId: guiaId,
    });
    expect(await saldo(tr.origen.almacenId, tr.sku1)).toBe(2);
    expect(await saldo(tr.origen.almacenId, tr.sku2)).toBe(0);
    // Ya salió: la guía deja de apartar.
    expect(await disponible(tr)).toBe(2);
  });

  it("GR-38: solo sale el día declarado", async () => {
    const tr = await transferenciaA(admin);
    const manana = enDias(1).toISOString().slice(0, 10);
    const doble = proveedorDeGuias();
    const { guiaId } = await emitir(tr, doble, {
      traslado: trasladoHoy({ fechaTraslado: manana }),
    });
    await procesar(guiaId, doble);
    expect(await codigoDe(enviar(tr, AHORA))).toBe("GUIA_FUERA_DE_FECHA");
    expect(await codigoDe(enviar(tr, enDias(2)))).toBe("GUIA_FUERA_DE_FECHA");
    await enviar(tr, enDias(1));
  });

  it("GR-39 y GR-40: la guía viva aparta sus unidades; la baja las libera", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    expect(await disponible(tr)).toBe(2);
    const otra = await crearTransferencia(
      operaciones,
      {
        almacenOrigenId: tr.origen.almacenId,
        almacenDestinoId: tr.destino.almacenId,
        observacion: "",
        lineas: [{ skuId: tr.sku1, cantidad: 3 }],
      },
      null,
    );
    // Con la guía apagada, otra transferencia tampoco se lleva lo apartado.
    delete process.env.GUIA_REMISION_DESDE;
    await expect(enviarTransferencia(operaciones, otra.id, null, AHORA)).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
      faltantes: [{ skuId: tr.sku1, disponible: 2, solicitado: 3 }],
    });
    await registrarBajaGuia(
      contador,
      { guiaId, fecha: HOY, motivo: "No se viajó" },
      { ip: null, ahora: AHORA },
    );
    expect(await disponible(tr)).toBe(12);
    await enviarTransferencia(operaciones, otra.id, null, AHORA);
  });

  it("GR-39: un pedido por chat de 3 no alcanza con 2 disponibles, y pasa tras la baja", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    const ctx = await prepararPedidos();
    await ponerPrecio(tr.sku1, "60.00", admin.id);
    const pedir = () =>
      pedidoEsperandoPago(ctx, [[tr.sku1, 3]], { almacenOrigenId: tr.origen.almacenId });
    await expect(pedir()).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
      faltantes: [{ skuId: tr.sku1, disponible: 2, solicitado: 3 }],
    });
    await registrarBajaGuia(
      contador,
      { guiaId, fecha: HOY, motivo: "No se viajó" },
      { ip: null, ahora: AHORA },
    );
    await pedir();
    expect(await disponible(tr)).toBe(9);
  });

  it("la reposición también resta lo apartado por la guía", async () => {
    const { tr } = await conGuiaAceptada();
    const reservas = await db().transaction((tx) => reservasEnEstadoActiva(tx, [tr.sku1]));
    expect(reservas).toMatchObject([
      { almacenId: tr.origen.almacenId, skuId: tr.sku1, cantidad: 10, estado: "activa" },
    ]);
    expect(reservas[0]?.venceEn.getFullYear()).toBeGreaterThan(9000);
  });

  it("lo apartado se resta por almacén y SKU, salvo para su propia transferencia", async () => {
    const { tr } = await conGuiaAceptada();
    const leer = (exceptoTransferenciaId?: string) =>
      db().transaction((tx) =>
        reservasActivasPorAlmacenSku(tx, [tr.sku1], AHORA, { exceptoTransferenciaId }),
      );
    expect([...(await leer())]).toEqual([[`${tr.origen.almacenId}:${tr.sku1}`, 10]]);
    expect([...(await leer(tr.id))]).toEqual([]);
  });

  it("GR-41: con guía viva no se anula la transferencia", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    expect(await codigoDe(anularTransferencia(operaciones, tr.id, null))).toBe(
      "TRANSFERENCIA_CON_GUIA",
    );
    await registrarBajaGuia(
      operaciones,
      { guiaId, fecha: HOY, motivo: "Cambió el conductor" },
      { ip: null, ahora: AHORA },
    );
    await anularTransferencia(operaciones, tr.id, null);
  });

  it("GR-42: apagada, o antes de su fecha, se envía sin guía como siempre", async () => {
    for (const desde of [undefined, "2099-01-01"]) {
      const tr = await transferenciaA(admin);
      if (desde === undefined) delete process.env.GUIA_REMISION_DESDE;
      else process.env.GUIA_REMISION_DESDE = desde;
      await enviar(tr);
      expect(await transferenciaDe(tr.id)).toMatchObject({
        estado: "enviada",
        guiaRemisionId: null,
      });
    }
  });
});

describe("baja, guía hecha en SUNAT y recepción", () => {
  const deSunat = (tr: TransferenciaDePrueba, serieSol: string) => ({
    transferenciaId: tr.id,
    serie: serieSol,
    correlativo: 25,
    fechaEmision: HOY,
    confirmaAceptada: true,
    traslado: trasladoHoy(),
  });
  const serieSol = () => `E${Math.random().toString(36).slice(2, 5).toUpperCase().padEnd(3, "0")}`;

  it("GR-54: sin stock libre, la guía de SUNAT se registra igual y «Enviar» espera", async () => {
    const tr = await transferenciaA(admin);
    const ctx = await prepararPedidos();
    await ponerPrecio(tr.sku1, "60.00", admin.id);
    // La reserva dura 3 horas y tiene que seguir viva a la hora real y al mediodía de `AHORA`: con
    // la hora real sola, de 00:00 a 09:00 vencería antes del mediodía.
    const enviadoEn = new Date(Math.max(Date.now(), AHORA.getTime()));
    const pedidoId = await pedidoEsperandoPago(
      ctx,
      [[tr.sku1, 3]],
      { almacenOrigenId: tr.origen.almacenId },
      enviadoEn,
    );
    expect(await disponible(tr)).toBe(9);

    const r = await registrarGuiaDeSunat(operaciones, deSunat(tr, serieSol()), {
      ip: null,
      ahora: AHORA,
    });
    expect(r.faltantes).toEqual([{ skuId: tr.sku1, disponible: 9, solicitado: 10 }]);
    expect((await guiaDe(r.guiaId)).estadoSunat).toBe("aceptado");
    expect(await disponible(tr)).toBe(0);
    const sinStock = {
      codigo: "STOCK_INSUFICIENTE",
      faltantes: [{ skuId: tr.sku1, disponible: 9, solicitado: 10 }],
    };
    await expect(enviar(tr)).rejects.toMatchObject(sinStock);

    // El pedido conserva sus 3: se cobra igual, y la transferencia sigue esperando.
    const { totales } = await obtenerPedido(ctx.admin, pedidoId);
    await confirmarPago(
      ctx.gerente,
      pedidoId,
      {
        medio: "yape",
        numeroOperacion: numeroOperacionNuevo(),
        monto: totales.total,
        pagadoEn: new Date(),
      },
      null,
    );
    expect(await saldo(tr.origen.almacenId, tr.sku1)).toBe(9);
    expect(await disponible(tr)).toBe(0);
    await expect(enviar(tr)).rejects.toMatchObject(sinStock);

    await registrarBajaGuia(
      contador,
      { guiaId: r.guiaId, fecha: HOY, motivo: "No alcanzó la mercadería" },
      { ip: null, ahora: AHORA },
    );
    expect(await disponible(tr)).toBe(9);
  });

  it("GR-44 y GR-45: la baja guarda quién y cuándo; ya enviada, no se registra", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    await registrarBajaGuia(
      contador,
      { guiaId, fecha: HOY, motivo: "No se viajó" },
      { ip: null, ahora: AHORA },
    );
    expect(await guiaDe(guiaId)).toMatchObject({
      estadoSunat: "de_baja",
      bajaFecha: HOY,
      bajaMotivo: "No se viajó",
      bajaPor: contador.id,
      bajaEn: AHORA,
    });
    const nueva = await conGuiaAceptada(tr);
    await enviar(tr);
    expect(
      await codigoDe(
        registrarBajaGuia(
          contador,
          { guiaId: nueva.guiaId, fecha: HOY, motivo: "Tarde" },
          { ip: null, ahora: AHORA },
        ),
      ),
    ).toBe("GUIA_YA_VIAJO");
  });

  it("GR-46 y GR-47: sustituye a la que no respondió, que se sigue consultando", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [sinRespuesta] });
    const { guiaId } = await emitir(tr, doble);
    const sol = serieSol();
    const r = await registrarGuiaDeSunat(contador, deSunat(tr, sol), { ip: null, ahora: AHORA });
    expect(r.numero).toBe(`${sol}-25`);
    expect((await guiaDe(r.guiaId)).estadoSunat).toBe("aceptado");
    expect((await guiaDe(guiaId)).estadoSunat).toBe("sustituida");
    expect(await disponible(tr)).toBe(2);

    const consulta = await procesar(guiaId, doble);
    expect(consulta).toMatchObject({ estado: "sustituida", dosGuias: true });
    expect(doble.llamadas.map((l) => l.operacion)).toEqual(["emitir", "consultar"]);
    const vista = await leerGuiasDeTransferencia(operaciones, tr.id);
    expect(vista.guias.find((g) => g.id === guiaId)).toMatchObject({ dosGuias: true });

    await enviar(tr);
    expect((await transferenciaDe(tr.id))?.guiaRemisionId).toBe(r.guiaId);
  });

  it("si se registra la de SUNAT en plena emisión, la respuesta no la pisa", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({
      emitir: [
        async () => {
          await registrarGuiaDeSunat(admin, deSunat(tr, serieSol()), { ip: null, ahora: AHORA });
          return aceptada;
        },
      ],
    });
    const { guiaId, estado } = await emitir(tr, doble);
    expect(estado).toBe("sustituida");
    expect((await guiaDe(guiaId)).aceptadaEn).not.toBeNull();
  });

  it("GR-48: el faltante va a su ajuste y la guía sigue declarando lo que salió", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    await enviar(tr);
    const r = await recibirTransferencia(
      admin,
      {
        transferenciaId: tr.id,
        lecturas: [
          { skuId: tr.sku1, cantidad: 8 },
          { skuId: tr.sku2, cantidad: 5 },
        ],
      },
      null,
    );
    const [ajuste] = await db()
      .select({ motivo: ajusteInventario.motivo, diferencia: ajusteLinea.diferencia })
      .from(ajusteLinea)
      .innerJoin(ajusteInventario, eq(ajusteInventario.id, ajusteLinea.ajusteId))
      .where(eq(ajusteInventario.id, r.ajusteFaltanteId ?? ""));
    expect(ajuste).toEqual({ motivo: "diferencia_transferencia", diferencia: -2 });
    expect((await guiaDe(guiaId)).viajoConSobrante).toBe(false);
    const lineas = await db()
      .select({ n: sql<number>`sum(${guiaRemisionLinea.cantidad})::int` })
      .from(guiaRemisionLinea)
      .where(eq(guiaRemisionLinea.guiaRemisionId, guiaId));
    expect(lineas[0]?.n).toBe(15);
  });

  it("GR-49: el sobrante va a su ajuste y marca la guía", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    await enviar(tr);
    const r = await recibirTransferencia(
      admin,
      {
        transferenciaId: tr.id,
        lecturas: [
          { skuId: tr.sku1, cantidad: 11 },
          { skuId: tr.sku2, cantidad: 5 },
        ],
      },
      null,
    );
    expect(r.sobrantes).toBe(1);
    expect(await saldo(tr.destino.almacenId, tr.sku1)).toBe(10);
    expect((await guiaDe(guiaId)).viajoConSobrante).toBe(true);
  });

  it("la guía por evento se anota solo con la mercadería en camino o ya recibida", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    const evento = { guiaId, numero: "EG03-7", nota: "Se malogró la camioneta" };
    expect(
      await codigoDe(registrarEventoGuia(operaciones, evento, { ip: null, ahora: AHORA })),
    ).toBe("GUIA_SIN_VIAJAR");
    await enviar(tr);
    await registrarEventoGuia(operaciones, evento, { ip: null, ahora: AHORA });
    expect(await guiaDe(guiaId)).toMatchObject({
      eventoNumero: "EG03-7",
      eventoNota: "Se malogró la camioneta",
      eventoPor: operaciones.id,
    });
  });
});

describe("permisos y datos personales", () => {
  it("GR-50: la encargada solo emite las de su tienda y no registra bajas", async () => {
    const tr = await transferenciaA(admin);
    const ajena = encargadaDe(tr.destino.localId);
    const doble = proveedorDeGuias();
    await expect(emitir(tr, doble, { actor: ajena })).rejects.toMatchObject({ motivo: "local" });
    expect(doble.llamadas).toEqual([]);

    const propia = encargadaDe(tr.origen.localId);
    const { guiaId } = await emitir(tr, doble, { actor: propia });
    await procesar(guiaId, doble);
    const opciones = { ip: null, ahora: AHORA };
    await expect(
      registrarBajaGuia(propia, { guiaId, fecha: HOY, motivo: "No se viajó" }, opciones),
    ).rejects.toMatchObject({ motivo: "rol" });
    await expect(
      descartarGuia(ajena, guiaId, { ...opciones, proveedor: doble.proveedor }),
    ).rejects.toMatchObject({ motivo: "local" });
    await expect(leerGuiasDeTransferencia(vendedora, tr.id)).rejects.toMatchObject({
      motivo: "rol",
    });
    await expect(leerConstanciaGuia(vendedora, guiaId)).rejects.toMatchObject({ motivo: "rol" });
    const deOtraTienda = encargadaDe((await localConSerie(false)).localId);
    await expect(leerGuiasDeTransferencia(deOtraTienda, tr.id)).rejects.toMatchObject({
      motivo: "local",
    });
    await expect(emitir(tr, doble, { actor: contador })).rejects.toMatchObject({ motivo: "rol" });
  });

  it("la pantalla dice por qué no se puede enviar, con la misma regla que «Enviar»", async () => {
    const tr = await transferenciaA(admin);
    const ver = (ahora = AHORA) => leerGuiasDeTransferencia(operaciones, tr.id, { ahora });
    expect(await ver()).toMatchObject({
      guiaObligatoria: true,
      bloqueoEnvio: expect.stringContaining("sin una guía") as string,
      puedeEmitir: true,
      puedeRegistrar: true,
    });
    await conGuiaAceptada(tr);
    expect(await ver()).toMatchObject({ guiaObligatoria: true, bloqueoEnvio: null });
    const manana = new Date(AHORA.getTime() + 24 * 60 * 60_000);
    expect((await ver(manana)).bloqueoEnvio).toContain("solo se puede enviar ese día");

    process.env.GUIA_REMISION_DESDE = "15/01/2027";
    expect((await ver()).bloqueoEnvio).toContain("GUIA_REMISION_DESDE está mal escrita");
    delete process.env.GUIA_REMISION_DESDE;
    expect(await ver()).toMatchObject({ guiaObligatoria: false, bloqueoEnvio: null });
  });

  it("los permisos de la pantalla son por el local de partida", async () => {
    const tr = await transferenciaA(admin);
    const permisos = async (actor: Actor) => {
      const g = await leerGuiasDeTransferencia(actor, tr.id, { ahora: AHORA });
      return [g.puedeEmitir, g.puedeRegistrar];
    };
    expect(await permisos(encargadaDe(tr.origen.localId))).toEqual([true, false]);
    expect(await permisos(encargadaDe(tr.destino.localId))).toEqual([false, false]);
    expect(await permisos(contador)).toEqual([false, true]);
  });

  it("el formulario trae las direcciones, las listas y los datos de la guía anterior", async () => {
    const tr = await transferenciaA(admin);
    const leer = (actor: Actor) => leerFormularioGuia(actor, tr.id, { ahora: AHORA });
    expect(await leer(operaciones)).toMatchObject({
      transferenciaId: tr.id,
      hoy: HOY,
      partida: { ubigeo: expect.any(String) as string },
      anterior: null,
    });
    const { guiaId } = await conGuiaAceptada(tr);
    await registrarBajaGuia(
      contador,
      { guiaId, fecha: HOY, motivo: "Cambió el conductor" },
      { ip: null, ahora: AHORA },
    );
    expect((await leer(operaciones)).anterior).toMatchObject({
      forma: "vehiculo_propio",
      placa: "ABC123",
      conductor: { numeroDocumento: "12345678" },
    });
    // El contador registra guías de SUNAT, pero no elige de las listas: escribe los datos.
    expect(await leer(contador)).toMatchObject({ vehiculos: [], conductores: [] });
    await expect(leer(encargadaDe(tr.destino.localId))).rejects.toMatchObject({ motivo: "local" });
    await expect(leer(vendedora)).rejects.toMatchObject({ motivo: "rol" });
  });

  it("GR-51: la encargada del destino ve lo justo antes de recibir", async () => {
    const { tr, guiaId } = await conGuiaAceptada();
    const destino = encargadaDe(tr.destino.localId);
    const { guias } = await leerGuiasDeTransferencia(destino, tr.id);
    expect(guias).toHaveLength(1);
    expect(guias[0]).toMatchObject({
      vista: "recepcion",
      id: guiaId,
      numero: `${tr.origen.serie}-1`,
      estado: "aceptado",
      placa: "ABC123",
      bultos: 2,
    });
    const texto = JSON.stringify(guias);
    for (const oculto of ["12345678", "José", tr.sku1, "cantidad", ".pdf"]) {
      expect(texto).not.toContain(oculto);
    }

    // Después de recibir ve las líneas, y del conductor solo el nombre.
    await enviar(tr);
    await recibirTransferencia(
      destino,
      { transferenciaId: tr.id, lecturas: [{ skuId: tr.sku1, cantidad: 10 }] },
      null,
    );
    const despues = (await leerGuiasDeTransferencia(destino, tr.id)).guias[0];
    expect(despues).toMatchObject({
      vista: "completa",
      enlacePdf: null,
      conductor: { numeroDocumento: "*****678", licencia: null },
    });
  });

  it("quien tiene `guias.ver_conductor` ve el documento, la licencia y el PDF", async () => {
    const { tr } = await conGuiaAceptada();
    for (const actor of [operaciones, contador, encargadaDe(tr.origen.localId)]) {
      const { guias } = await leerGuiasDeTransferencia(actor, tr.id);
      expect(guias[0]).toMatchObject({
        vista: "completa",
        conductor: { numeroDocumento: "12345678", licencia: "Q12345678" },
      });
      expect(JSON.stringify(guias)).toContain(".pdf");
    }
  });

  it("la constancia sale solo aceptada, sin cantidades ni documento del conductor", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias();
    const { guiaId } = await emitir(tr, doble);
    expect(await codigoDe(leerConstanciaGuia(operaciones, guiaId))).toBe("GUIA_NO_ACEPTADA");
    await procesar(guiaId, doble);
    const c = await leerConstanciaGuia(encargadaDe(tr.destino.localId), guiaId);
    expect(c).toMatchObject({ numero: `${tr.origen.serie}-1`, placa: "ABC123", bultos: 2 });
    const texto = JSON.stringify(c);
    for (const oculto of ["12345678", "José", "cantidad", ".pdf"]) {
      expect(texto).not.toContain(oculto);
    }
  });
});

describe("la base también lo impide", () => {
  async function rechazo(consulta: ReturnType<typeof sql>): Promise<string | undefined> {
    try {
      await db().execute(consulta);
      return undefined;
    } catch (error) {
      return (error as { cause?: { code?: string } }).cause?.code;
    }
  }

  it("la guía emitida y sus líneas no se editan ni se borran", async () => {
    const { guiaId } = await conGuiaAceptada();
    const g = sql`${guiaId}::uuid`;
    for (const consulta of [
      sql`update erp.guia_remision set placa = 'ZZZ999' where id = ${g}`,
      sql`update erp.guia_remision set correlativo = 99 where id = ${g}`,
      sql`delete from erp.guia_remision where id = ${g}`,
      sql`update erp.guia_remision_linea set cantidad = 1 where guia_remision_id = ${g}`,
      sql`delete from erp.guia_remision_linea where guia_remision_id = ${g}`,
      // Una aceptada no vuelve atrás ni cambia su QR.
      sql`update erp.guia_remision set estado_sunat = 'pendiente' where id = ${g}`,
      sql`update erp.guia_remision set qr_cadena = 'otro' where id = ${g}`,
    ]) {
      expect(await rechazo(consulta)).toBe("42501");
    }
  });

  it("un intento es de un comprobante o de una guía, nunca de ninguno ni de una baja de guía", async () => {
    const { guiaId } = await conGuiaAceptada();
    const insertar = (guia: string | null, operacion: string) => sql`
      insert into erp.envio_sunat (guia_remision_id, operacion, origen, intento, exito, duracion_ms, siguiente)
      values (${guia}::uuid, ${operacion}, 'worker', 1, true, 0, 'nada')`;
    expect(await rechazo(insertar(null, "emitir"))).toBe("23514");
    expect(await rechazo(insertar(guiaId, "baja"))).toBe("23514");
  });

  it("transporte público en taxi, y con empresa de transporte, se guardan sin conductor", async () => {
    for (const cambios of [
      { forma: "taxi_moto", placa: "1234AB" },
      {
        forma: "empresa_transporte",
        placa: null,
        transportista: { ruc: RUC_TRANSPORTISTA, razonSocial: "Transportes Ficticios S.A.C." },
      },
    ] as const) {
      const tr = await transferenciaA(admin);
      const { guiaId } = await emitir(tr, undefined, { traslado: trasladoHoy(cambios) });
      expect(await guiaDe(guiaId)).toMatchObject({
        modalidad: "publico",
        conductorNombres: null,
        conductorNumeroDocumento: null,
      });
    }
  });
});
