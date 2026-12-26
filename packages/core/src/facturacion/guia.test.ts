import { describe, expect, it } from "vitest";
import { diaEnLima } from "../acceso/vigencia";
import {
  armarGuiaNubefact,
  descripcionLineaGuia,
  validarTraslado,
  type TrasladoIngresado,
} from "./guia";
import { CONDUCTOR, guia, HOY, RUC_EMPRESA, RUC_TRANSPORTISTA, traslado } from "./guia-de-prueba";

// docs/modulos/facturacion.md, 13.6 y 13.14 (GR-01 a GR-15).

const contexto = { fechaEmision: HOY, rucEmpresa: RUC_EMPRESA };
const validar = (cambios: Partial<TrasladoIngresado>) =>
  validarTraslado(traslado(cambios), contexto);
const error = (codigo: string): unknown => expect.objectContaining({ codigo });

const empresaTransporte = {
  forma: "empresa_transporte",
  placa: null,
  conductor: null,
  transportista: { ruc: RUC_TRANSPORTISTA, razonSocial: "Transportes Ficticios S.A." },
} as const;
const moto = { forma: "taxi_moto", placa: "1234AB", conductor: null, transportista: null } as const;

describe("armarGuiaNubefact", () => {
  it("GR-01: transporte privado con el traslado base", () => {
    expect(armarGuiaNubefact(guia())).toEqual({
      operacion: "generar_guia",
      tipo_de_comprobante: 7,
      serie: "T001",
      numero: 1,
      cliente_tipo_de_documento: 6,
      cliente_numero_de_documento: RUC_EMPRESA,
      cliente_denominacion: "Empresa Ficticia S.A.C.",
      cliente_direccion: "Av. Siempre Viva 123, Lima",
      fecha_de_emision: "15-01-2027",
      observaciones: "TR-000123",
      motivo_de_traslado: "04",
      peso_bruto_total: "8.5",
      peso_bruto_unidad_de_medida: "KGM",
      numero_de_bultos: 2,
      tipo_de_transporte: "02",
      fecha_de_inicio_de_traslado: "15-01-2027",
      transportista_placa_numero: "ABC123",
      conductor_documento_tipo: "1",
      conductor_documento_numero: "12345678",
      conductor_nombre: "José",
      conductor_apellidos: "Pérez de la Cruz",
      conductor_numero_licencia: "Q12345678",
      punto_de_partida_ubigeo: "150101",
      punto_de_partida_direccion: "Jr. Central 100",
      punto_de_partida_codigo_establecimiento_sunat: "0000",
      punto_de_llegada_ubigeo: "150122",
      punto_de_llegada_direccion: "Av. Tienda 200",
      punto_de_llegada_codigo_establecimiento_sunat: "0001",
      enviar_automaticamente_al_cliente: false,
      items: [
        {
          unidad_de_medida: "NIU",
          codigo: "SKU-1",
          descripcion: "Pelota, Marca A, 5, Blanco",
          cantidad: "10",
        },
        {
          unidad_de_medida: "NIU",
          codigo: "SKU-2",
          descripcion: "Polo, Marca B, M, Azul",
          cantidad: "5",
        },
      ],
    });
  });

  it("GR-02: en auto propio (M1) lleva el indicador 06 y la placa, sin datos del conductor", () => {
    const base = Object.entries(armarGuiaNubefact(guia()));
    const d = armarGuiaNubefact(guia({ traslado: traslado({ vehiculoM1L: true }) }));
    expect(d).toEqual({
      ...Object.fromEntries(base.filter(([k]) => !k.startsWith("conductor_"))),
      sunat_envio_indicador: "06",
    });
    expect(d.transportista_placa_numero).toBe("ABC123");
  });

  it("GR-02: en auto propio (M1) el ERP igual exige y conserva al conductor", () => {
    expect(validar({ vehiculoM1L: true }).conductor).toEqual(CONDUCTOR);
    expect(() => validar({ vehiculoM1L: true, conductor: null })).toThrow(
      error("GUIA_CONDUCTOR_INCOMPLETO"),
    );
  });

  it("GR-03: público con empresa de transporte, sin conductor", () => {
    const d = armarGuiaNubefact(guia({ traslado: traslado(empresaTransporte) }));
    expect(d).toMatchObject({
      tipo_de_transporte: "01",
      transportista_documento_tipo: 6,
      transportista_documento_numero: RUC_TRANSPORTISTA,
      transportista_denominacion: "Transportes Ficticios S.A.",
      fecha_de_entrega_al_transportista: "15-01-2027",
      fecha_de_inicio_de_traslado: "15-01-2027",
    });
    expect(Object.keys(d).filter((k) => k.startsWith("conductor"))).toEqual([]);
    expect(d).not.toHaveProperty("sunat_envio_indicador");
    expect(d).not.toHaveProperty("transportista_placa_numero");
  });

  it("GR-04: público en moto de tercero, con indicador y placa, sin conductor ni transportista", () => {
    const d = armarGuiaNubefact(guia({ traslado: traslado(moto) }));
    expect(d).toMatchObject({
      tipo_de_transporte: "01",
      sunat_envio_indicador: "06",
      transportista_placa_numero: "1234AB",
      fecha_de_entrega_al_transportista: "15-01-2027",
    });
    expect(
      Object.keys(d).filter((k) => /^(conductor|transportista_(documento|denominacion))/.test(k)),
    ).toEqual([]);
  });

  it("GR-13: a las 23:30 de Lima (ya es 16 en UTC) la fecha de emisión es el 15", () => {
    const fechaEmision = diaEnLima(new Date("2027-01-16T04:30:00Z"));
    expect(armarGuiaNubefact(guia({ fechaEmision })).fecha_de_emision).toBe("15-01-2027");
  });

  it("GR-14: la descripción se corta a 250, con tildes y comillas válidas en JSON", () => {
    const descripcion = `Balón "Clásico" ñandú ${"á".repeat(278)}`;
    expect(Array.from(descripcion)).toHaveLength(300);
    const d = armarGuiaNubefact(guia({ lineas: [{ codigo: "SKU-1", descripcion, cantidad: 1 }] }));
    const leido = JSON.parse(JSON.stringify(d)) as typeof d;
    expect(leido.items[0]?.descripcion).toBe(descripcion.slice(0, 250));
  });

  it("GR-15: no contiene costos, precios ni valores, aunque vengan en la línea", () => {
    const linea = {
      codigo: "SKU-1",
      descripcion: "Pelota",
      cantidad: 1,
      costoUnitario: "77.77",
      precioUnitario: "99.99",
    };
    const texto = JSON.stringify(armarGuiaNubefact(guia({ lineas: [linea] })));
    expect(texto).not.toMatch(/costo|precio|valor|igv|77\.77|99\.99/i);
  });

  it("un reintento del día siguiente arma la misma guía", () => {
    // La ventana de la fecha del traslado se mide desde la emisión, no desde hoy.
    expect(armarGuiaNubefact(guia({ fechaEmision: "2027-01-14" })).fecha_de_emision).toBe(
      "14-01-2027",
    );
  });

  it.each([
    ["serie que no es T", { serie: "F001" }, "SERIE_NO_CORRESPONDE"],
    ["correlativo 0", { correlativo: 0 }, "DATOS_INCONSISTENTES"],
    ["fecha que no existe", { fechaEmision: "2027-02-30" }, "DATOS_INCONSISTENTES"],
    ["sin líneas", { lineas: [] }, "SIN_LINEAS"],
    [
      "cantidad con decimales",
      { lineas: [{ codigo: "A", descripcion: "A", cantidad: 1.5 }] },
      "CANTIDAD_INVALIDA",
    ],
    [
      "descripción vacía",
      { lineas: [{ codigo: "A", descripcion: " ", cantidad: 1 }] },
      "DESCRIPCION_VACIA",
    ],
    ["mismo local", { llegada: guia().partida }, "GUIA_MISMO_LOCAL"],
    ["ubigeo corto", { partida: { ...guia().partida, ubigeo: "1501" } }, "GUIA_LOCAL_INCOMPLETO"],
    ["sin dirección", { llegada: { ...guia().llegada, direccion: " " } }, "GUIA_LOCAL_INCOMPLETO"],
    [
      "establecimiento de 1 dígito",
      { llegada: { ...guia().llegada, codigoEstablecimiento: "1" } },
      "GUIA_LOCAL_INCOMPLETO",
    ],
  ] as const)("rechaza: %s", (_, cambios, codigo) => {
    expect(() => armarGuiaNubefact(guia(cambios))).toThrow(error(codigo));
  });
});

describe("validarTraslado", () => {
  const falla = (cambios: Partial<TrasladoIngresado>, codigo: string) => {
    expect(() => validar(cambios)).toThrow(error(codigo));
  };

  it("GR-05: privado sin licencia o sin conductor", () => {
    falla({ conductor: { ...CONDUCTOR, licencia: "" } }, "GUIA_CONDUCTOR_INCOMPLETO");
    falla({ conductor: null }, "GUIA_CONDUCTOR_INCOMPLETO");
  });

  it("GR-06: empresa de transporte sin RUC", () => {
    falla(
      { ...empresaTransporte, transportista: { ruc: "", razonSocial: "Transportes" } },
      "GUIA_TRANSPORTISTA_INCOMPLETO",
    );
    falla({ ...empresaTransporte, transportista: null }, "GUIA_TRANSPORTISTA_INCOMPLETO");
  });

  it("GR-07: el transportista no puede ser la propia empresa; su RUC se valida", () => {
    const con = (ruc: string) => ({
      ...empresaTransporte,
      transportista: { ruc, razonSocial: "Transportes" },
    });
    falla(con(RUC_EMPRESA), "GUIA_TRANSPORTISTA_PROPIO");
    falla(con("20600695772"), "GUIA_TRANSPORTISTA_INVALIDO");
  });

  it("GR-08: peso mayor que 0 y con hasta 3 decimales", () => {
    for (const p of ["0", "0.000", "8.5555", "", "-1", "1e3", "1000000000"]) {
      falla({ pesoBrutoKg: p }, "GUIA_PESO_INVALIDO");
    }
    expect(validar({ pesoBrutoKg: "0.001" }).pesoBrutoKg).toBe("0.001");
  });

  it("GR-09: bultos enteros de 1 a 999 999", () => {
    for (const b of [0, 1.5, 1_000_000, Number.NaN]) falla({ bultos: b }, "GUIA_BULTOS_INVALIDOS");
    expect(validar({ bultos: 1 }).bultos).toBe(1);
    expect(validar({ bultos: 999_999 }).bultos).toBe(999_999);
  });

  it("GR-10: la placa se guarda sin guion y en mayúsculas", () => {
    expect(validar({ placa: "abc-123" }).placa).toBe("ABC123");
    for (const placa of ["AB12", "000000", "ABC123456", "ABC_123", null]) {
      falla({ placa }, "GUIA_PLACA_INVALIDA");
    }
  });

  it("la placa es opcional solo con empresa de transporte, y si se escribe se valida", () => {
    expect(validar(empresaTransporte).placa).toBeNull();
    falla({ ...empresaTransporte, placa: "AB12" }, "GUIA_PLACA_INVALIDA");
    falla({ ...moto, placa: "" }, "GUIA_PLACA_INVALIDA");
  });

  it("GR-11: DNI de 7 dígitos y licencia de 8 caracteres", () => {
    falla({ conductor: { ...CONDUCTOR, numeroDocumento: "1234567" } }, "GUIA_CONDUCTOR_INVALIDO");
    falla({ conductor: { ...CONDUCTOR, licencia: "Q1234567" } }, "GUIA_CONDUCTOR_INVALIDO");
  });

  it("los errores del conductor no repiten sus datos (13.12)", () => {
    let mensaje = "";
    try {
      validar({ conductor: { ...CONDUCTOR, numeroDocumento: "1234567" } });
    } catch (e) {
      mensaje = (e as Error).message;
    }
    expect(mensaje).not.toBe("");
    expect(mensaje).not.toContain("1234567");
  });

  it("GR-12: la fecha va de hoy a 3 días después", () => {
    falla({ fechaTraslado: "2027-01-14" }, "GUIA_FECHA_INVALIDA");
    expect(validar({ fechaTraslado: "2027-01-15" }).fechaTraslado).toBe("2027-01-15");
    expect(validar({ fechaTraslado: "2027-01-18" }).fechaTraslado).toBe("2027-01-18");
    falla({ fechaTraslado: "2027-01-19" }, "GUIA_FECHA_INVALIDA");
    falla({ fechaTraslado: "18/01/2027" }, "GUIA_FECHA_INVALIDA");
  });

  it("en transporte público descarta los datos del conductor (13.12: no se guardan)", () => {
    expect(validar({ ...moto, conductor: CONDUCTOR })).toMatchObject({
      modalidad: "publico",
      vehiculoM1L: true,
      conductor: null,
    });
    expect(validar({ ...empresaTransporte, conductor: CONDUCTOR }).conductor).toBeNull();
  });

  it("en taxi o moto el transportista es opcional, pero no a medias", () => {
    expect(
      validar({ ...moto, transportista: empresaTransporte.transportista }).transportista,
    ).toEqual(empresaTransporte.transportista);
    falla(
      { ...moto, transportista: { ruc: RUC_TRANSPORTISTA, razonSocial: "" } },
      "GUIA_TRANSPORTISTA_INCOMPLETO",
    );
  });
});

describe("descripcionLineaGuia", () => {
  it("junta producto, marca, talla y color, y omite lo que no hay", () => {
    expect(
      descripcionLineaGuia({ producto: "Polo", marca: "Marca B", talla: "M", color: "Azul" }),
    ).toBe("Polo, Marca B, M, Azul");
    expect(
      descripcionLineaGuia({ producto: "Pelota", marca: "Marca A", talla: null, color: null }),
    ).toBe("Pelota, Marca A");
  });
});
