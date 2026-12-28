import { describe, expect, it } from "vitest";
import { aTexto, monto, multiplicar, restar } from "../dinero";
import { armarDocumentoNubefact, type ComprobanteParaEmitir, type LineaParaEmitir } from ".";

// docs/modulos/facturacion.md, secciones 3 y 4 (y la revisión del 2026-11-27).
// El documento se arma desde lo que el POS ya guardó en `comprobante` y `comprobante_linea`:
// se transcribe, nunca se recalcula. Los montos salen como texto; el adaptador de
// `packages/sunat` los escribe como números JSON sin pasar por `float`.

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

/** Polo 59.90, 1 unidad, sin descuento, gravado. */
const LINEA_POLO: LineaParaEmitir = {
  codigo: "2900000000017",
  descripcion: "Polo Dry-Fit Negro M",
  unidadMedida: "NIU",
  cantidad: 1,
  precioUnitario: "59.90",
  afectacionIgv: "10",
  baseImponible: "50.76",
  igv: "9.14",
  total: "59.90",
};

function boleta(cambios: Partial<ComprobanteParaEmitir> = {}): ComprobanteParaEmitir {
  return {
    tipoDocumento: "03",
    serie: "B001",
    correlativo: 15,
    fechaEmision: "2026-11-27",
    cliente: VARIOS,
    baseImponible: "50.76",
    igv: "9.14",
    total: "59.90",
    referencia: null,
    motivoNota: null,
    correoCliente: null,
    lineas: [LINEA_POLO],
    ...cambios,
  };
}

describe("armarDocumentoNubefact: boleta simple", () => {
  it("transcribe cabecera, cliente VARIOS y la línea con su valor unitario a 10 decimales", () => {
    const doc = armarDocumentoNubefact(boleta());
    expect(doc).toMatchObject({
      operacion: "generar_comprobante",
      tipo_de_comprobante: 2,
      serie: "B001",
      numero: 15,
      sunat_transaction: 1,
      cliente_tipo_de_documento: "-",
      cliente_numero_de_documento: "00000000",
      cliente_denominacion: "VARIOS",
      cliente_direccion: "",
      cliente_email: "",
      fecha_de_emision: "27-11-2026",
      moneda: 1,
      porcentaje_de_igv: "18.00",
      total_gravada: "50.76",
      total_exonerada: "",
      total_inafecta: "",
      total_igv: "9.14",
      total_descuento: "",
      total: "59.90",
      documento_que_se_modifica_tipo: "",
      documento_que_se_modifica_serie: "",
      documento_que_se_modifica_numero: "",
      tipo_de_nota_de_credito: "",
      enviar_automaticamente_a_la_sunat: true,
      enviar_automaticamente_al_cliente: false,
      cancelado: true,
    });
    expect(doc.items).toEqual([
      {
        unidad_de_medida: "NIU",
        codigo: "2900000000017",
        codigo_producto_sunat: "",
        descripcion: "Polo Dry-Fit Negro M",
        cantidad: "1",
        valor_unitario: "50.7627118644",
        precio_unitario: "59.90",
        descuento: "",
        subtotal: "50.76",
        tipo_de_igv: 1,
        igv: "9.14",
        total: "59.90",
        anticipo_regularizacion: false,
      },
    ]);
  });

  it("el correlativo va sin ceros a la izquierda y la serie tal cual", () => {
    const doc = armarDocumentoNubefact(boleta({ serie: "B002", correlativo: 1 }));
    expect(doc.serie).toBe("B002");
    expect(doc.numero).toBe(1);
  });

  it("la fecha de emisión (día en Lima, ya guardado) sale como DD-MM-AAAA", () => {
    expect(armarDocumentoNubefact(boleta({ fechaEmision: "2026-01-05" })).fecha_de_emision).toBe(
      "05-01-2026",
    );
  });
});

describe("descuento por línea (revisión 2026-11-27)", () => {
  // 3 × 39.90 = 119.70 con 10 % → 107.73 → el POS lo sube a 107.80.
  // Base 107.80 ÷ 1.18 = 91.3559… → 91.36; IGV 16.44.
  // valor_unitario = 39.90 ÷ 1.18 = 33.8135593220; × 3 = 101.4406… → 101.44.
  // descuento = 101.44 − 91.36 = 10.08 (base, sin IGV); subtotal = 91.36.
  const conDescuento: LineaParaEmitir = {
    codigo: "2900000000024",
    descripcion: "Short Running Azul L",
    unidadMedida: "NIU",
    cantidad: 3,
    precioUnitario: "39.90",
    afectacionIgv: "10",
    baseImponible: "91.36",
    igv: "16.44",
    total: "107.80",
  };

  it("convierte el descuento a base sin IGV con 2 decimales y el subtotal es la base guardada", () => {
    const doc = armarDocumentoNubefact(
      boleta({ lineas: [conDescuento], baseImponible: "91.36", igv: "16.44", total: "107.80" }),
    );
    expect(doc.items[0]).toMatchObject({
      cantidad: "3",
      valor_unitario: "33.8135593220",
      precio_unitario: "39.90",
      descuento: "10.08",
      subtotal: "91.36",
      igv: "16.44",
      total: "107.80",
    });
    expect(doc.total_descuento).toBe("10.08");
  });

  it("valor_unitario × cantidad − descuento queda a menos de medio céntimo del subtotal", () => {
    const doc = armarDocumentoNubefact(
      boleta({ lineas: [conDescuento], baseImponible: "91.36", igv: "16.44", total: "107.80" }),
    );
    const item = doc.items[0];
    if (!item) throw new Error("Falta la línea.");
    // 33.8135593220 × 3 − 10.08 = 91.360677966 → 91.36
    const calculado = restar(
      multiplicar(monto(item.valor_unitario), monto(item.cantidad)),
      monto(item.descuento),
    );
    expect(aTexto(calculado)).toBe(item.subtotal);
  });

  it("sin descuento, el descuento va vacío aunque la cantidad no divida exacto (3 × 19.90)", () => {
    const linea: LineaParaEmitir = {
      ...LINEA_POLO,
      cantidad: 3,
      precioUnitario: "19.90",
      baseImponible: "50.59",
      igv: "9.11",
      total: "59.70",
    };
    const doc = armarDocumentoNubefact(
      boleta({ lineas: [linea], baseImponible: "50.59", igv: "9.11", total: "59.70" }),
    );
    expect(doc.items[0]).toMatchObject({
      valor_unitario: "16.8644067797",
      descuento: "",
      subtotal: "50.59",
    });
    expect(doc.total_descuento).toBe("");
  });

  it("rechaza una línea cuyo total supera precio × cantidad (descuento negativo)", () => {
    const linea: LineaParaEmitir = {
      ...LINEA_POLO,
      total: "60.00",
      baseImponible: "50.85",
      igv: "9.15",
    };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "50.85", igv: "9.15", total: "60.00" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }));
  });
});

describe("cuadre de totales (regla 4.3)", () => {
  // 59.90 + 3 × 19.90 + 0.10: la suma de las líneas es la de la cabecera.
  const lineas: LineaParaEmitir[] = [
    LINEA_POLO,
    {
      ...LINEA_POLO,
      codigo: "2900000000031",
      descripcion: "Medias Pack x3",
      cantidad: 3,
      precioUnitario: "19.90",
      baseImponible: "50.59",
      igv: "9.11",
      total: "59.70",
    },
    {
      ...LINEA_POLO,
      codigo: "2900000000048",
      descripcion: "Pasador",
      precioUnitario: "0.10",
      baseImponible: "0.08",
      igv: "0.02",
      total: "0.10",
    },
  ];

  it("varias líneas: total_gravada, total_igv y total son la suma exacta de las líneas", () => {
    const doc = armarDocumentoNubefact(
      boleta({ lineas, baseImponible: "101.43", igv: "18.27", total: "119.70" }),
    );
    expect(doc.total_gravada).toBe("101.43");
    expect(doc.total_igv).toBe("18.27");
    expect(doc.total).toBe("119.70");
    expect(doc.items).toHaveLength(3);
  });

  it("un céntimo de diferencia en el IGV de la cabecera: no se envía (CUADRE_INVALIDO)", () => {
    // 119.70 ÷ 1.18 = 101.44 → si la cabecera se hubiera calculado sobre el total y no sumando
    // líneas, el IGV sería 18.26 y SUNAT lo rechazaría.
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas, baseImponible: "101.44", igv: "18.26", total: "119.70" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "CUADRE_INVALIDO" }));
  });

  it("el total de la cabecera distinto de la suma de las líneas: CUADRE_INVALIDO", () => {
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas, baseImponible: "101.43", igv: "18.27", total: "119.80" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "CUADRE_INVALIDO" }));
  });

  it("sin líneas: SIN_LINEAS", () => {
    expect(() => armarDocumentoNubefact(boleta({ lineas: [] }))).toThrow(
      expect.objectContaining({ codigo: "SIN_LINEAS" }),
    );
  });
});

describe("exonerado e inafecto (revisión 2026-11-27)", () => {
  it("cada afectación va a su total y con su tipo_de_igv; sin IGV, valor = precio", () => {
    const exonerada: LineaParaEmitir = {
      ...LINEA_POLO,
      codigo: "2900000000055",
      descripcion: "Libro de entrenamiento",
      precioUnitario: "45.00",
      afectacionIgv: "20",
      baseImponible: "45.00",
      igv: "0.00",
      total: "45.00",
    };
    const inafecta: LineaParaEmitir = {
      ...exonerada,
      codigo: "2900000000062",
      descripcion: "Inscripción carrera",
      precioUnitario: "30.00",
      afectacionIgv: "30",
      baseImponible: "30.00",
      total: "30.00",
    };
    const doc = armarDocumentoNubefact(
      boleta({
        lineas: [LINEA_POLO, exonerada, inafecta],
        baseImponible: "125.76",
        igv: "9.14",
        total: "134.90",
      }),
    );
    expect(doc.total_gravada).toBe("50.76");
    expect(doc.total_exonerada).toBe("45.00");
    expect(doc.total_inafecta).toBe("30.00");
    expect(doc.total_igv).toBe("9.14");
    expect(doc.total).toBe("134.90");
    expect(doc.items.map((i) => i.tipo_de_igv)).toEqual([1, 8, 9]);
    expect(doc.items[1]).toMatchObject({ valor_unitario: "45.0000000000", igv: "0.00" });
  });
});

describe("cliente (regla 4.4)", () => {
  it("boleta VARIOS en S/ 699.90: se arma", () => {
    const linea = {
      ...LINEA_POLO,
      precioUnitario: "699.90",
      baseImponible: "593.14",
      igv: "106.76",
      total: "699.90",
    };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "593.14", igv: "106.76", total: "699.90" }),
      ),
    ).not.toThrow();
  });

  it("boleta VARIOS en S/ 700.00: CLIENTE_REQUERIDO", () => {
    const linea = {
      ...LINEA_POLO,
      precioUnitario: "700.00",
      baseImponible: "593.22",
      igv: "106.78",
      total: "700.00",
    };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "593.22", igv: "106.78", total: "700.00" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "CLIENTE_REQUERIDO" }));
  });

  it("boleta con DNI: tipo 1 y el número tal cual", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        cliente: {
          tipoDocumento: "1",
          numeroDocumento: "45678912",
          nombre: "Ana Quispe",
          direccion: null,
        },
      }),
    );
    expect(doc.cliente_tipo_de_documento).toBe("1");
    expect(doc.cliente_numero_de_documento).toBe("45678912");
    expect(doc.cliente_denominacion).toBe("Ana Quispe");
  });

  it("carné de extranjería y pasaporte: tipos 4 y 7", () => {
    const ce = armarDocumentoNubefact(
      boleta({
        cliente: {
          tipoDocumento: "4",
          numeroDocumento: "001234567",
          nombre: "Luis Pérez",
          direccion: null,
        },
      }),
    );
    const pas = armarDocumentoNubefact(
      boleta({
        cliente: {
          tipoDocumento: "7",
          numeroDocumento: "AB123456",
          nombre: "John Smith",
          direccion: null,
        },
      }),
    );
    expect(ce.cliente_tipo_de_documento).toBe("4");
    expect(pas.cliente_tipo_de_documento).toBe("7");
  });

  it("factura con RUC y dirección: tipo de comprobante 1 y cliente tipo 6", () => {
    const doc = armarDocumentoNubefact(
      boleta({ tipoDocumento: "01", serie: "F001", cliente: CLIENTE_RUC }),
    );
    expect(doc.tipo_de_comprobante).toBe(1);
    expect(doc.cliente_tipo_de_documento).toBe("6");
    expect(doc.cliente_numero_de_documento).toBe("20100070970");
    expect(doc.cliente_direccion).toBe("Av. Arequipa 1234, Lince, Lima");
  });

  it("factura sin RUC: RUC_REQUERIDO", () => {
    expect(() =>
      armarDocumentoNubefact(boleta({ tipoDocumento: "01", serie: "F001", cliente: VARIOS })),
    ).toThrow(expect.objectContaining({ codigo: "RUC_REQUERIDO" }));
  });

  it("la serie debe corresponder al tipo: factura con serie B o boleta con serie F, SERIE_NO_CORRESPONDE", () => {
    expect(() =>
      armarDocumentoNubefact(boleta({ tipoDocumento: "01", serie: "B001", cliente: CLIENTE_RUC })),
    ).toThrow(expect.objectContaining({ codigo: "SERIE_NO_CORRESPONDE" }));
    expect(() => armarDocumentoNubefact(boleta({ serie: "F001" }))).toThrow(
      expect.objectContaining({ codigo: "SERIE_NO_CORRESPONDE" }),
    );
  });
});

describe("correo de la cliente (revisión 2026-11-27)", () => {
  it("con correo aceptado: va en cliente_email y Nubefact lo envía", () => {
    const doc = armarDocumentoNubefact(boleta({ correoCliente: "ana.quispe@correo.pe" }));
    expect(doc.cliente_email).toBe("ana.quispe@correo.pe");
    expect(doc.enviar_automaticamente_al_cliente).toBe(true);
  });

  it("sin correo: vacío y sin envío", () => {
    const doc = armarDocumentoNubefact(boleta({ correoCliente: null }));
    expect(doc.cliente_email).toBe("");
    expect(doc.enviar_automaticamente_al_cliente).toBe(false);
  });

  it("correo mal escrito: CORREO_INVALIDO", () => {
    expect(() => armarDocumentoNubefact(boleta({ correoCliente: "ana.quispe@" }))).toThrow(
      expect.objectContaining({ codigo: "CORREO_INVALIDO" }),
    );
  });
});

describe("nota de crédito", () => {
  // Devolución de 1 de las 3 unidades del short con descuento: el POS guardó 35.93
  // (base 30.45, IGV 5.48). valor_unitario 33.8135593220 → 33.81; descuento 33.81 − 30.45 = 3.36.
  const devuelta: LineaParaEmitir = {
    codigo: "2900000000024",
    descripcion: "Short Running Azul L",
    unidadMedida: "NIU",
    cantidad: 1,
    precioUnitario: "39.90",
    afectacionIgv: "10",
    baseImponible: "30.45",
    igv: "5.48",
    total: "35.93",
  };

  function nota(cambios: Partial<ComprobanteParaEmitir> = {}): ComprobanteParaEmitir {
    return boleta({
      tipoDocumento: "07",
      serie: "B001",
      correlativo: 3,
      referencia: { tipoDocumento: "03", serie: "B001", correlativo: 15 },
      motivoNota: "07",
      lineas: [devuelta],
      baseImponible: "30.45",
      igv: "5.48",
      total: "35.93",
      ...cambios,
    });
  }

  it("devolución parcial de una boleta: tipo 3, documento modificado y motivo 7 (por ítem)", () => {
    const doc = armarDocumentoNubefact(nota());
    expect(doc).toMatchObject({
      tipo_de_comprobante: 3,
      serie: "B001",
      numero: 3,
      documento_que_se_modifica_tipo: 2,
      documento_que_se_modifica_serie: "B001",
      documento_que_se_modifica_numero: 15,
      tipo_de_nota_de_credito: 7,
      total_gravada: "30.45",
      total_igv: "5.48",
      total: "35.93",
    });
    expect(doc.items[0]).toMatchObject({ descuento: "3.36", subtotal: "30.45" });
  });

  it("devolución total de una factura: documento modificado tipo 1 y motivo 6", () => {
    const doc = armarDocumentoNubefact(
      nota({
        serie: "F001",
        cliente: CLIENTE_RUC,
        referencia: { tipoDocumento: "01", serie: "F001", correlativo: 8 },
        motivoNota: "06",
        lineas: [LINEA_POLO],
        baseImponible: "50.76",
        igv: "9.14",
        total: "59.90",
      }),
    );
    expect(doc.documento_que_se_modifica_tipo).toBe(1);
    expect(doc.documento_que_se_modifica_serie).toBe("F001");
    expect(doc.documento_que_se_modifica_numero).toBe(8);
    expect(doc.tipo_de_nota_de_credito).toBe(6);
  });

  it("la nota por anulación de la operación (cancelar un pedido por chat) lleva el tipo 1", () => {
    const doc = armarDocumentoNubefact(
      nota({
        serie: "F003",
        cliente: CLIENTE_RUC,
        referencia: { tipoDocumento: "01", serie: "F003", correlativo: 2 },
        motivoNota: "01",
        lineas: [LINEA_POLO],
        baseImponible: "50.76",
        igv: "9.14",
        total: "59.90",
      }),
    );
    expect(doc.tipo_de_nota_de_credito).toBe(1);
  });

  it("la nota de una boleta con VARIOS se arma aunque la cliente no tenga documento", () => {
    expect(() => armarDocumentoNubefact(nota())).not.toThrow();
  });

  it("sin documento de referencia o sin motivo: NOTA_SIN_REFERENCIA", () => {
    expect(() => armarDocumentoNubefact(nota({ referencia: null }))).toThrow(
      expect.objectContaining({ codigo: "NOTA_SIN_REFERENCIA" }),
    );
    expect(() => armarDocumentoNubefact(nota({ motivoNota: null }))).toThrow(
      expect.objectContaining({ codigo: "NOTA_SIN_REFERENCIA" }),
    );
  });

  it("la serie de la nota debe empezar con la letra del documento que modifica", () => {
    expect(() => armarDocumentoNubefact(nota({ serie: "F001" }))).toThrow(
      expect.objectContaining({ codigo: "SERIE_NO_CORRESPONDE" }),
    );
  });

  it("una boleta o factura con documento de referencia: DATOS_INCONSISTENTES", () => {
    expect(() =>
      armarDocumentoNubefact(
        boleta({ referencia: { tipoDocumento: "03", serie: "B001", correlativo: 1 } }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }));
  });
});

describe("textos (regla 4.5)", () => {
  it("comillas dobles, tildes y eñes llegan intactas al JSON", () => {
    const linea = {
      ...LINEA_POLO,
      descripcion: 'Zapatilla "Runner" Niño Talla 38 — edición única',
    };
    const doc = armarDocumentoNubefact(boleta({ lineas: [linea] }));
    const ida = JSON.parse(JSON.stringify(doc)) as typeof doc;
    expect(ida.items[0]?.descripcion).toBe('Zapatilla "Runner" Niño Talla 38 — edición única');
  });

  it("saltos de línea, tabuladores y espacios repetidos se vuelven un espacio; se recortan los bordes", () => {
    const linea = { ...LINEA_POLO, descripcion: "  Polo\n\tDry-Fit   Negro\r\nM  " };
    const doc = armarDocumentoNubefact(boleta({ lineas: [linea] }));
    expect(doc.items[0]?.descripcion).toBe("Polo Dry-Fit Negro M");
  });

  it("descripción de más de 250 caracteres se corta en 250 (contando caracteres, no bytes)", () => {
    const linea = { ...LINEA_POLO, descripcion: "ñ".repeat(260) };
    const doc = armarDocumentoNubefact(boleta({ lineas: [linea] }));
    expect(doc.items[0]?.descripcion).toBe("ñ".repeat(250));
  });

  it("un emoji en el borde del corte no queda partido", () => {
    const linea = { ...LINEA_POLO, descripcion: "a".repeat(249) + "⚽⚽" };
    const doc = armarDocumentoNubefact(boleta({ lineas: [linea] }));
    expect(Array.from(doc.items[0]?.descripcion ?? "")).toHaveLength(250);
    expect(doc.items[0]?.descripcion.endsWith("⚽")).toBe(true);
  });

  it("nombre y dirección del cliente se cortan en 100 caracteres", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        tipoDocumento: "01",
        serie: "F001",
        cliente: { ...CLIENTE_RUC, nombre: "N".repeat(120), direccion: "D".repeat(130) },
      }),
    );
    expect(doc.cliente_denominacion).toHaveLength(100);
    expect(doc.cliente_direccion).toHaveLength(100);
  });

  it("descripción vacía después de limpiar: DESCRIPCION_VACIA", () => {
    const linea = { ...LINEA_POLO, descripcion: " \n\t " };
    expect(() => armarDocumentoNubefact(boleta({ lineas: [linea] }))).toThrow(
      expect.objectContaining({ codigo: "DESCRIPCION_VACIA" }),
    );
  });
});

describe("guardas de montos y datos (revisión de código del 2026-11-27)", () => {
  it("línea y cabecera con montos negativos: LINEA_INCONSISTENTE", () => {
    const linea = { ...LINEA_POLO, baseImponible: "-50.76", igv: "-9.14", total: "-59.90" };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "-50.76", igv: "-9.14", total: "-59.90" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }));
  });

  it("precio negativo: LINEA_INCONSISTENTE", () => {
    const linea = {
      ...LINEA_POLO,
      precioUnitario: "-59.90",
      baseImponible: "-50.76",
      igv: "-9.14",
      total: "-59.90",
    };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "-50.76", igv: "-9.14", total: "-59.90" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }));
  });

  it("línea en cero: LINEA_INCONSISTENTE", () => {
    const linea = { ...LINEA_POLO, baseImponible: "0.00", igv: "0.00", total: "0.00" };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "0.00", igv: "0.00", total: "0.00" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }));
  });

  it("línea gravada sin IGV: LINEA_INCONSISTENTE", () => {
    const linea = { ...LINEA_POLO, baseImponible: "59.90", igv: "0.00", total: "59.90" };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ lineas: [linea], baseImponible: "59.90", igv: "0.00", total: "59.90" }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }));
  });

  it("fecha que no existe (2026-13-45 o 2026-02-30): DATOS_INCONSISTENTES", () => {
    for (const fecha of ["2026-13-45", "2026-02-30"]) {
      expect(() => armarDocumentoNubefact(boleta({ fechaEmision: fecha })), fecha).toThrow(
        expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }),
      );
    }
  });

  it("nota con referencia de serie o correlativo inválidos: DATOS_INCONSISTENTES", () => {
    const base = {
      tipoDocumento: "07" as const,
      motivoNota: "07" as const,
    };
    expect(() =>
      armarDocumentoNubefact(
        boleta({ ...base, referencia: { tipoDocumento: "03", serie: "B01", correlativo: 15 } }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }));
    expect(() =>
      armarDocumentoNubefact(
        boleta({ ...base, referencia: { tipoDocumento: "03", serie: "F001", correlativo: 15 } }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }));
    expect(() =>
      armarDocumentoNubefact(
        boleta({ ...base, referencia: { tipoDocumento: "03", serie: "B001", correlativo: 0 } }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }));
  });
});

describe("armarDocumentoNubefact: canje de puntos (puntos.md, regla 11)", () => {
  // PT-18: una línea de S/ 100.00 con S/ 5.00 de canje → total 95.00, base 80.51, IGV 14.49.
  const conCanje: LineaParaEmitir = {
    ...LINEA_POLO,
    precioUnitario: "100.00",
    baseImponible: "80.51",
    igv: "14.49",
    total: "95.00",
  };

  it("el canje baja la línea como descuento y queda anotado en las observaciones", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        lineas: [conCanje],
        baseImponible: "80.51",
        igv: "14.49",
        total: "95.00",
        canjePuntos: { puntos: 250, monto: "5.00" },
      }),
    );
    expect(doc.items[0]).toMatchObject({ descuento: "4.24", subtotal: "80.51", total: "95.00" });
    expect(doc.total_descuento).toBe("4.24");
    expect(doc.observaciones).toBe(
      "Canje de puntos: S/ 5.00 (250 puntos), incluido en los descuentos.",
    );
  });

  it("sin canje, las observaciones van vacías", () => {
    expect(armarDocumentoNubefact(boleta()).observaciones).toBe("");
  });
});

// docs/modulos/personalizacion.md, 6.2 y 6.3 (PZ-11 y PZ-13): anticipo y su regularización.
describe("armarDocumentoNubefact: anticipo de personalización", () => {
  const ANTICIPO = {
    serie: "B001",
    correlativo: 20,
    baseImponible: "33.90",
    igv: "6.10",
    total: "40.00",
  };
  const LINEA_SERVICIO: LineaParaEmitir = {
    codigo: null,
    descripcion: "Sublimado nombre y número",
    unidadMedida: "ZZ",
    cantidad: 1,
    precioUnitario: "20.00",
    afectacionIgv: "10",
    baseImponible: "16.95",
    igv: "3.05",
    total: "20.00",
  };

  it("el comprobante del adelanto va como venta interna – anticipos", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        esAnticipo: true,
        baseImponible: "33.90",
        igv: "6.10",
        total: "40.00",
        lineas: [
          {
            codigo: null,
            descripcion: "Anticipo pedido de personalización PZ-000003",
            unidadMedida: "ZZ",
            cantidad: 1,
            precioUnitario: "40.00",
            afectacionIgv: "10",
            baseImponible: "33.90",
            igv: "6.10",
            total: "40.00",
          },
        ],
      }),
    );
    expect(doc.sunat_transaction).toBe(4);
    expect(doc.total).toBe("40.00");
    expect(doc.total_anticipo).toBeUndefined();
  });

  it("PZ-11: el final lleva las líneas completas, descuenta el anticipo y lo cita", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        correlativo: 31,
        baseImponible: "33.81",
        igv: "6.09",
        total: "39.90",
        regularizaAnticipo: ANTICIPO,
        lineas: [LINEA_POLO, LINEA_SERVICIO],
      }),
    );
    expect(doc).toMatchObject({
      sunat_transaction: 1,
      total_gravada: "33.81",
      total_igv: "6.09",
      total_anticipo: "40.00",
      total: "39.90",
    });
    expect(doc.items).toHaveLength(3);
    expect(doc.items[0]?.anticipo_regularizacion).toBe(false);
    expect(doc.items[2]).toMatchObject({
      unidad_de_medida: "ZZ",
      descripcion: "Anticipo B001-20",
      cantidad: "1",
      subtotal: "33.90",
      igv: "6.10",
      total: "40.00",
      tipo_de_igv: 1,
      anticipo_regularizacion: true,
      anticipo_documento_serie: "B001",
      anticipo_documento_numero: 20,
    });
  });

  it("PZ-13: con el 100 % de adelanto el final sale en S/ 0.00", () => {
    const doc = armarDocumentoNubefact(
      boleta({
        baseImponible: "0.00",
        igv: "0.00",
        total: "0.00",
        regularizaAnticipo: {
          ...ANTICIPO,
          baseImponible: "67.71",
          igv: "12.19",
          total: "79.90",
        },
        lineas: [LINEA_POLO, LINEA_SERVICIO],
      }),
    );
    expect(doc).toMatchObject({
      total_gravada: "",
      total_igv: "0.00",
      total_anticipo: "79.90",
      total: "0.00",
    });
  });

  it("rechaza una cabecera que no descuenta el anticipo o un anticipo de otra serie", () => {
    expect(() =>
      armarDocumentoNubefact(
        boleta({
          baseImponible: "67.71",
          igv: "12.19",
          total: "79.90",
          regularizaAnticipo: ANTICIPO,
          lineas: [LINEA_POLO, LINEA_SERVICIO],
        }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "CUADRE_INVALIDO" }));
    expect(() =>
      armarDocumentoNubefact(
        boleta({
          baseImponible: "33.81",
          igv: "6.09",
          total: "39.90",
          regularizaAnticipo: { ...ANTICIPO, serie: "F001" },
          lineas: [LINEA_POLO, LINEA_SERVICIO],
        }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }));
  });
});

describe("BO-12: bolsa plástica con ICBPER (bolsas.md, sección 4)", () => {
  const BOLSA: LineaParaEmitir = {
    codigo: "BOLSA",
    descripcion: "Bolsa plástica",
    unidadMedida: "NIU",
    cantidad: 1,
    precioUnitario: "0.20",
    afectacionIgv: "10",
    baseImponible: "0.17",
    igv: "0.03",
    impuestoBolsas: "0.50",
    total: "0.70",
  };
  const VENTA = {
    baseImponible: "50.93",
    igv: "9.17",
    impuestoBolsas: "0.50",
    total: "60.60",
    lineas: [LINEA_POLO, BOLSA],
  };

  it("el impuesto va en la línea y en su total; el IGV sigue en 9.17", () => {
    const doc = armarDocumentoNubefact(boleta(VENTA));
    expect(doc).toMatchObject({
      total_gravada: "50.93",
      total_igv: "9.17",
      total_impuestos_bolsas: "0.50",
      total_descuento: "",
      total: "60.60",
    });
    expect(doc.items[1]).toMatchObject({
      precio_unitario: "0.20",
      valor_unitario: "0.1694915254",
      subtotal: "0.17",
      igv: "0.03",
      impuesto_bolsas: "0.50",
      descuento: "",
      total: "0.70",
    });
    expect(doc.items[0]).not.toHaveProperty("impuesto_bolsas");
  });

  it("BO-02: tres bolsas llevan S/ 1.50 en la línea", () => {
    const tres = {
      ...BOLSA,
      cantidad: 3,
      baseImponible: "0.51",
      igv: "0.09",
      impuestoBolsas: "1.50",
      total: "2.10",
    };
    const doc = armarDocumentoNubefact(
      boleta({
        baseImponible: "0.51",
        igv: "0.09",
        impuestoBolsas: "1.50",
        total: "2.10",
        lineas: [tres],
      }),
    );
    expect(doc.total_impuestos_bolsas).toBe("1.50");
    expect(doc.items[0]).toMatchObject({ impuesto_bolsas: "1.50", total: "2.10" });
  });

  it("BO-03: sin bolsas el documento no lleva ningún campo de ICBPER", () => {
    const doc = armarDocumentoNubefact(boleta({ impuestoBolsas: "0.00" }));
    expect(doc).not.toHaveProperty("total_impuestos_bolsas");
    expect(doc.items[0]).not.toHaveProperty("impuesto_bolsas");
  });

  it("rechaza una cabecera sin el impuesto de sus líneas", () => {
    expect(() => armarDocumentoNubefact(boleta({ ...VENTA, impuestoBolsas: "0.00" }))).toThrow(
      expect.objectContaining({ codigo: "CUADRE_INVALIDO" }),
    );
  });

  it("rechaza una línea cuyo total no incluye su impuesto, o con el impuesto negativo", () => {
    for (const linea of [
      { ...BOLSA, total: "0.20" },
      { ...BOLSA, impuestoBolsas: "-0.10", total: "0.10" },
    ]) {
      expect(() =>
        armarDocumentoNubefact(boleta({ ...VENTA, lineas: [LINEA_POLO, linea] })),
      ).toThrow(expect.objectContaining({ codigo: "LINEA_INCONSISTENTE" }));
    }
  });

  it("una nota de crédito no lleva ICBPER: la bolsa no se devuelve", () => {
    expect(() =>
      armarDocumentoNubefact(
        boleta({
          ...VENTA,
          tipoDocumento: "07",
          referencia: { tipoDocumento: "03", serie: "B001", correlativo: 15 },
          motivoNota: "07",
        }),
      ),
    ).toThrow(expect.objectContaining({ codigo: "DATOS_INCONSISTENTES" }));
  });
});
