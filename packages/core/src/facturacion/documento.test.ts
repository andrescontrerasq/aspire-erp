import { describe, expect, it } from "vitest";
import { documentoElectronico, type ComprobanteGuardado, type LineaComprobanteGuardada } from ".";
import { aTexto, monto, sumar } from "../dinero";
import type { ClienteDeVenta } from "../ventas";

// docs/modulos/facturacion.md, secciones 4 y 10. El documento usa los montos guardados de cada
// línea (no recalcula el IGV sobre el total) y la cabecera tiene que ser su suma.
// Valor unitario: sin IGV, sin ICBPER y antes del descuento, con 6 decimales.
// Descuento: sin IGV, = redondeo a 2 de (cantidad × valor unitario) − base.

const VARIOS: ClienteDeVenta = {
  tipoDocumento: "0",
  numeroDocumento: "00000000",
  nombre: "VARIOS",
  direccion: null,
};
const CON_DNI: ClienteDeVenta = {
  tipoDocumento: "1",
  numeroDocumento: "45678912",
  nombre: "Rosa Quispe",
  direccion: null,
};
const EMPRESA: ClienteDeVenta = {
  tipoDocumento: "6",
  numeroDocumento: "20601234565",
  nombre: "Club Deportivo Los Andes S.A.C.",
  direccion: "Av. Arequipa 1234, Lince",
};

const CAMISETAS: LineaComprobanteGuardada = {
  descripcion: "Camiseta Alianza 2026 M Azul",
  cantidad: 7,
  precioUnitario: "59.90",
  afectacionIgv: "10",
  baseImponible: "355.34",
  igv: "63.96",
  icbper: "0.00",
  total: "419.30",
};
const MEDIAS: LineaComprobanteGuardada = {
  descripcion: "Medias deportivas L Blanco",
  cantidad: 1,
  precioUnitario: "23.60",
  afectacionIgv: "10",
  baseImponible: "20.00",
  igv: "3.60",
  icbper: "0.00",
  total: "23.60",
};
const UNA_CAMISETA: LineaComprobanteGuardada = {
  ...CAMISETAS,
  cantidad: 1,
  baseImponible: "50.76",
  igv: "9.14",
  total: "59.90",
};
const BOLSA: LineaComprobanteGuardada = {
  descripcion: "Bolsa grande",
  cantidad: 1,
  precioUnitario: "1.00",
  afectacionIgv: "10",
  baseImponible: "0.42",
  igv: "0.08",
  icbper: "0.50",
  total: "1.00",
};

/** Boleta a VARIOS con la cabecera igual a la suma de las líneas. */
function boleta(
  lineas: LineaComprobanteGuardada[],
  cambios: Partial<ComprobanteGuardado> = {},
): ComprobanteGuardado {
  const suma = (campo: "baseImponible" | "igv" | "icbper" | "total") =>
    aTexto(sumar(...lineas.map((l) => monto(l[campo]))));
  return {
    tipo: "03",
    serie: "B001",
    correlativo: 15,
    fechaEmision: "2026-11-26",
    cliente: VARIOS,
    baseImponible: suma("baseImponible"),
    igv: suma("igv"),
    icbper: suma("icbper"),
    total: suma("total"),
    referencia: null,
    lineas,
    ...cambios,
  };
}

describe("documentoElectronico · boleta sin descuento", () => {
  it("copia la cabecera, suma los totales por afectación y agrega la leyenda", () => {
    const documento = documentoElectronico(boleta([CAMISETAS, MEDIAS]));
    expect(documento).toMatchObject({
      tipo: "03",
      serie: "B001",
      correlativo: 15,
      fechaEmision: "2026-11-26",
      moneda: "PEN",
      cliente: VARIOS,
      referencia: null,
      totales: {
        gravado: "375.34",
        exonerado: "0.00",
        inafecto: "0.00",
        igv: "67.56",
        icbper: "0.00",
        descuentos: "0.00",
        total: "442.90",
      },
      leyenda: "CUATROCIENTOS CUARENTA Y DOS CON 90/100 SOLES",
    });
  });

  it("cada línea lleva su valor unitario sin IGV (6 decimales) y descuento cero", () => {
    const { lineas } = documentoElectronico(boleta([CAMISETAS, MEDIAS]));
    expect(lineas).toEqual([
      {
        descripcion: "Camiseta Alianza 2026 M Azul",
        cantidad: 7,
        afectacionIgv: "10",
        valorUnitario: "50.762712",
        precioUnitario: "59.90",
        descuento: "0.00",
        baseImponible: "355.34",
        igv: "63.96",
        icbper: "0.00",
        total: "419.30",
      },
      {
        descripcion: "Medias deportivas L Blanco",
        cantidad: 1,
        afectacionIgv: "10",
        valorUnitario: "20.000000",
        precioUnitario: "23.60",
        descuento: "0.00",
        baseImponible: "20.00",
        igv: "3.60",
        icbper: "0.00",
        total: "23.60",
      },
    ]);
  });
});

describe("documentoElectronico · totales que no dividen exacto", () => {
  it("el IGV del documento es la suma de las líneas, no el 18% del total", () => {
    // Tres líneas de S/ 59.90: base 50.76 e IGV 9.14 cada una → 152.28 y 27.42.
    // Calculado sobre el total (179.70 ÷ 1.18) daría 152.29 y 27.41: no se hace.
    const { totales } = documentoElectronico(boleta([UNA_CAMISETA, UNA_CAMISETA, UNA_CAMISETA]));
    expect(totales).toMatchObject({ gravado: "152.28", igv: "27.42", total: "179.70" });
  });
});

describe("documentoElectronico · descuento", () => {
  it("declara el precio antes del descuento y el descuento sin IGV", () => {
    // 2 × 59.90 = 119.80 con descuento a S/ 100.00 (base 84.75, IGV 15.25).
    // Sin IGV: 2 × 50.762712 = 101.525… → 101.53; descuento = 101.53 − 84.75 = 16.78.
    const conDescuento: LineaComprobanteGuardada = {
      ...CAMISETAS,
      cantidad: 2,
      baseImponible: "84.75",
      igv: "15.25",
      total: "100.00",
    };
    const documento = documentoElectronico(boleta([conDescuento]));
    expect(documento.lineas[0]).toMatchObject({
      valorUnitario: "50.762712",
      precioUnitario: "59.90",
      descuento: "16.78",
      baseImponible: "84.75",
      total: "100.00",
    });
    expect(documento.totales).toMatchObject({ descuentos: "16.78", total: "100.00" });
  });
});

describe("documentoElectronico · bolsas con ICBPER", () => {
  it("el ICBPER va en su columna, fuera de la base y del IGV, y suma al total", () => {
    const documento = documentoElectronico(boleta([UNA_CAMISETA, BOLSA]));
    expect(documento.totales).toEqual({
      gravado: "51.18",
      exonerado: "0.00",
      inafecto: "0.00",
      igv: "9.22",
      icbper: "0.50",
      descuentos: "0.00",
      total: "60.90",
    });
    // Valor unitario de la bolsa: (1.00 − 0.50) ÷ 1.18 = 0.423728… → 0.423729
    expect(documento.lineas[1]).toMatchObject({
      valorUnitario: "0.423729",
      precioUnitario: "1.00",
      descuento: "0.00",
      icbper: "0.50",
    });
  });
});

describe("documentoElectronico · exonerado e inafecto", () => {
  it("van en su propio total, sin IGV, y el valor unitario es el precio", () => {
    const exonerada: LineaComprobanteGuardada = {
      ...CAMISETAS,
      cantidad: 2,
      afectacionIgv: "20",
      baseImponible: "119.80",
      igv: "0.00",
      total: "119.80",
    };
    const inafecta: LineaComprobanteGuardada = {
      ...MEDIAS,
      afectacionIgv: "30",
      baseImponible: "23.60",
      igv: "0.00",
    };
    const documento = documentoElectronico(boleta([exonerada, inafecta, MEDIAS]));
    expect(documento.totales).toMatchObject({
      gravado: "20.00",
      exonerado: "119.80",
      inafecto: "23.60",
      igv: "3.60",
      total: "167.00",
    });
    expect(documento.lineas[0]?.valorUnitario).toBe("59.900000");
  });
});

describe("documentoElectronico · cabecera que no cuadra", () => {
  it("no se envía si el total, la base, el IGV o el ICBPER de la cabecera no son la suma de las líneas", () => {
    const bien = boleta([CAMISETAS, MEDIAS]);
    for (const cambio of [
      { total: "442.80" },
      { baseImponible: "375.35" },
      { igv: "67.55" },
      { icbper: "0.50" },
    ]) {
      expect(() => documentoElectronico({ ...bien, ...cambio })).toThrow(
        expect.objectContaining({ codigo: "COMPROBANTE_DESCUADRADO" }),
      );
    }
  });

  it("una línea con total distinto de base + IGV + ICBPER tampoco", () => {
    expect(() => documentoElectronico(boleta([{ ...BOLSA, icbper: "0.40" }]))).toThrow(
      expect.objectContaining({ codigo: "COMPROBANTE_DESCUADRADO" }),
    );
  });

  it("sin líneas", () => {
    expect(() => documentoElectronico(boleta([]))).toThrow(
      expect.objectContaining({ codigo: "SIN_LINEAS" }),
    );
  });
});

describe("documentoElectronico · cliente", () => {
  it("boleta desde S/ 700.00 a VARIOS: no se envía", () => {
    const grande: LineaComprobanteGuardada = {
      ...UNA_CAMISETA,
      cantidad: 1,
      precioUnitario: "700.00",
      baseImponible: "593.22",
      igv: "106.78",
      total: "700.00",
    };
    expect(() => documentoElectronico(boleta([grande]))).toThrow(
      expect.objectContaining({ codigo: "CLIENTE_REQUERIDO" }),
    );
    expect(() => documentoElectronico(boleta([grande], { cliente: CON_DNI }))).not.toThrow();
  });

  it("factura solo a un cliente con RUC", () => {
    expect(() =>
      documentoElectronico(boleta([MEDIAS], { tipo: "01", serie: "F001", cliente: CON_DNI })),
    ).toThrow(expect.objectContaining({ codigo: "RUC_REQUERIDO" }));
    expect(() =>
      documentoElectronico(boleta([MEDIAS], { tipo: "01", serie: "F001", cliente: EMPRESA })),
    ).not.toThrow();
  });
});

describe("documentoElectronico · nota de crédito", () => {
  const referencia = { tipo: "03" as const, serie: "B001", correlativo: 15, motivo: "07" };

  it("parcial: solo las líneas devueltas, con la referencia y el motivo", () => {
    const documento = documentoElectronico(
      boleta([UNA_CAMISETA], { tipo: "07", serie: "B002", correlativo: 3, referencia }),
    );
    expect(documento).toMatchObject({
      tipo: "07",
      serie: "B002",
      referencia,
      totales: { gravado: "50.76", igv: "9.14", total: "59.90" },
      leyenda: "CINCUENTA Y NUEVE CON 90/100 SOLES",
    });
  });

  it("sin referencia no se envía", () => {
    expect(() =>
      documentoElectronico(boleta([UNA_CAMISETA], { tipo: "07", serie: "B002", referencia: null })),
    ).toThrow(expect.objectContaining({ codigo: "REFERENCIA_REQUERIDA" }));
  });

  it("la serie empieza con la letra del comprobante que corrige (B para boleta, F para factura)", () => {
    expect(() =>
      documentoElectronico(boleta([UNA_CAMISETA], { tipo: "07", serie: "F002", referencia })),
    ).toThrow(expect.objectContaining({ codigo: "SERIE_NO_CORRESPONDE" }));
  });

  it("una boleta o factura no lleva referencia", () => {
    expect(() => documentoElectronico(boleta([UNA_CAMISETA], { referencia }))).toThrow(
      expect.objectContaining({ codigo: "REFERENCIA_NO_CORRESPONDE" }),
    );
  });
});
