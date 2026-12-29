// C23 (docs/modulos/clientes.md, sección 14.8; aprobada el 2026-12-29): los cupones que la persona
// podría volver a usar al borrarse su documento, y CA-35 y CA-36 sobre las reglas del uso.
import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import type { CuponParaUso, UsoCupon } from "./tipos";
import { cuponesReutilizables, validarUsoCupon } from "./uso";

const AHORA = new Date("2027-01-10T15:00:00-05:00");
const LUCIA = { tipo: "1", numero: "45678912" };
const cupon = (extra: Partial<CuponParaUso> = {}): CuponParaUso => ({
  id: "c1",
  codigo: "UNOXDNI",
  estado: "activo",
  aprobadoBajoCosto: false,
  tipo: "porcentaje",
  valor: "10.00",
  alcance: "pedido",
  categoriaId: null,
  marcaId: null,
  canalWeb: true,
  canalTienda: true,
  canalChat: true,
  vigenteDesde: null,
  vigenteHasta: null,
  usosMaximos: null,
  usosPorDocumento: 1,
  compraMinima: null,
  topeDescuento: null,
  ...extra,
});
const uso = (extra: Partial<UsoCupon> = {}): UsoCupon => ({
  estado: "consumido",
  venceEn: null,
  tipoDocumento: LUCIA.tipo,
  numeroDocumento: LUCIA.numero,
  ...extra,
});
const borrado = uso({ tipoDocumento: null, numeroDocumento: null });
const lista = (c: CuponParaUso, usosDeLaPersona: UsoCupon[], usosVivos = 1) =>
  cuponesReutilizables([{ cupon: c, usosDeLaPersona, usosVivos }], AHORA);

describe("cupones que se podrían volver a usar (C23)", () => {
  it("CA-34: avisa del cupón de un uso por documento que ya usó", () => {
    expect(lista(cupon(), [uso()])).toEqual(["UNOXDNI"]);
  });

  it("no avisa si no se puede volver a usar o si borrar no cambia nada", () => {
    expect(lista(cupon({ usosPorDocumento: null }), [uso()])).toEqual([]);
    expect(lista(cupon({ estado: "desactivado" }), [uso()])).toEqual([]);
    expect(lista(cupon({ vigenteHasta: AHORA }), [uso()])).toEqual([]);
    expect(lista(cupon({ usosMaximos: 100 }), [uso()], 100)).toEqual([]);
    const liberado = uso({ estado: "liberado" });
    expect(lista(cupon(), [liberado], 0)).toEqual([]);
  });
});

describe("el límite después de borrar el documento (C22)", () => {
  const validar = (c: CuponParaUso, usos: UsoCupon[], documento = LUCIA) => {
    try {
      validarUsoCupon({ cupon: c, canal: "tienda", ahora: AHORA, documento, usos });
      return "aplica";
    } catch (e) {
      return e instanceof ErrorDeNegocio ? e.codigo : "otro";
    }
  };

  it("CA-35: antes de borrar, CUPON_YA_USADO; después, aplica", () => {
    expect(validar(cupon(), [uso()])).toBe("CUPON_YA_USADO");
    expect(validar(cupon(), [borrado])).toBe("aplica");
  });

  it("CA-36: el uso sin documento sigue contando en el total de 100", () => {
    const usos = [
      borrado,
      ...Array.from({ length: 99 }, (_, i) => uso({ numeroDocumento: String(10_000_000 + i) })),
    ];
    expect(validar(cupon({ usosMaximos: 100 }), usos, { tipo: "1", numero: "40123456" })).toBe(
      "CUPON_AGOTADO",
    );
  });
});
