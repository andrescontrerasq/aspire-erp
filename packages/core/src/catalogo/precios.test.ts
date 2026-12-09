import { describe, expect, it } from "vitest";
import { aplicarPorcentaje, elegirPrecio, validarEscalas, type PrecioVigente } from ".";

// docs/modulos/catalogo.md, sección 4.
const SKU = "sku-camiseta-m-azul";
const OTRO_SKU = "sku-camiseta-l-azul";
const BASE = "lista-base";
const CLUB = "lista-club-halcones";
const COLEGIO = "lista-colegio";

const ENERO = new Date("2026-01-01T05:00:00Z");
const HOY = new Date("2026-11-12T15:00:00Z");

function precio(
  listaId: string,
  cantidadMinima: number,
  valor: string,
  extra: Partial<PrecioVigente> = {},
): PrecioVigente {
  return {
    listaId,
    esBase: listaId === BASE,
    skuId: SKU,
    cantidadMinima,
    precio: valor,
    vigenteDesde: ENERO,
    vigenteHasta: null,
    ...extra,
  };
}

// Camiseta: S/ 59.90; desde 6, S/ 52.00; desde 12, S/ 47.00.
const ESCALAS_BASE = [
  precio(BASE, 1, "59.90"),
  precio(BASE, 6, "52.00"),
  precio(BASE, 12, "47.00"),
];

function elegir(cantidad: number, listaClienteId: string | null = null, precios = ESCALAS_BASE) {
  return elegirPrecio({ precios, skuId: SKU, cantidad, listaClienteId, fecha: HOY });
}

describe("elegirPrecio · escalas de la lista base en el límite", () => {
  it.each([
    [1, "59.90", "base"],
    [5, "59.90", "base"],
    [6, "52.00", "escala"],
    [11, "52.00", "escala"],
    [12, "47.00", "escala"],
    [40, "47.00", "escala"],
  ] as const)("%i unidades → S/ %s (%s)", (cantidad, esperado, origen) => {
    expect(elegir(cantidad)).toEqual({
      precioUnitario: esperado,
      origen,
      precioLista: "59.90",
    });
  });

  it("ignora los precios de otros SKUs (las escalas no suman tallas distintas)", () => {
    const precios = [...ESCALAS_BASE, precio(BASE, 1, "10.00", { skuId: OTRO_SKU })];
    expect(elegir(1, null, precios).precioUnitario).toBe("59.90");
  });
});

describe("elegirPrecio · lista del cliente frente a la escala: gana el menor", () => {
  const conClub = [...ESCALAS_BASE, precio(CLUB, 1, "50.00")];

  it("3 unidades: S/ 50 del club es menor que S/ 59.90", () => {
    expect(elegir(3, CLUB, conClub)).toEqual({
      precioUnitario: "50.00",
      origen: "lista_cliente",
      precioLista: "59.90",
    });
  });

  it("6 unidades: S/ 50 del club sigue siendo menor que la escala de S/ 52", () => {
    expect(elegir(6, CLUB, conClub).origen).toBe("lista_cliente");
  });

  it("12 unidades: la escala general de S/ 47 es menor que los S/ 50 del club", () => {
    expect(elegir(12, CLUB, conClub)).toEqual({
      precioUnitario: "47.00",
      origen: "escala",
      precioLista: "59.90",
    });
  });

  it("si empatan, se registra como precio del cliente", () => {
    const empate = [...ESCALAS_BASE, precio(CLUB, 1, "47.00")];
    expect(elegir(12, CLUB, empate).origen).toBe("lista_cliente");
  });

  it("si la lista del cliente no tiene precio para el SKU, se usa la base", () => {
    const soloOtroSku = [...ESCALAS_BASE, precio(CLUB, 1, "30.00", { skuId: OTRO_SKU })];
    expect(elegir(3, CLUB, soloOtroSku)).toEqual({
      precioUnitario: "59.90",
      origen: "base",
      precioLista: "59.90",
    });
  });

  it("si la lista del cliente solo tiene precio desde 6, con 3 se usa la base", () => {
    const desdeSeis = [...ESCALAS_BASE, precio(COLEGIO, 6, "45.00")];
    expect(elegir(3, COLEGIO, desdeSeis).precioUnitario).toBe("59.90");
    expect(elegir(6, COLEGIO, desdeSeis)).toMatchObject({
      precioUnitario: "45.00",
      origen: "lista_cliente",
    });
  });

  it("el precio de otra lista de cliente no se aplica", () => {
    const conClub = [...ESCALAS_BASE, precio(CLUB, 1, "20.00")];
    expect(elegir(3, COLEGIO, conClub).precioUnitario).toBe("59.90");
    expect(elegir(3, null, conClub).precioUnitario).toBe("59.90");
  });
});

// docs/modulos/clientes.md, sección 10, casos 45, 47 y 48 (la lista del cliente no reemplaza a la
// base: gana el menor; decidido el 2026-12-09).
describe("elegirPrecio · casos de la spec de clientes", () => {
  // Polera: S/ 100.00 desde 1 unidad y S/ 90.00 desde 6 en la lista base.
  const base = [precio(BASE, 1, "100.00"), precio(BASE, 6, "90.00")];

  it("45. base S/ 100 y club S/ 120 con 1 unidad: se cobra S/ 100, origen base", () => {
    const conClub = [...base, precio(CLUB, 1, "120.00")];
    expect(elegir(1, CLUB, conClub)).toEqual({
      precioUnitario: "100.00",
      origen: "base",
      precioLista: "100.00",
    });
  });

  it("47. 6 unidades, escala base S/ 90 y club S/ 95: se cobra S/ 90, origen escala", () => {
    const conClub = [...base, precio(CLUB, 1, "95.00")];
    expect(elegir(6, CLUB, conClub)).toEqual({
      precioUnitario: "90.00",
      origen: "escala",
      precioLista: "100.00",
    });
  });

  it("48. empate en S/ 100 con 1 unidad: cuenta como precio de la lista del cliente", () => {
    const conClub = [...base, precio(CLUB, 1, "100.00")];
    expect(elegir(1, CLUB, conClub)).toEqual({
      precioUnitario: "100.00",
      origen: "lista_cliente",
      precioLista: "100.00",
    });
  });
});

describe("elegirPrecio · historial", () => {
  const CAMBIO = new Date("2026-06-01T05:00:00Z");
  const historial = [
    precio(BASE, 1, "55.90", { vigenteHasta: CAMBIO }),
    precio(BASE, 1, "59.90", { vigenteDesde: CAMBIO }),
  ];

  it("usa el precio vigente en la fecha pedida", () => {
    const antes = new Date("2026-05-31T12:00:00Z");
    const pedir = (fecha: Date) =>
      elegirPrecio({ precios: historial, skuId: SKU, cantidad: 1, listaClienteId: null, fecha });
    expect(pedir(antes).precioUnitario).toBe("55.90");
    expect(pedir(HOY).precioUnitario).toBe("59.90");
  });

  it("vigente_hasta es exclusivo: en el instante del cambio ya rige el nuevo", () => {
    expect(
      elegirPrecio({
        precios: historial,
        skuId: SKU,
        cantidad: 1,
        listaClienteId: null,
        fecha: CAMBIO,
      }).precioUnitario,
    ).toBe("59.90");
  });
});

describe("elegirPrecio · errores", () => {
  it("sin precio en la lista base el SKU no se puede vender, aunque el cliente tenga lista", () => {
    expect(() => elegir(1, CLUB, [precio(CLUB, 1, "50.00")])).toThrow(
      expect.objectContaining({ codigo: "SIN_PRECIO_BASE" }),
    );
  });

  it("la cantidad es un entero mayor que cero", () => {
    for (const cantidad of [0, -1, 1.5]) {
      expect(() => elegir(cantidad)).toThrow(
        expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }),
      );
    }
  });
});

describe("validarEscalas", () => {
  it("acepta escalas que bajan al subir la cantidad", () => {
    expect(
      validarEscalas(
        [
          { cantidadMinima: 1, precio: "59.90" },
          { cantidadMinima: 6, precio: "52.00" },
          { cantidadMinima: 12, precio: "47.00" },
        ],
        { esBase: true },
      ),
    ).toEqual([]);
  });

  it("acepta una escala mayor con el mismo precio que la anterior", () => {
    expect(
      validarEscalas(
        [
          { cantidadMinima: 1, precio: "50.00" },
          { cantidadMinima: 6, precio: "50.00" },
        ],
        { esBase: true },
      ),
    ).toEqual([]);
  });

  it("rechaza una escala mayor más cara que una menor", () => {
    expect(
      validarEscalas(
        [
          { cantidadMinima: 1, precio: "59.90" },
          { cantidadMinima: 6, precio: "60.00" },
        ],
        { esBase: true },
      ),
    ).toEqual(["Desde 6 unidades el precio (S/ 60.00) no puede ser mayor que desde 1 (S/ 59.90)."]);
  });

  it("la lista base necesita la escala de 1 unidad; una lista de cliente no", () => {
    const desdeSeis = [{ cantidadMinima: 6, precio: "45.00" }];
    expect(validarEscalas(desdeSeis, { esBase: true })).toEqual([
      "La lista base necesita el precio desde 1 unidad.",
    ]);
    expect(validarEscalas(desdeSeis, { esBase: false })).toEqual([]);
  });

  it("rechaza cantidades repetidas, cantidades inválidas y precios en cero", () => {
    expect(
      validarEscalas(
        [
          { cantidadMinima: 1, precio: "10.00" },
          { cantidadMinima: 1, precio: "9.00" },
          { cantidadMinima: 0, precio: "8.00" },
          { cantidadMinima: 12, precio: "0.00" },
        ],
        { esBase: true },
      ),
    ).toEqual([
      "La cantidad 1 está repetida.",
      "La cantidad mínima debe ser un entero mayor que cero (0).",
      "El precio desde 12 unidades debe ser mayor que cero.",
    ]);
  });
});

describe("validarEscalas · precios en múltiplos de S/ 0.10 (catalogo.md, punto 13)", () => {
  it("acepta S/ 59.90", () => {
    expect(validarEscalas([{ cantidadMinima: 1, precio: "59.90" }], { esBase: true })).toEqual([]);
  });

  it("rechaza S/ 59.95 y S/ 59.99, también en las escalas", () => {
    expect(
      validarEscalas(
        [
          { cantidadMinima: 1, precio: "59.95" },
          { cantidadMinima: 6, precio: "52.00" },
          { cantidadMinima: 12, precio: "47.99" },
        ],
        { esBase: true },
      ),
    ).toEqual([
      "El precio desde 1 unidades (S/ 59.95) debe ser múltiplo de S/ 0.10.",
      "El precio desde 12 unidades (S/ 47.99) debe ser múltiplo de S/ 0.10.",
    ]);
    expect(validarEscalas([{ cantidadMinima: 1, precio: "59.99" }], { esBase: false })).toEqual([
      "El precio desde 1 unidades (S/ 59.99) debe ser múltiplo de S/ 0.10.",
    ]);
  });

  it("un precio con más de 2 decimales tampoco pasa (59.901)", () => {
    expect(validarEscalas([{ cantidadMinima: 1, precio: "59.901" }], { esBase: true })).toEqual([
      "El precio desde 1 unidades (S/ 59.901) debe ser múltiplo de S/ 0.10.",
    ]);
  });
});

describe("aplicarPorcentaje (cambio masivo)", () => {
  it("sube o baja un porcentaje y redondea hacia arriba a S/ 0.10 (catalogo.md, punto 13)", () => {
    expect(aplicarPorcentaje("59.90", "10", false)).toBe("65.90"); // 65.89 → 65.90
    expect(aplicarPorcentaje("59.90", "-10", false)).toBe("54.00"); // 53.91 → 54.00
    expect(aplicarPorcentaje("50.00", "10", false)).toBe("55.00"); // exacto: no cambia
  });

  it("con redondeo a .90 lleva al .90 más cercano (empate hacia arriba)", () => {
    expect(aplicarPorcentaje("59.90", "10", true)).toBe("65.90"); // 65.89 → 65.90
    expect(aplicarPorcentaje("60.10", "0", true)).toBe("59.90"); // 60.10 → 59.90
    expect(aplicarPorcentaje("66.40", "0", true)).toBe("66.90"); // a 0.50 de ambos: sube
  });

  it("nunca deja el precio en cero o negativo", () => {
    expect(() => aplicarPorcentaje("10.00", "-100", false)).toThrow(
      expect.objectContaining({ codigo: "PRECIO_INVALIDO" }),
    );
    expect(() => aplicarPorcentaje("0.30", "0", true)).toThrow(
      expect.objectContaining({ codigo: "PRECIO_INVALIDO" }),
    );
  });
});
