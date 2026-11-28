import type { DocumentoNubefact } from "@aspire/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crearProveedorFalso } from "./falso";

// El doble que usarán la integración y las e2e (facturacion.md, sección 9).

const DOC = {
  operacion: "generar_comprobante",
  tipo_de_comprobante: 2,
  serie: "B001",
  numero: 15,
  total_igv: "9.14",
  total: "59.90",
  fecha_de_emision: "27-11-2026",
  cliente_tipo_de_documento: "-",
  cliente_numero_de_documento: "00000000",
} as unknown as DocumentoNubefact;
const ID = { tipo_de_comprobante: 2, serie: "B001", numero: 15 } as const;

describe("crearProveedorFalso", () => {
  it("emite aceptado con hash y una cadena de QR con el formato de SUNAT", async () => {
    const { proveedor, emitidos } = crearProveedorFalso();
    const r = await proveedor.emitir(DOC);
    expect(r.ok && r.respuesta.aceptada_por_sunat).toBe(true);
    expect(r.ok && r.respuesta.cadena_para_codigo_qr).toBe(
      "20000000001 | 03 | B001 | 00000015 | 9.14 | 59.90 | 27-11-2026 | - | 00000000 | falso-2-B001-15 | ",
    );
    expect(emitidos.size).toBe(1);
  });

  it("el mismo documento dos veces: el segundo vuelve con el 23", async () => {
    const { proveedor } = crearProveedorFalso();
    await proveedor.emitir(DOC);
    const r = await proveedor.emitir(DOC);
    expect(!r.ok && r.fallo).toEqual({ tipo: "nubefact", codigo: 23 });
  });

  it("consultar lo que no se emitió: 24", async () => {
    const r = await crearProveedorFalso().proveedor.consultar(ID);
    expect(!r.ok && r.fallo).toEqual({ tipo: "nubefact", codigo: 24 });
  });

  it("respuesta «enviado»: la boleta queda sin respuesta y al consultar ya está aceptada", async () => {
    const { proveedor } = crearProveedorFalso({ respuesta: "enviado" });
    const emitida = await proveedor.emitir(DOC);
    expect(emitida.ok && emitida.respuesta.aceptada_por_sunat).toBe(false);
    expect(emitida.ok && emitida.respuesta.sunat_responsecode).toBeNull();
    const consultada = await proveedor.consultar(ID);
    expect(consultada.ok && consultada.respuesta.aceptada_por_sunat).toBe(true);
  });

  it("respuesta «rechazado»: código 2017 y sigue rechazado al consultar", async () => {
    const { proveedor, responderComo } = crearProveedorFalso();
    responderComo("rechazado");
    const r = await proveedor.emitir(DOC);
    expect(r.ok && r.respuesta.sunat_responsecode).toBe("2017");
    const c = await proveedor.consultar(ID);
    expect(c.ok && c.respuesta.aceptada_por_sunat).toBe(false);
  });

  it("fallos programados: se consumen en orden y luego vuelve a responder", async () => {
    const falso = crearProveedorFalso();
    falso.fallarProximas({ tipo: "timeout" }, 2);
    expect((await falso.proveedor.emitir(DOC)).ok).toBe(false);
    expect((await falso.proveedor.emitir(DOC)).ok).toBe(false);
    expect((await falso.proveedor.emitir(DOC)).ok).toBe(true);
    expect(falso.llamadas.map((l) => l.operacion)).toEqual(["emitir", "emitir", "emitir"]);
    // El timeout no guardó nada: el tercer intento fue el primero que llegó.
    expect(falso.emitidos.size).toBe(1);
  });

  it("baja: anular da un ticket y consultarla la da por aceptada", async () => {
    const { proveedor } = crearProveedorFalso();
    await proveedor.emitir(DOC);
    const anulada = await proveedor.anular({
      operacion: "generar_anulacion",
      ...ID,
      motivo: "Venta anulada",
      codigo_unico: "",
    });
    expect(anulada.ok && anulada.respuesta.sunat_ticket_numero).toMatch(/^\d+$/);
    const consulta = await proveedor.consultarAnulacion(ID);
    expect(consulta.ok && consulta.respuesta.aceptada_por_sunat).toBe(true);
  });

  it("anular lo que no se emitió: 24", async () => {
    const r = await crearProveedorFalso().proveedor.anular({
      operacion: "generar_anulacion",
      ...ID,
      motivo: "x",
      codigo_unico: "",
    });
    expect(!r.ok && r.fallo).toEqual({ tipo: "nubefact", codigo: 24 });
  });
});

describe("guarda de producción", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("con NODE_ENV=production no se crea, salvo que las e2e lo permitan", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => crearProveedorFalso()).toThrow(/producción/);
    vi.stubEnv("ASPIRE_PERMITIR_FALSO", "1");
    expect(() => crearProveedorFalso()).not.toThrow();
  });

  it("guarda una copia de lo emitido", async () => {
    const { proveedor, emitidos } = crearProveedorFalso();
    const doc = { ...DOC };
    await proveedor.emitir(doc);
    doc.total = "1.00";
    expect([...emitidos.values()][0]?.total).toBe("59.90");
  });
});
