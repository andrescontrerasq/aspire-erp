import { describe, expect, it } from "vitest";
import { vendedoraQueAtendio } from ".";
import type { Actor } from "../acceso";

// docs/modulos/pos.md, sección 4, y la revisión (punto 1): la venta guarda quién cobró
// (`created_by`) y quién atendió (`vendedora_id`).
const TIENDA = "local-tienda-1";
const AHORA = new Date("2026-11-20T15:00:00Z");

function actor(id: string, rol: Actor["rol"], locales: string[] = [TIENDA], activo = true): Actor {
  return { id, rol, locales, activo, vigenteHasta: null };
}

const cobra = actor("u-cobra", "vendedora");

describe("vendedoraQueAtendio", () => {
  it("por defecto atendió quien cobra", () => {
    expect(vendedoraQueAtendio({ cobra, elegida: null, localId: TIENDA, ahora: AHORA })).toBe(
      "u-cobra",
    );
  });

  it("otra vendedora de la tienda (o la encargada) puede figurar como quien atendió", () => {
    expect(
      vendedoraQueAtendio({
        cobra,
        elegida: actor("u-piso", "vendedora"),
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).toBe("u-piso");
    expect(
      vendedoraQueAtendio({
        cobra,
        elegida: actor("u-encargada", "encargada"),
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).toBe("u-encargada");
  });

  it("rechaza a una vendedora de otra tienda, a una inactiva y a quien no vende", () => {
    const rechazadas = [
      actor("u-otra-tienda", "vendedora", ["local-tienda-2"]),
      actor("u-inactiva", "vendedora", [TIENDA], false),
      actor("u-contador", "contador", []),
      actor("u-operaciones", "operaciones", []),
    ];
    for (const elegida of rechazadas) {
      expect(() => vendedoraQueAtendio({ cobra, elegida, localId: TIENDA, ahora: AHORA })).toThrow(
        expect.objectContaining({ codigo: "VENDEDORA_INVALIDA" }),
      );
    }
  });
});
