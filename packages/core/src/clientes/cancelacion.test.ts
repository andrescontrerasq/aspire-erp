// Derecho de cancelación (docs/modulos/clientes.md, sección 14; aprobada el 2026-12-16): casos CA
// que son reglas puras. Los de base (CA-05 a CA-12) van en la integración de la 8.4b.
import { describe, expect, it } from "vitest";
import {
  CONFIRMACION_CANCELACION,
  diasHabilesRestantes,
  estadoSolicitudCancelacion,
  validarCancelacion,
  validarSolicitudCancelacion,
  venceSolicitudCancelacion,
  type FichaParaCancelar,
} from "./cancelacion";

const rosa: FichaParaCancelar = {
  tipoDocumento: "1",
  anonimizada: false,
  fusionadaEnId: null,
};
const base = {
  ficha: rosa,
  pendientes: [],
  saldoNotas: "0.00",
  saldoInformado: false,
  confirmacion: CONFIRMACION_CANCELACION,
};
const codigo = (f: () => unknown) => {
  try {
    f();
    return undefined;
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
};

describe("solicitud (C2)", () => {
  it("CA-01: por correo, con la verificación; el plazo son 10 días hábiles", () => {
    expect(() =>
      validarSolicitudCancelacion(
        {
          canal: "correo",
          verificacion: "Respondió desde el correo de su ficha",
          recibidaEl: "2026-12-16",
        },
        "2026-12-16",
      ),
    ).not.toThrow();
    // Miércoles 16 + 10 días hábiles (sin sábados ni domingos) = miércoles 30.
    expect(venceSolicitudCancelacion("2026-12-16", 10)).toBe("2026-12-30");
    expect(diasHabilesRestantes("2026-12-30", "2026-12-16")).toBe(10);
    expect(diasHabilesRestantes("2026-12-30", "2026-12-26")).toBe(3);
  });

  it("verificación corta, canal raro o fecha futura: rechazado", () => {
    const ok = { canal: "tienda" as const, verificacion: "DNI en mano", recibidaEl: "2026-12-16" };
    expect(
      codigo(() => validarSolicitudCancelacion({ ...ok, verificacion: "ok" }, "2026-12-16")),
    ).toBe("SOLICITUD_INVALIDA");
    expect(
      codigo(() => validarSolicitudCancelacion({ ...ok, recibidaEl: "2026-12-17" }, "2026-12-16")),
    ).toBe("SOLICITUD_INVALIDA");
  });

  it("CA-13: sin atender y pasado el plazo, vencida (aviso en rojo)", () => {
    expect(estadoSolicitudCancelacion({ vence: "2026-12-30", atendida: false }, "2026-12-30")).toBe(
      "pendiente",
    );
    expect(estadoSolicitudCancelacion({ vence: "2026-12-30", atendida: false }, "2026-12-31")).toBe(
      "vencida",
    );
    expect(estadoSolicitudCancelacion({ vence: "2026-12-30", atendida: true }, "2027-01-15")).toBe(
      "atendida",
    );
    expect(diasHabilesRestantes("2026-12-30", "2027-01-04")).toBe(0);
  });
});

describe("bloqueos (C4 a C6, C13)", () => {
  it("todo en orden: pasa", () => {
    expect(() => validarCancelacion(base)).not.toThrow();
  });

  it("CA-03: con un pedido por chat por pagar", () => {
    expect(
      codigo(() =>
        validarCancelacion({
          ...base,
          pendientes: [{ tipo: "pedido_mensaje", referencia: "pedido P-000123 por pagar" }],
        }),
      ),
    ).toBe("CLIENTE_CON_PENDIENTES");
  });

  it("CA-04: saldo en una nota vigente sin confirmar que se le informó", () => {
    expect(codigo(() => validarCancelacion({ ...base, saldoNotas: "40.00" }))).toBe(
      "SALDO_SIN_INFORMAR",
    );
    expect(() =>
      validarCancelacion({ ...base, saldoNotas: "40.00", saldoInformado: true }),
    ).not.toThrow();
  });

  it("CA-14: VARIOS no se anonimiza", () => {
    expect(
      codigo(() => validarCancelacion({ ...base, ficha: { ...rosa, tipoDocumento: "0" } })),
    ).toBe("CLIENTE_VARIOS");
  });

  it("ya anonimizada, o sin escribir ANONIMIZAR: rechazado", () => {
    expect(
      codigo(() => validarCancelacion({ ...base, ficha: { ...rosa, anonimizada: true } })),
    ).toBe("CLIENTE_YA_ANONIMIZADO");
    expect(codigo(() => validarCancelacion({ ...base, confirmacion: "anonimizar " }))).toBe(
      "CONFIRMACION_INVALIDA",
    );
    expect(() => validarCancelacion({ ...base, confirmacion: " ANONIMIZAR " })).not.toThrow();
  });
});
