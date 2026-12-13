// El filtro «Motivo» del reporte de devoluciones acepta los cuatro motivos de una devolución
// (entrega 5.2b): las de la web salen por «cancelacion» y «recojo_vencido».
import { describe, expect, it } from "vitest";
import { esquemaFiltrosDevoluciones } from "./servicio-reportes-devoluciones";

const base = { localId: null, desde: null, hasta: null, vendedoraId: null, sku: null };

describe("esquemaFiltrosDevoluciones: motivo", () => {
  it.each(["cambio", "falla", "cancelacion", "recojo_vencido"] as const)("acepta «%s»", (m) => {
    expect(esquemaFiltrosDevoluciones.parse({ ...base, motivo: m }).motivo).toBe(m);
  });

  it("un motivo desconocido se ignora (queda sin filtro)", () => {
    expect(esquemaFiltrosDevoluciones.parse({ ...base, motivo: "robo" }).motivo).toBeNull();
  });
});
