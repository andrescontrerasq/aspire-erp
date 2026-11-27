import { describe, expect, it } from "vitest";
import { montoEnLetras } from ".";

// docs/modulos/facturacion.md, sección 10: importe en letras del comprobante (leyenda de SUNAT).
// En mayúsculas, con tildes, «CON nn/100 SOLES» y sin el prefijo «SON:».

describe("montoEnLetras · unidades y decenas", () => {
  it("menos de un sol", () => {
    expect(montoEnLetras("0.50")).toBe("CERO CON 50/100 SOLES");
  });

  it("uno y los números de una palabra", () => {
    expect(montoEnLetras("1.00")).toBe("UNO CON 00/100 SOLES");
    expect(montoEnLetras("15.00")).toBe("QUINCE CON 00/100 SOLES");
    expect(montoEnLetras("16.00")).toBe("DIECISÉIS CON 00/100 SOLES");
    expect(montoEnLetras("20.00")).toBe("VEINTE CON 00/100 SOLES");
  });

  it("del 21 al 29 en una palabra, con tilde donde va", () => {
    expect(montoEnLetras("21.90")).toBe("VEINTIUNO CON 90/100 SOLES");
    expect(montoEnLetras("22.00")).toBe("VEINTIDÓS CON 00/100 SOLES");
    expect(montoEnLetras("26.00")).toBe("VEINTISÉIS CON 00/100 SOLES");
  });

  it("desde el 31, con «Y»", () => {
    expect(montoEnLetras("59.90")).toBe("CINCUENTA Y NUEVE CON 90/100 SOLES");
    expect(montoEnLetras("99.99")).toBe("NOVENTA Y NUEVE CON 99/100 SOLES");
  });
});

describe("montoEnLetras · centenas", () => {
  it("cien solo; ciento con algo detrás", () => {
    expect(montoEnLetras("100.00")).toBe("CIEN CON 00/100 SOLES");
    expect(montoEnLetras("101.00")).toBe("CIENTO UNO CON 00/100 SOLES");
  });

  it("las centenas irregulares", () => {
    expect(montoEnLetras("419.30")).toBe("CUATROCIENTOS DIECINUEVE CON 30/100 SOLES");
    expect(montoEnLetras("555.00")).toBe("QUINIENTOS CINCUENTA Y CINCO CON 00/100 SOLES");
    expect(montoEnLetras("700.00")).toBe("SETECIENTOS CON 00/100 SOLES");
    expect(montoEnLetras("999.99")).toBe("NOVECIENTOS NOVENTA Y NUEVE CON 99/100 SOLES");
  });
});

describe("montoEnLetras · miles y millones", () => {
  it("mil (no «un mil»)", () => {
    expect(montoEnLetras("1000.00")).toBe("MIL CON 00/100 SOLES");
    expect(montoEnLetras("1001.00")).toBe("MIL UNO CON 00/100 SOLES");
    expect(montoEnLetras("2500.90")).toBe("DOS MIL QUINIENTOS CON 90/100 SOLES");
  });

  it("«UN» delante de MIL y MILLÓN (veintiún mil, ciento un mil)", () => {
    expect(montoEnLetras("21000.00")).toBe("VEINTIÚN MIL CON 00/100 SOLES");
    expect(montoEnLetras("31000.00")).toBe("TREINTA Y UN MIL CON 00/100 SOLES");
    expect(montoEnLetras("101000.00")).toBe("CIENTO UN MIL CON 00/100 SOLES");
    expect(montoEnLetras("1000000.00")).toBe("UN MILLÓN CON 00/100 SOLES");
  });

  it("millones en plural", () => {
    expect(montoEnLetras("2350000.00")).toBe(
      "DOS MILLONES TRESCIENTOS CINCUENTA MIL CON 00/100 SOLES",
    );
    expect(montoEnLetras("999999999.99")).toBe(
      "NOVECIENTOS NOVENTA Y NUEVE MILLONES NOVECIENTOS NOVENTA Y NUEVE MIL NOVECIENTOS NOVENTA Y NUEVE CON 99/100 SOLES",
    );
  });
});

describe("montoEnLetras · montos que no se aceptan", () => {
  it("más de 2 decimales, negativo o desde mil millones", () => {
    for (const valor of ["12.345", "-1.00", "1000000000.00"]) {
      expect(() => montoEnLetras(valor)).toThrow(
        expect.objectContaining({ codigo: "MONTO_INVALIDO" }),
      );
    }
  });
});
