// Lista de guías de remisión, su detalle con intentos y «N guías por revisar», contra PostgreSQL
// (docs/modulos/facturacion.md, 13.13, pantallas 4 y 6). Nunca llama a Nubefact.
import { cerrarDb } from "@aspire/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../acceso/permisos";
import type { ActorConDatos } from "../acceso/servicio";
import {
  AHORA,
  enDias,
  falloGuia,
  HOY,
  localConSerie,
  proveedorDeGuias,
  sinRespuesta,
  transferenciaA,
  trasladoHoy,
  type TransferenciaDePrueba,
} from "../pruebas/guias";
import { actorDemo, codigoDe, esperar } from "../pruebas/integracion";
import { CONDUCTOR } from "./guia-de-prueba";
import {
  avisoGuiasPorRevisar,
  leerDetalleGuia,
  listarGuias,
  localesDeGuias,
  type FiltroEstadoGuia,
} from "./lista-guias";
import { procesarGuia } from "./servicio-envio-guia";
import {
  descartarGuia,
  emitirGuia,
  registrarBajaGuia,
  registrarGuiaDeSunat,
} from "./servicio-guias";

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
  fechaTraslado = HOY,
) {
  for (let i = 0; ; i += 1) {
    try {
      const { guiaId } = await emitirGuia(
        operaciones,
        { transferenciaId: tr.id, traslado: trasladoHoy({ fechaTraslado }) },
        { proveedor: doble.proveedor, ip: null, ahora: AHORA },
      );
      return guiaId;
    } catch (error) {
      if ((error as { codigo?: string }).codigo !== "COLA_PAUSADA" || i >= 40) throw error;
      await esperar(250);
    }
  }
}

const procesar = (id: string, doble: Doble, ahora = enDias(0.01)) =>
  procesarGuia(id, { proveedor: doble.proveedor, origen: "worker", ahora });

/** Quien actúa solo en un local recién creado: aísla la cuenta de lo que haya en la base. */
const encargadaDe = (localId: string): Actor => ({ ...encargada, locales: [localId] });

const listar = (
  actor: Actor,
  localId: string,
  filtros: { estado?: FiltroEstadoGuia; desde?: string; hasta?: string } = {},
  ahora = AHORA,
) => listarGuias(actor, { localId, ...filtros }, { ahora });

const porRevisar = (localId: string, ahora = AHORA) =>
  avisoGuiasPorRevisar(encargadaDe(localId), { ahora });

const registrarSunat = (tr: TransferenciaDePrueba) =>
  registrarGuiaDeSunat(
    contador,
    {
      transferenciaId: tr.id,
      serie: `E${tr.origen.codigo.slice(-3)}`,
      correlativo: 25,
      fechaEmision: HOY,
      confirmaAceptada: true,
      traslado: trasladoHoy(),
    },
    { ip: null, ahora: AHORA },
  );

describe("lista", () => {
  it("filtra por local (de salida o de llegada), estado y fecha del traslado", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias();
    const id = await emitir(tr, doble);

    for (const local of [tr.origen, tr.destino]) {
      const [fila, ...resto] = await listar(admin, local.localId);
      expect(resto).toHaveLength(0);
      expect(fila).toMatchObject({
        id,
        numero: `${tr.origen.serie}-1`,
        origen: "erp",
        estado: "enviado",
        fechaTraslado: HOY,
        transferencia: { id: tr.id, numero: tr.numero },
        porRevisar: null,
      });
    }
    const cuantas = async (f: Parameters<typeof listar>[2]) =>
      (await listar(admin, tr.origen.localId, f)).length;
    expect(await cuantas({ estado: "en_proceso" })).toBe(1);
    expect(await cuantas({ estado: "aceptada" })).toBe(0);
    await procesar(id, doble);
    expect(await cuantas({ estado: "en_proceso" })).toBe(0);
    expect(await cuantas({ estado: "aceptada" })).toBe(1);
    expect(await cuantas({ desde: HOY, hasta: HOY })).toBe(1);
    expect(await cuantas({ hasta: "2020-01-01" })).toBe(0);
  });

  it("la encargada ve las que salen de su tienda o llegan a ella; la vendedora, ninguna", async () => {
    const tr = await transferenciaA(admin);
    await emitir(tr);
    const ajena = await localConSerie();
    const ve = async (localId: string) =>
      (await listarGuias(encargadaDe(localId), {}, { ahora: AHORA })).length;
    expect(await ve(tr.origen.localId)).toBe(1);
    expect(await ve(tr.destino.localId)).toBe(1);
    expect(await ve(ajena.localId)).toBe(0);
    // Pedir un local ajeno por la URL no lo abre.
    expect(await codigoDe(listar(encargadaDe(ajena.localId), tr.origen.localId))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(listarGuias(vendedora, {}))).toBe("NO_AUTORIZADO");

    expect((await localesDeGuias(encargadaDe(ajena.localId))).map((l) => l.id)).toEqual([
      ajena.localId,
    ]);
    expect((await localesDeGuias(contador)).length).toBeGreaterThan(2);
  });
});

describe("por revisar", () => {
  it("detenida: hasta que se descarta", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [falloGuia(20, "Falta un dato")] });
    const id = await emitir(tr, doble);
    expect(await porRevisar(tr.origen.localId)).toBe(1);
    expect((await listar(admin, tr.origen.localId, { estado: "por_revisar" }))[0]).toMatchObject({
      id,
      porRevisar: "detenida",
    });
    await descartarGuia(operaciones, id, { proveedor: doble.proveedor, ip: null, ahora: AHORA });
    expect(await porRevisar(tr.origen.localId)).toBe(0);
  });

  it("rechazada: hasta que se emite su reemplazo; uno descartado no la reemplaza", async () => {
    const tr = await transferenciaA(admin);
    const rechaza = proveedorDeGuias({
      consultar: [{ aceptada_por_sunat: false, sunat_responsecode: "2560" }],
    });
    const primera = await emitir(tr, rechaza);
    await procesar(primera, rechaza);
    const motivo = async () =>
      (await listar(admin, tr.origen.localId)).find((g) => g.id === primera)?.porRevisar;
    expect(await motivo()).toBe("rechazada");

    const falla = proveedorDeGuias({ emitir: [falloGuia(20)] });
    const segunda = await emitir(tr, falla);
    expect(await motivo()).toBeNull();
    await descartarGuia(operaciones, segunda, {
      proveedor: falla.proveedor,
      ip: null,
      ahora: AHORA,
    });
    expect(await motivo()).toBe("rechazada");
    expect(await porRevisar(tr.origen.localId)).toBe(1);
  });

  it("vencida: aceptada y sin enviar desde el día siguiente al traslado, hasta su baja", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias();
    const id = await emitir(tr, doble);
    await procesar(id, doble);
    expect(await porRevisar(tr.origen.localId, AHORA)).toBe(0);
    expect(await porRevisar(tr.origen.localId, enDias(1))).toBe(1);
    // Sigue apartando stock: no deja de avisar con el tiempo.
    expect(await porRevisar(tr.origen.localId, enDias(90))).toBe(1);
    expect((await listar(admin, tr.origen.localId, {}, enDias(1)))[0]?.porRevisar).toBe("vencida");
    await registrarBajaGuia(
      contador,
      { guiaId: id, fecha: HOY, motivo: "No se viajó" },
      { ip: null, ahora: AHORA },
    );
    expect(await porRevisar(tr.origen.localId, enDias(1))).toBe(0);
  });

  it("GR-47: duplicada, durante 30 días", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [sinRespuesta] });
    const id = await emitir(tr, doble);
    await registrarSunat(tr);
    expect(await porRevisar(tr.origen.localId)).toBe(0);
    await procesar(id, doble);
    expect(await porRevisar(tr.origen.localId)).toBe(1);
    expect((await listar(admin, tr.origen.localId)).find((g) => g.id === id)?.porRevisar).toBe(
      "duplicada",
    );
    // La de SUNAT, sin enviar, vence al día siguiente: a los 31 días solo queda ella.
    const luego = await listar(admin, tr.origen.localId, { estado: "por_revisar" }, enDias(31));
    expect(luego.map((g) => g.porRevisar)).toEqual(["vencida"]);
  });

  it("una sustituida que nunca llegó a Nubefact ya terminó: no avisa ni se muestra detenida", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({ emitir: [falloGuia(20)] });
    const id = await emitir(tr, doble);
    expect(await porRevisar(tr.origen.localId)).toBe(1);
    await registrarSunat(tr);
    expect(await porRevisar(tr.origen.localId)).toBe(0);
    const { guia } = await leerDetalleGuia(admin, id, { ahora: AHORA });
    expect(guia).toMatchObject({ estado: "sustituida", detenida: null });
  });

  it("avisa solo a quien puede actuar sobre el local de partida", async () => {
    const tr = await transferenciaA(admin);
    await emitir(tr, proveedorDeGuias({ emitir: [falloGuia(20)] }));
    // La encargada del destino la ve en la lista, sin el motivo, y no le avisa.
    expect(await porRevisar(tr.destino.localId)).toBe(0);
    const destino = encargadaDe(tr.destino.localId);
    expect((await listarGuias(destino, {}, { ahora: AHORA }))[0]?.porRevisar).toBeNull();
    expect(await listarGuias(destino, { estado: "por_revisar" }, { ahora: AHORA })).toHaveLength(0);
    expect(await avisoGuiasPorRevisar(contador, { ahora: AHORA })).toBeGreaterThan(0);
    expect(await avisoGuiasPorRevisar(vendedora, { ahora: AHORA })).toBe(0);
  });
});

describe("detalle", () => {
  it("trae los intentos, sin datos del conductor en el mensaje", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({
      emitir: [falloGuia(20, `El documento ${CONDUCTOR.numeroDocumento} no es válido`)],
    });
    const id = await emitir(tr, doble);
    const d = await leerDetalleGuia(contador, id, { ahora: AHORA });
    expect(d.transferencia).toMatchObject({ id: tr.id, numero: tr.numero, estado: "borrador" });
    expect(d.guia).toMatchObject({ id, vista: "completa", detenida: "corregir" });
    expect(d.guias.puedeRegistrar).toBe(true);
    expect(d.intentos).toHaveLength(1);
    expect(d.intentos?.[0]).toMatchObject({ operacion: "emitir", exito: false, codigo: "20" });
    expect(JSON.stringify(d.intentos)).not.toContain(CONDUCTOR.numeroDocumento);
  });

  it("quien va a recibir no ve los intentos; de un local ajeno, nada", async () => {
    const tr = await transferenciaA(admin);
    const id = await emitir(tr);
    const d = await leerDetalleGuia(encargadaDe(tr.destino.localId), id, { ahora: AHORA });
    expect(d.guia.vista).toBe("recepcion");
    expect(d.intentos).toBeNull();
    const ajena = await localConSerie();
    expect(await codigoDe(leerDetalleGuia(encargadaDe(ajena.localId), id))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(leerDetalleGuia(admin, crypto.randomUUID()))).toBe("GUIA_NO_EXISTE");
  });
});
