import type { GuiaNubefact } from "@aspire/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crearProveedorGuiasFalso } from "./falso";

// El doble de guías para la integración y las e2e (facturacion.md, 13.14).

const GUIA = {
  operacion: "generar_guia",
  tipo_de_comprobante: 7,
  serie: "T001",
  numero: 1,
  observaciones: "TR-000123",
} as unknown as GuiaNubefact;
const CONSULTA = { serie: "T001", numero: 1, conductor: null };

describe("crearProveedorGuiasFalso", () => {
  it("son dos pasos: emitir la deja sin respuesta y consultar la da por aceptada con QR", async () => {
    const { proveedor, emitidas, llamadas } = crearProveedorGuiasFalso();
    const emitida = await proveedor.emitirGuia(GUIA);
    expect(emitida.ok && emitida.respuesta).toMatchObject({
      tipo_de_comprobante: 7,
      serie: "T001",
      numero: 1,
      aceptada_por_sunat: false,
      sunat_responsecode: null,
      cadena_para_codigo_qr: "",
    });
    const consultada = await proveedor.consultarGuia(CONSULTA);
    expect(consultada.ok && consultada.respuesta.aceptada_por_sunat).toBe(true);
    expect(consultada.ok && consultada.respuesta.cadena_para_codigo_qr).toMatch(/^https:/);
    expect(emitidas.size).toBe(1);
    expect(llamadas.map((l) => l.operacion)).toEqual(["emitir", "consultar"]);
  });

  it("repetida: 23; desconocida: 24", async () => {
    const { proveedor } = crearProveedorGuiasFalso();
    const nada = await proveedor.consultarGuia(CONSULTA);
    expect(!nada.ok && nada.fallo).toEqual({ tipo: "nubefact", codigo: 24 });
    await proveedor.emitirGuia(GUIA);
    const otra = await proveedor.emitirGuia(GUIA);
    expect(!otra.ok && otra.fallo).toEqual({ tipo: "nubefact", codigo: 23 });
  });

  it("SUNAT puede observar, rechazar o no responder, y cambiar después", async () => {
    const falso = crearProveedorGuiasFalso({ respuesta: "enviado" });
    await falso.proveedor.emitirGuia(GUIA);
    const consultar = async () => {
      const r = await falso.proveedor.consultarGuia(CONSULTA);
      return r.ok && [r.respuesta.aceptada_por_sunat, r.respuesta.sunat_responsecode];
    };
    expect(await consultar()).toEqual([false, null]);
    falso.responderComo("rechazado");
    expect(await consultar()).toEqual([false, "2017"]);
    falso.responderComo("observado");
    expect(await consultar()).toEqual([true, "4000"]);
  });

  it("un fallo programado no guarda la guía; una respuesta perdida sí (GR-28)", async () => {
    const falso = crearProveedorGuiasFalso();
    falso.fallarProximas({ tipo: "red" });
    expect((await falso.proveedor.emitirGuia(GUIA)).ok).toBe(false);
    expect(falso.emitidas.size).toBe(0);
    falso.perderProximaRespuesta();
    const perdida = await falso.proveedor.emitirGuia(GUIA);
    expect(!perdida.ok && perdida.fallo).toEqual({ tipo: "timeout" });
    expect(falso.emitidas.size).toBe(1);
    const reintento = await falso.proveedor.emitirGuia(GUIA);
    expect(!reintento.ok && reintento.fallo).toEqual({ tipo: "nubefact", codigo: 23 });
  });
});

describe("guarda de producción", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("con NODE_ENV=production no se crea, salvo que las e2e lo permitan", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => crearProveedorGuiasFalso()).toThrow(/producción/);
    vi.stubEnv("ASPIRE_PERMITIR_FALSO", "1");
    expect(() => crearProveedorGuiasFalso()).not.toThrow();
  });
});
