import type { ResultadoEnvioGuia } from "@aspire/core";
import { describe, expect, it, vi } from "vitest";
import { encolarGuias, manejarGuia, type DependenciasGuias } from "./guias";

const ID = "6f1c2b8e-4a5d-4e6f-9a7b-1c2d3e4f5a6b";
const OTRO = "0b7e3c1a-2d4f-4a6b-8c9d-0e1f2a3b4c5d";

function dependencias(
  cambios: {
    siguiente?: ResultadoEnvioGuia["siguiente"];
    dosGuias?: boolean;
    pausada?: boolean;
    activa?: boolean;
    enCola?: string[];
  } = {},
) {
  return {
    cola: {
      send: vi.fn((_nombre: string, datos: { guiaId: string }) =>
        Promise.resolve(cambios.enCola?.includes(datos.guiaId) ? null : "trabajo"),
      ),
    },
    procesar: vi.fn(() =>
      Promise.resolve<ResultadoEnvioGuia>({
        guiaId: ID,
        numero: "T001-1",
        estado: "enviado",
        siguiente: cambios.siguiente ?? { tipo: "consultar", esperaMs: 5_000 },
        dosGuias: cambios.dosGuias ?? false,
      }),
    ),
    listar: vi.fn(() => Promise.resolve([{ guiaId: ID }, { guiaId: OTRO }])),
    alertar: vi.fn(),
    colaPausada: () => Promise.resolve(cambios.pausada ?? false),
    activa: () => cambios.activa ?? true,
    ahora: () => new Date("2027-01-15T15:00:00Z"),
  } satisfies DependenciasGuias;
}

describe("encolarGuias", () => {
  it("encola las que ya les toca, una vez cada una", async () => {
    const d = dependencias({ enCola: [OTRO] });
    expect(await encolarGuias(d)).toBe(1);
    expect(d.listar).toHaveBeenCalledWith({ ahora: new Date("2027-01-15T15:00:00Z") });
    expect(d.cola.send).toHaveBeenCalledWith("emitir_guia", { guiaId: ID }, { singletonKey: ID });
  });

  it("apagada (GR-P12) o con la cola común pausada, no encola ni busca", async () => {
    for (const d of [dependencias({ activa: false }), dependencias({ pausada: true })]) {
      expect(await encolarGuias(d)).toBe(0);
      expect(d.listar).not.toHaveBeenCalled();
    }
  });
});

describe("manejarGuia", () => {
  it("procesa la guía; el siguiente intento queda en la base, no en la cola", async () => {
    const d = dependencias();
    await manejarGuia(d, { guiaId: ID });
    expect(d.procesar).toHaveBeenCalledWith(ID);
    expect(d.cola.send).not.toHaveBeenCalled();
    expect(d.alertar).not.toHaveBeenCalled();
  });

  it("un trabajo tomado con la cola pausada, o ya apagada, no llama a Nubefact", async () => {
    for (const d of [dependencias({ activa: false }), dependencias({ pausada: true })]) {
      await manejarGuia(d, { guiaId: ID });
      expect(d.procesar).not.toHaveBeenCalled();
    }
  });

  it("avisa si quedó detenida o si SUNAT aceptó dos", async () => {
    const detenida = dependencias({ siguiente: { tipo: "detenido", motivo: "corregir" } });
    await manejarGuia(detenida, { guiaId: ID });
    expect(detenida.alertar).toHaveBeenCalledWith(ID, "corregir");
    const doble = dependencias({ siguiente: { tipo: "nada" }, dosGuias: true });
    await manejarGuia(doble, { guiaId: ID });
    expect(doble.alertar).toHaveBeenCalledWith(ID, "dos_guias");
  });

  it("un trabajo con datos de otra forma no se procesa", async () => {
    await expect(manejarGuia(dependencias(), { guiaId: "x" })).rejects.toThrow();
  });
});
