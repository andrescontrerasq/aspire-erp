import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import { saldoPuntos } from "../puntos/reglas";
import {
  datosDeContactoFusion,
  fichaQueQuedaPropuesta,
  planPuntosFusion,
  planVinculoFusion,
  validarFusion,
  validarMotivoFusion,
  type FichaParaFusion,
} from "./fusion";

// docs/modulos/clientes.md, sección 13 (aprobada por Andrés el 2026-12-16): reglas F1 a F23 y
// casos FC-01 a FC-20. Aquí van las reglas puras; los casos de base de datos (FC-01, FC-02, FC-12,
// FC-14, FC-19, FC-20) van en la integración de la entrega 8.1b.

function codigoDe(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof ErrorDeNegocio ? e.codigo : "OTRO";
  }
}

const A: FichaParaFusion = {
  id: "a",
  tipoDocumento: "1",
  numeroDocumento: "41234567",
  activo: true,
  fusionadaEnId: null,
  compras: 5,
  creadoEn: new Date("2026-01-10T15:00:00Z"),
  vinculoWeb: null,
  telefono: null,
  correo: "rosa@ejemplo.pe",
  direccion: null,
};
const B: FichaParaFusion = {
  ...A,
  id: "b",
  numeroDocumento: "41234576",
  compras: 2,
  creadoEn: new Date("2026-03-01T15:00:00Z"),
  telefono: "987 654 321",
  correo: "otra@ejemplo.pe",
  direccion: "Av. Arequipa 123",
};
const VARIOS: FichaParaFusion = { ...A, id: "v", tipoDocumento: "0", numeroDocumento: "00000000" };
const SIN_PENDIENTES = { pendientes: [] };

describe("validarFusion (F4 a F9)", () => {
  it("dos fichas sin bloqueos se pueden unir", () => {
    expect(codigoDe(() => validarFusion({ origen: B, destino: A, ...SIN_PENDIENTES }))).toBeNull();
  });

  it("origen desactivado (la sobrante) también se une", () => {
    const bInactiva = { ...B, activo: false };
    expect(
      codigoDe(() => validarFusion({ origen: bInactiva, destino: A, ...SIN_PENDIENTES })),
    ).toBeNull();
  });

  it("FC-03: VARIOS no se une, ni como origen ni como destino", () => {
    expect(codigoDe(() => validarFusion({ origen: VARIOS, destino: A, ...SIN_PENDIENTES }))).toBe(
      "CLIENTE_VARIOS",
    );
    expect(codigoDe(() => validarFusion({ origen: B, destino: VARIOS, ...SIN_PENDIENTES }))).toBe(
      "CLIENTE_VARIOS",
    );
  });

  it("FC-04: una ficha no se une consigo misma", () => {
    expect(codigoDe(() => validarFusion({ origen: A, destino: A, ...SIN_PENDIENTES }))).toBe(
      "MISMA_FICHA",
    );
  });

  it("FC-05: una ficha ya absorbida no es origen ni destino", () => {
    const bUnida = { ...B, activo: false, fusionadaEnId: "a" };
    const c = { ...A, id: "c", numeroDocumento: "45678912" };
    expect(codigoDe(() => validarFusion({ origen: bUnida, destino: c, ...SIN_PENDIENTES }))).toBe(
      "CLIENTE_YA_FUSIONADO",
    );
    expect(codigoDe(() => validarFusion({ origen: c, destino: bUnida, ...SIN_PENDIENTES }))).toBe(
      "CLIENTE_YA_FUSIONADO",
    );
  });

  it("F5: la ficha que queda debe estar activa", () => {
    expect(
      codigoDe(() =>
        validarFusion({ origen: B, destino: { ...A, activo: false }, ...SIN_PENDIENTES }),
      ),
    ).toBe("CLIENTE_INACTIVO");
  });

  it("FC-06 y FC-07: con algo abierto no se une, y el mensaje dice qué", () => {
    let error: unknown;
    try {
      validarFusion({
        origen: B,
        destino: A,
        pendientes: [
          { tipo: "pedido_mensaje", referencia: "P-000123 por pagar" },
          { tipo: "canje", referencia: "canje de 250 puntos reservado" },
        ],
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDeNegocio);
    expect((error as ErrorDeNegocio).codigo).toBe("CLIENTE_CON_PENDIENTES");
    expect((error as ErrorDeNegocio).message).toContain("P-000123 por pagar");
    expect((error as ErrorDeNegocio).message).toContain("canje de 250 puntos reservado");
  });

  it("FC-08: un RUC 20 solo se une con otro RUC 20", () => {
    const empresa = { ...A, id: "e", tipoDocumento: "6" as const, numeroDocumento: "20601234565" };
    const otraEmpresa = { ...empresa, id: "e2", numeroDocumento: "20100070970" };
    expect(codigoDe(() => validarFusion({ origen: empresa, destino: A, ...SIN_PENDIENTES }))).toBe(
      "PERSONA_Y_EMPRESA",
    );
    expect(codigoDe(() => validarFusion({ origen: B, destino: empresa, ...SIN_PENDIENTES }))).toBe(
      "PERSONA_Y_EMPRESA",
    );
    expect(
      codigoDe(() => validarFusion({ origen: otraEmpresa, destino: empresa, ...SIN_PENDIENTES })),
    ).toBeNull();
  });

  it("FC-09: el DNI y su RUC 10 no se unen; con un RUC 10 de otro DNI, sí", () => {
    const ruc10 = { ...A, id: "r", tipoDocumento: "6" as const, numeroDocumento: "10412345678" };
    expect(codigoDe(() => validarFusion({ origen: ruc10, destino: A, ...SIN_PENDIENTES }))).toBe(
      "DNI_Y_SU_RUC",
    );
    expect(codigoDe(() => validarFusion({ origen: A, destino: ruc10, ...SIN_PENDIENTES }))).toBe(
      "DNI_Y_SU_RUC",
    );
    expect(
      codigoDe(() => validarFusion({ origen: ruc10, destino: B, ...SIN_PENDIENTES })),
    ).toBeNull();
  });

  it("FC-16: dos vínculos web a cuentas distintas no se unen; la misma cuenta o uno solo, sí", () => {
    const conWebA = { ...A, vinculoWeb: "web-1" };
    expect(
      codigoDe(() =>
        validarFusion({
          origen: { ...B, vinculoWeb: "web-2" },
          destino: conWebA,
          ...SIN_PENDIENTES,
        }),
      ),
    ).toBe("VINCULOS_WEB_DISTINTOS");
    expect(
      codigoDe(() => validarFusion({ origen: B, destino: conWebA, ...SIN_PENDIENTES })),
    ).toBeNull();
  });
});

describe("fichaQueQuedaPropuesta (F2)", () => {
  it("propone la de más compras", () => {
    expect(fichaQueQuedaPropuesta(B, A)).toBe("a");
  });
  it("si empatan, la más antigua", () => {
    expect(fichaQueQuedaPropuesta({ ...B, compras: 5 }, A)).toBe("a");
    expect(fichaQueQuedaPropuesta(A, { ...B, compras: 5, creadoEn: new Date("2025-12-01") })).toBe(
      "b",
    );
  });
});

describe("datosDeContactoFusion (F13)", () => {
  it("FC-17: por defecto se queda lo de la ficha que queda y lo vacío se llena con la absorbida", () => {
    const r = datosDeContactoFusion({ destino: A, origen: B });
    expect(r.datos).toEqual({
      telefono: "987 654 321",
      correo: "rosa@ejemplo.pe",
      direccion: "Av. Arequipa 123",
    });
    expect(r.cambian).toEqual(["telefono", "direccion"]);
  });

  it("el admin elige campo por campo", () => {
    const r = datosDeContactoFusion({
      destino: A,
      origen: B,
      elecciones: { correo: "origen", telefono: "destino" },
    });
    expect(r.datos).toEqual({
      telefono: null,
      correo: "otra@ejemplo.pe",
      direccion: "Av. Arequipa 123",
    });
    expect(r.cambian).toEqual(["correo", "direccion"]);
  });

  it("sin nada que cambiar no hay cambios", () => {
    const r = datosDeContactoFusion({ destino: B, origen: A });
    expect(r.cambian).toEqual([]);
  });
});

describe("planPuntosFusion (F11, FU-P4)", () => {
  it("sin cuentas, nada", () => {
    expect(planPuntosFusion({ origen: null, destino: null })).toEqual({
      accion: "ninguna",
      retiro: 0,
    });
  });

  it("solo la que queda tiene cuenta: nada que mover", () => {
    expect(planPuntosFusion({ origen: null, destino: { inscrita: true, saldo: 500 } })).toEqual({
      accion: "ninguna",
      retiro: 0,
    });
  });

  it("FC-10: solo la absorbida tiene cuenta: la cuenta pasa a la que queda", () => {
    expect(planPuntosFusion({ origen: { inscrita: true, saldo: 300 }, destino: null })).toEqual({
      accion: "mover_cuenta",
      retiro: 0,
    });
  });

  it("FC-11: las dos tienen cuenta: los movimientos pasan con sus fechas y los saldos se suman", () => {
    expect(
      planPuntosFusion({
        origen: { inscrita: true, saldo: 400 },
        destino: { inscrita: true, saldo: 500 },
      }),
    ).toEqual({ accion: "mover_movimientos", retiro: 0 });
    const ahora = new Date("2026-12-16T15:00:00Z");
    const enCuatroDias = new Date("2026-12-20T15:00:00Z");
    const deA = [{ puntos: 500, disponibleDesde: new Date("2026-10-01T15:00:00Z") }];
    const deB = [
      { puntos: 300, disponibleDesde: new Date("2026-09-01T15:00:00Z") },
      { puntos: 100, disponibleDesde: enCuatroDias },
    ];
    expect(saldoPuntos([...deA, ...deB], ahora)).toMatchObject({
      saldo: 900,
      porLiberar: 100,
      disponible: 800,
    });
    expect(saldoPuntos([...deA, ...deB], enCuatroDias)).toMatchObject({ disponible: 900 });
  });

  it("FC-13: la que queda estaba retirada: los 300 que llegan se pierden con «retiro»", () => {
    expect(
      planPuntosFusion({
        origen: { inscrita: true, saldo: 300 },
        destino: { inscrita: false, saldo: 0 },
      }),
    ).toEqual({ accion: "mover_movimientos", retiro: -300 });
  });

  it("la que queda retirada y la absorbida con saldo negativo: la deuda pasa sin retiro (PP-2)", () => {
    expect(
      planPuntosFusion({
        origen: { inscrita: true, saldo: -40 },
        destino: { inscrita: false, saldo: 0 },
      }),
    ).toEqual({ accion: "mover_movimientos", retiro: 0 });
  });

  it("la absorbida retirada y la que queda inscrita: la que queda sigue inscrita", () => {
    expect(
      planPuntosFusion({
        origen: { inscrita: false, saldo: 0 },
        destino: { inscrita: true, saldo: 200 },
      }),
    ).toEqual({ accion: "mover_movimientos", retiro: 0 });
  });
});

describe("planVinculoFusion (F12)", () => {
  it("FC-15: solo la absorbida tiene vínculo: pasa a la que queda", () => {
    expect(planVinculoFusion({ origen: "web-1", destino: null })).toBe("mover");
  });
  it("la misma cuenta en las dos: se cierra el de la absorbida", () => {
    expect(planVinculoFusion({ origen: "web-1", destino: "web-1" })).toBe("cerrar_origen");
  });
  it("sin vínculo en la absorbida, nada", () => {
    expect(planVinculoFusion({ origen: null, destino: "web-1" })).toBe("ninguno");
  });
});

describe("validarMotivoFusion (F20)", () => {
  it("de 5 a 300 caracteres, sin espacios de sobra", () => {
    expect(validarMotivoFusion("  DNI mal digitado  ")).toBe("DNI mal digitado");
    expect(codigoDe(() => validarMotivoFusion("abc "))).toBe("MOTIVO_INVALIDO");
    expect(codigoDe(() => validarMotivoFusion("x".repeat(301)))).toBe("MOTIVO_INVALIDO");
    expect(validarMotivoFusion("x".repeat(300))).toHaveLength(300);
  });
});
