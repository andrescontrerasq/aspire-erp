import type { ResultadoEnvio, SiguientePaso } from "@aspire/core";
import { describe, expect, it, vi } from "vitest";
import { manejarConciliar, manejarEmitir, type DependenciasFacturacion } from "./facturacion";

const ID = "6f1c2b8e-4a5d-4e6f-9a7b-1c2d3e4f5a6b";
const OTRO = "0b7e3c1a-2d4f-4a6b-8c9d-0e1f2a3b4c5d";

function dependencias(siguiente: SiguientePaso, enCola: Set<string> = new Set(), pausada = false) {
  const send = vi.fn((_name: string, data: { comprobanteId: string }): Promise<string | null> =>
    Promise.resolve(enCola.has(data.comprobanteId) ? null : `trabajo-${data.comprobanteId}`),
  );
  const resultado: ResultadoEnvio = {
    comprobanteId: ID,
    estado: "pendiente",
    hash: null,
    qrCadena: null,
    siguiente,
  };
  const deps = {
    cola: { send },
    procesar: vi.fn(() => Promise.resolve(resultado)),
    listarPorConciliar: vi.fn(() =>
      Promise.resolve([{ comprobanteId: ID }, { comprobanteId: OTRO }]),
    ),
    alertar: vi.fn(),
    pausar: vi.fn(() => Promise.resolve()),
    colaPausada: vi.fn(() => Promise.resolve(pausada)),
    ahora: () => new Date("2026-11-27T15:00:00Z"),
    creadosDesde: new Date("2026-11-27T05:00:00Z"),
  } satisfies DependenciasFacturacion;
  return deps;
}

describe("manejarEmitir", () => {
  it("termina sin encolar cuando el comprobante quedó listo", async () => {
    const d = dependencias({ tipo: "nada" });
    await manejarEmitir(d, { comprobanteId: ID });
    expect(d.procesar).toHaveBeenCalledWith(ID);
    expect(d.cola.send).not.toHaveBeenCalled();
  });

  it("vuelve a encolar con la espera que pide core y el id como clave", async () => {
    const d = dependencias({ tipo: "reintentar", esperaMs: 60_000 });
    await manejarEmitir(d, { comprobanteId: ID });
    expect(d.cola.send).toHaveBeenCalledWith(
      "emitir_comprobante",
      { comprobanteId: ID },
      { singletonKey: ID, startAfter: 60 },
    );
  });

  it("encola la baja enseguida", async () => {
    const d = dependencias({ tipo: "dar_de_baja" });
    await manejarEmitir(d, { comprobanteId: ID });
    expect(d.cola.send).toHaveBeenCalledWith(
      "emitir_comprobante",
      { comprobanteId: ID },
      { singletonKey: ID },
    );
  });

  it("alerta sin encolar si el comprobante quedó detenido", async () => {
    const d = dependencias({ tipo: "detenido", motivo: "corregir" });
    await manejarEmitir(d, { comprobanteId: ID });
    expect(d.alertar).toHaveBeenCalledWith(ID, "corregir");
    expect(d.cola.send).not.toHaveBeenCalled();
    expect(d.pausar).not.toHaveBeenCalled();
  });

  it("pausa la cola ante un fallo de cuenta o configuración", async () => {
    const d = dependencias({ tipo: "detenido", motivo: "pausar_cola" });
    await manejarEmitir(d, { comprobanteId: ID });
    expect(d.pausar).toHaveBeenCalledWith(ID, "pausar_cola");
    expect(d.cola.send).not.toHaveBeenCalled();
  });

  it("con la cola pausada termina sin enviar ni encolar: la revisión lo retoma al reanudar", async () => {
    const d = dependencias({ tipo: "nada" }, new Set(), true);
    await manejarEmitir(d, { comprobanteId: ID });
    expect(d.procesar).not.toHaveBeenCalled();
    expect(d.cola.send).not.toHaveBeenCalled();
  });

  it("rechaza datos que no traen un id válido, sin llamar a core", async () => {
    const d = dependencias({ tipo: "nada" });
    await expect(manejarEmitir(d, { comprobanteId: "x" })).rejects.toThrow();
    expect(d.procesar).not.toHaveBeenCalled();
  });

  it("no se traga un error de core: pg-boss reintenta el trabajo", async () => {
    const d = dependencias({ tipo: "nada" });
    d.procesar.mockRejectedValueOnce(new Error("la base no responde"));
    await expect(manejarEmitir(d, { comprobanteId: ID })).rejects.toThrow("la base no responde");
  });
});

describe("manejarConciliar", () => {
  it("encola cada comprobante sin terminar con un minuto sin intento", async () => {
    const d = dependencias({ tipo: "nada" });
    expect(await manejarConciliar(d)).toBe(2);
    expect(d.listarPorConciliar).toHaveBeenCalledWith({
      ahora: new Date("2026-11-27T15:00:00Z"),
      minutos: 1,
      creadosDesde: new Date("2026-11-27T05:00:00Z"),
    });
  });

  it("con la cola pausada no encola nada", async () => {
    const d = dependencias({ tipo: "nada" }, new Set(), true);
    expect(await manejarConciliar(d)).toBe(0);
    expect(d.listarPorConciliar).not.toHaveBeenCalled();
    expect(d.cola.send).not.toHaveBeenCalled();
  });

  it("no cuenta los que ya tenían un trabajo esperando", async () => {
    const d = dependencias({ tipo: "nada" }, new Set([ID]));
    expect(await manejarConciliar(d)).toBe(1);
  });
});
