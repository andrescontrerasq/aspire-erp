import { describe, expect, it } from "vitest";
import { avisoAlDesactivarLocal } from "./aviso-desactivar";

const nada = { porEntregar: 0, esperandoPago: 0, personalizacion: 0, turnosAbiertos: 0 };

describe("avisoAlDesactivarLocal (recojo-tienda.md, sección 8)", () => {
  it("DL-01: sin pendientes no hay aviso", () => {
    expect(avisoAlDesactivarLocal("TDA2", nada)).toBeNull();
  });

  it("DL-02: un pedido pagado, en singular", () => {
    expect(avisoAlDesactivarLocal("TDA2", { ...nada, porEntregar: 1 })).toBe(
      "TDA2 tiene pendiente:\n• 1 pedido pagado por despachar o recoger. Desactivar no impide atenderlos desde Pedidos.\n\n¿Desactivar igual?",
    );
  });

  it("DL-03: los cuatro tipos, cada uno con su línea", () => {
    const aviso = avisoAlDesactivarLocal("TDA2", {
      porEntregar: 3,
      esperandoPago: 2,
      personalizacion: 1,
      turnosAbiertos: 2,
    });
    expect(aviso).toContain("• 3 pedidos pagados por despachar o recoger.");
    expect(aviso).toContain("• 2 pedidos esperando pago.");
    expect(aviso).toContain("• 1 pedido de personalización sin entregar.");
    expect(aviso).toContain("• 2 turnos de caja abiertos.");
  });
});
