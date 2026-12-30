import { describe, expect, it } from "vitest";
import {
  armarDocumentoNubefact,
  lineaEnvioComprobante,
  type ComprobanteParaEmitir,
  type LineaParaEmitir,
} from ".";

// docs/modulos/facturacion.md, sección 14 (casos FG-01 a FG-13, aprobados el 2026-12-30).
// FG-04 (motivo por monto en el chat), FG-11 y FG-12 (nota y devolución) se prueban con la base
// en la entrega FG-B; aquí queda la regla de que una nota no lleva la línea gratuita.

const VARIOS = {
  tipoDocumento: "0",
  numeroDocumento: "00000000",
  nombre: "VARIOS",
  direccion: null,
} as const;

const CLIENTE_RUC = {
  tipoDocumento: "6",
  numeroDocumento: "20100070970",
  nombre: "Club Deportivo Los Andes S.A.C.",
  direccion: "Av. Arequipa 1234, Lince, Lima",
} as const;

function producto(total: string, baseImponible: string, igv: string): LineaParaEmitir {
  return {
    codigo: "2900000000017",
    descripcion: "Camiseta",
    unidadMedida: "NIU",
    cantidad: 1,
    precioUnitario: total,
    afectacionIgv: "10",
    baseImponible,
    igv,
    total,
  };
}

const C = producto("59.90", "50.76", "9.14");

function envio(tarifa: string, descuento: string): LineaParaEmitir {
  const linea = lineaEnvioComprobante({ tarifa, descuento });
  if (linea === null) throw new Error("Se esperaba una línea de envío.");
  return { ...linea, codigo: null };
}

function boleta(cambios: Partial<ComprobanteParaEmitir> = {}): ComprobanteParaEmitir {
  return {
    tipoDocumento: "03",
    serie: "B003",
    correlativo: 1,
    fechaEmision: "2026-12-30",
    cliente: VARIOS,
    baseImponible: "50.76",
    igv: "9.14",
    total: "59.90",
    referencia: null,
    motivoNota: null,
    correoCliente: null,
    lineas: [C, envio("11.80", "11.80")],
    ...cambios,
  };
}

describe("lineaEnvioComprobante", () => {
  it("FG-01 y FG-02: envío regalado, línea gratuita con la tarifa completa como valor", () => {
    expect(lineaEnvioComprobante({ tarifa: "11.80", descuento: "11.80" })).toEqual({
      descripcion: "Servicio de envío",
      unidadMedida: "ZZ",
      cantidad: 1,
      valorUnitario: "11.800000",
      precioUnitario: "11.80",
      afectacionIgv: "30",
      baseImponible: "0.00",
      igv: "0.00",
      total: "0.00",
      gratuita: true,
    });
    expect(lineaEnvioComprobante({ tarifa: "10.00", descuento: "10.00" })).toMatchObject({
      precioUnitario: "10.00",
      total: "0.00",
      gratuita: true,
    });
  });

  it("FG-05: envío pagado, línea gravada igual que hoy", () => {
    expect(lineaEnvioComprobante({ tarifa: "11.80", descuento: "0.00" })).toEqual({
      descripcion: "Servicio de envío",
      unidadMedida: "ZZ",
      cantidad: 1,
      valorUnitario: "10.000000",
      precioUnitario: "11.80",
      afectacionIgv: "10",
      baseImponible: "10.00",
      igv: "1.80",
      total: "11.80",
      gratuita: false,
    });
  });

  it("FG-06 a FG-08: sin tarifa (recojo, zona en 0.00 o 0.00 a mano) no hay línea", () => {
    expect(lineaEnvioComprobante({ tarifa: "0.00", descuento: "0.00" })).toBeNull();
  });

  it.each([
    ["descuento parcial", "11.80", "5.00"],
    ["descuento mayor que la tarifa", "11.80", "11.90"],
    ["descuento negativo", "11.80", "-1.00"],
    ["tarifa negativa", "-1.00", "0.00"],
  ])("el envío se cobra entero o se regala entero: %s", (_caso, tarifa, descuento) => {
    expect(() => lineaEnvioComprobante({ tarifa, descuento })).toThrow(
      expect.objectContaining({ codigo: "ENVIO_INVALIDO" }),
    );
  });
});

describe("armarDocumentoNubefact con envío gratuito", () => {
  it("FG-01 y FG-09: va como gratuita y no suma a ningún otro total", () => {
    const doc = armarDocumentoNubefact(boleta());
    expect(doc).toMatchObject({
      total_gravada: "50.76",
      total_inafecta: "",
      total_exonerada: "",
      total_gratuita: "11.80",
      total_igv: "9.14",
      total_descuento: "",
      total: "59.90",
    });
    expect(doc.items).toHaveLength(2);
    expect(doc.items[1]).toEqual({
      unidad_de_medida: "ZZ",
      codigo: "",
      codigo_producto_sunat: "",
      descripcion: "Servicio de envío",
      cantidad: "1",
      valor_unitario: "11.8000000000",
      precio_unitario: "11.80",
      descuento: "",
      subtotal: "11.80",
      tipo_de_igv: 20,
      igv: "0.00",
      total: "11.80",
      anticipo_regularizacion: false,
    });
  });

  it("FG-03: dos productos y envío gratis por monto", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        lineas: [
          producto("199.90", "169.41", "30.49"),
          producto("89.90", "76.19", "13.71"),
          envio("10.00", "10.00"),
        ],
        baseImponible: "245.60",
        igv: "44.20",
        total: "289.80",
      }),
    );
    expect(doc).toMatchObject({
      total_gravada: "245.60",
      total_gratuita: "10.00",
      total_igv: "44.20",
      total: "289.80",
    });
  });

  it("FG-05: con envío pagado no hay total_gratuita", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        lineas: [C, envio("11.80", "0.00")],
        baseImponible: "60.76",
        igv: "10.94",
        total: "71.70",
      }),
    );
    expect(doc).not.toHaveProperty("total_gratuita");
    expect(doc.items[1]).toMatchObject({ tipo_de_igv: 1, igv: "1.80", total: "11.80" });
  });

  it("FG-13: la factura lleva la misma línea", () => {
    const doc = armarDocumentoNubefact(
      boleta({ tipoDocumento: "01", serie: "F003", cliente: CLIENTE_RUC }),
    );
    expect(doc).toMatchObject({
      tipo_de_comprobante: 1,
      total_gratuita: "11.80",
      total: "59.90",
    });
  });

  it.each([
    ["valor 0.00", { precioUnitario: "0.00" }],
    ["base distinta de 0", { baseImponible: "11.80" }],
    ["IGV distinto de 0", { igv: "1.80" }],
    ["total distinto de 0", { total: "11.80" }],
    ["ICBPER distinto de 0", { impuestoBolsas: "0.50" }],
    ["afectación gravada", { afectacionIgv: "10" as const }],
    ["un producto", { unidadMedida: "NIU" as const }],
  ])("FG-10: línea gratuita con %s, rechazada", (_caso, cambios) => {
    const mala = { ...envio("11.80", "11.80"), ...cambios };
    expect(() => armarDocumentoNubefact(boleta({ lineas: [C, mala] }))).toThrow(
      expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }),
    );
  });

  it("FG-10: una línea que no es gratuita sigue sin poder ir en 0.00", () => {
    const cero = { ...envio("11.80", "11.80"), gratuita: false };
    expect(() => armarDocumentoNubefact(boleta({ lineas: [C, cero] }))).toThrow(
      expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }),
    );
  });

  it("FG-11 (regla 6): una nota de crédito no lleva la línea gratuita", () => {
    const nota = {
      tipoDocumento: "07",
      referencia: { tipoDocumento: "03", serie: "B003", correlativo: 1 },
      motivoNota: "01",
    } as const;
    expect(() => armarDocumentoNubefact(boleta(nota))).toThrow(
      expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }),
    );
    expect(armarDocumentoNubefact(boleta({ ...nota, lineas: [C] })).total).toBe("59.90");
  });
});
