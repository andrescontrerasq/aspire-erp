// Casos aprobados de docs/modulos/envios.md, sección 4 (2026-12-11).
import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  type ZonaEnvio,
  cotizarEnvio,
  destinoDeUbigeo,
  destinoPorNombre,
  destinosDeTipo,
  estadoRecojo,
  textoPlazo,
  validarAgregarDestino,
  validarDestinoEnZona,
  validarNombreZona,
  validarTarifa,
} from "./reglas";

const lima = (fechaHora: string) => new Date(`${fechaHora}-05:00`);
const AHORA = lima("2026-12-11T12:00:00");
const DESDE = lima("2026-01-01T00:00:00");

function tarifa(t: string, gratis: string | null, min: number, max: number) {
  return {
    tarifa: t,
    envioGratisDesde: gratis,
    diasMin: min,
    diasMax: max,
    vigenteDesde: DESDE,
    vigenteHasta: null,
  };
}

const ZONAS: ZonaEnvio[] = [
  {
    id: "z-centro",
    nombre: "Lima centro",
    tipo: "lima_callao",
    activa: true,
    destinos: ["150122", "150131", "150141", "070102"],
    tarifas: [tarifa("10.00", "199.00", 1, 2)],
  },
  {
    id: "z-lejana",
    nombre: "Lima lejana",
    tipo: "lima_callao",
    activa: true,
    destinos: ["150106", "150123", "070106"],
    tarifas: [tarifa("15.00", "199.00", 2, 3)],
  },
  {
    id: "z-sur",
    nombre: "Sur",
    tipo: "provincias",
    activa: true,
    destinos: ["04", "23"],
    tarifas: [tarifa("25.00", null, 3, 5)],
  },
  {
    id: "z-limaprov",
    nombre: "Lima provincias",
    tipo: "provincias",
    activa: true,
    destinos: ["LIMA_PROV"],
    tarifas: [tarifa("20.00", null, 2, 4)],
  },
  {
    id: "z-selva",
    nombre: "Selva",
    tipo: "provincias",
    activa: false,
    destinos: ["25"],
    tarifas: [tarifa("30.00", null, 5, 7)],
  },
  {
    id: "z-cerrada",
    nombre: "Norte",
    tipo: "provincias",
    activa: true,
    destinos: ["20"],
    tarifas: [{ ...tarifa("25.00", null, 3, 5), vigenteHasta: lima("2026-06-01T00:00:00") }],
  },
];

function despacho(ubigeo: string, totalProductos: string, cuponEnvioGratis = false, ahora = AHORA) {
  return cotizarEnvio(
    { entrega: "despacho", ubigeo, totalProductos, cuponEnvioGratis, ahora },
    ZONAS,
  );
}

function rechazo(f: () => unknown): ErrorDeNegocio {
  try {
    f();
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return e;
    throw e;
  }
  throw new Error("Se esperaba un rechazo");
}

describe("4.1 Cotizar", () => {
  it("EN-01 Miraflores, 59.90 → 10.00 en 1 a 2 días", () => {
    const c = despacho("150122", "59.90");
    expect(c).toMatchObject({
      costo: "10.00",
      bruto: "10.00",
      descuento: "0.00",
      motivo: "tarifa",
    });
    expect(c.zona).toEqual({ id: "z-centro", nombre: "Lima centro" });
    expect(c.plazo).toEqual({ diasMin: 1, diasMax: 2, texto: "1 a 2 días hábiles" });
  });

  it("EN-02 Carabayllo → 15.00 en 2 a 3 días", () => {
    const c = despacho("150106", "59.90");
    expect(c.costo).toBe("15.00");
    expect(c.plazo?.texto).toBe("2 a 3 días hábiles");
  });

  it("EN-03 Bellavista (Callao) → Lima centro", () => {
    expect(despacho("070102", "59.90")).toMatchObject({
      costo: "10.00",
      zona: { nombre: "Lima centro" },
    });
  });

  it("EN-04 Arequipa, 500.00 → 25.00 sin envío gratis", () => {
    const c = despacho("040101", "500.00");
    expect(c).toMatchObject({ costo: "25.00", motivo: "tarifa", zona: { nombre: "Sur" } });
    expect(c.plazo?.texto).toBe("3 a 5 días hábiles");
  });

  it("EN-05 San Vicente de Cañete → Lima provincias", () => {
    const c = despacho("150501", "59.90");
    expect(c).toMatchObject({ costo: "20.00", zona: { nombre: "Lima provincias" } });
    expect(c.plazo?.texto).toBe("2 a 4 días hábiles");
  });

  it("EN-06 Loreto sin zona", () => {
    const e = rechazo(() => despacho("160101", "59.90"));
    expect(e.codigo).toBe("ENVIO_SIN_COBERTURA");
    expect(e.message).toBe("Por ahora no hacemos envíos a Loreto");
  });

  it("EN-07 Santa María del Mar sin zona", () => {
    const e = rechazo(() => despacho("150138", "59.90"));
    expect(e.codigo).toBe("ENVIO_SIN_COBERTURA");
    expect(e.message).toBe("Por ahora no hacemos envíos a Santa María del Mar");
  });

  it("EN-08 zona inactiva", () => {
    expect(rechazo(() => despacho("250101", "59.90")).codigo).toBe("ENVIO_SIN_COBERTURA");
  });

  it("EN-09 zona sin tarifa vigente", () => {
    expect(rechazo(() => despacho("200101", "59.90")).codigo).toBe("ENVIO_SIN_COBERTURA");
  });

  it("EN-10 ubigeo que no existe", () => {
    for (const u of ["159999", "150199", "070199", "260101", "1501", "abcdef"]) {
      const e = rechazo(() => destinoDeUbigeo(u));
      expect(e.codigo).toBe("ENVIO_DESTINO_INVALIDO");
      expect(e.message).toBe("Revisa el distrito de entrega");
    }
  });

  it("EN-11 recojo: sin costo, zona ni plazo", () => {
    const c = cotizarEnvio({ entrega: "recojo", totalProductos: "59.90", ahora: AHORA }, ZONAS);
    expect(c).toEqual({
      bruto: "0.00",
      descuento: "0.00",
      costo: "0.00",
      motivo: "recojo",
      zona: null,
      plazo: null,
      cuponAplicado: false,
    });
  });

  it("resuelve cada clase de destino", () => {
    expect(destinoDeUbigeo("150122")).toBe("150122");
    expect(destinoDeUbigeo("070106")).toBe("070106");
    expect(destinoDeUbigeo("150501")).toBe("LIMA_PROV");
    expect(destinoDeUbigeo("040101")).toBe("04");
  });
});

describe("4.2 Envío gratis por monto, después del cupón", () => {
  it("EN-12 justo en el monto", () => {
    expect(despacho("150122", "199.00")).toMatchObject({
      costo: "0.00",
      bruto: "10.00",
      descuento: "10.00",
      motivo: "monto",
    });
  });
  it("EN-13 un céntimo debajo", () => {
    expect(despacho("150122", "198.99")).toMatchObject({ costo: "10.00", motivo: "tarifa" });
  });
  it("EN-14 198.00 después de VERANO10", () => {
    expect(despacho("150122", "198.00").costo).toBe("10.00");
  });
  it("EN-15 199.08 después de VERANO10", () => {
    expect(despacho("150122", "199.08")).toMatchObject({ costo: "0.00", motivo: "monto" });
  });
  it("EN-16 198.99 después de VERANO10", () => {
    expect(despacho("150122", "198.99").costo).toBe("10.00");
  });
  it("EN-17 zona sin envío gratis", () => {
    expect(despacho("040101", "1000.00")).toMatchObject({ costo: "25.00", motivo: "tarifa" });
  });
});

describe("4.3 Envío gratis por cupón", () => {
  it("EN-18 Arequipa con ENVIOGRATIS", () => {
    expect(despacho("040101", "59.90", true)).toMatchObject({
      bruto: "25.00",
      descuento: "25.00",
      costo: "0.00",
      motivo: "cupon",
      cuponAplicado: true,
    });
  });
  it("EN-19 ya gratis por monto: el cupón no se aplica", () => {
    expect(despacho("150122", "299.90", true)).toMatchObject({
      costo: "0.00",
      motivo: "monto",
      cuponAplicado: false,
    });
  });
  it("EN-20 recojo con ENVIOGRATIS", () => {
    const e = rechazo(() =>
      cotizarEnvio(
        { entrega: "recojo", totalProductos: "59.90", cuponEnvioGratis: true, ahora: AHORA },
        ZONAS,
      ),
    );
    expect(e.codigo).toBe("CUPON_SIN_ENVIO");
  });
  it("EN-21 un cupón no abre una zona sin cobertura", () => {
    expect(rechazo(() => despacho("160101", "59.90", true)).codigo).toBe("ENVIO_SIN_COBERTURA");
  });
});

describe("4.4 Tarifa vigente", () => {
  const cambio = lima("2026-12-20T00:00:00");
  const zonas: ZonaEnvio[] = [
    {
      ...ZONAS[0]!,
      tarifas: [
        { ...tarifa("10.00", "199.00", 1, 2), vigenteHasta: cambio },
        { ...tarifa("12.00", "199.00", 1, 2), vigenteDesde: cambio },
      ],
    },
  ];
  const cotizar = (ahora: Date) =>
    cotizarEnvio({ entrega: "despacho", ubigeo: "150122", totalProductos: "59.90", ahora }, zonas)
      .costo;

  it("EN-22 un segundo antes del cambio", () => {
    expect(cotizar(lima("2026-12-19T23:59:59"))).toBe("10.00");
  });
  it("EN-23 en el instante del cambio", () => {
    expect(cotizar(cambio)).toBe("12.00");
  });
});

describe("4.5 Administración del tarifario", () => {
  const asignados = new Map([["150122", { zonaId: "z-centro", zonaNombre: "Lima centro" }]]);

  it("EN-25 destino en otra zona", () => {
    const e = rechazo(() => validarAgregarDestino("150122", "z-lejana", asignados));
    expect(e.codigo).toBe("ENVIO_DESTINO_EN_OTRA_ZONA");
    expect(e.message).toBe("Miraflores ya está en Lima centro");
    expect(() => validarAgregarDestino("150106", "z-lejana", asignados)).not.toThrow();
    expect(() => validarAgregarDestino("150122", "z-centro", asignados)).not.toThrow();
  });

  it("EN-27 tipo de destino y de zona no cuadran", () => {
    expect(rechazo(() => validarDestinoEnZona("lima_callao", "04")).codigo).toBe(
      "ENVIO_DESTINO_TIPO",
    );
    expect(rechazo(() => validarDestinoEnZona("lima_callao", "LIMA_PROV")).codigo).toBe(
      "ENVIO_DESTINO_TIPO",
    );
    expect(rechazo(() => validarDestinoEnZona("provincias", "150122")).codigo).toBe(
      "ENVIO_DESTINO_TIPO",
    );
    expect(rechazo(() => validarDestinoEnZona("provincias", "15")).codigo).toBe(
      "ENVIO_DESTINO_TIPO",
    );
    expect(rechazo(() => validarDestinoEnZona("provincias", "07")).codigo).toBe(
      "ENVIO_DESTINO_TIPO",
    );
    expect(rechazo(() => validarDestinoEnZona("provincias", "99")).codigo).toBe(
      "ENVIO_DESTINO_INVALIDO",
    );
    expect(() => validarDestinoEnZona("lima_callao", "070104")).not.toThrow();
    expect(() => validarDestinoEnZona("provincias", "LIMA_PROV")).not.toThrow();
    expect(() => validarDestinoEnZona("provincias", "16")).not.toThrow();
  });

  const base = { tarifa: "10.00", envioGratisDesde: null, diasMin: 1, diasMax: 2 };

  it("EN-28 tarifa que no es múltiplo de S/ 0.10; 0.00 sí vale", () => {
    const e = rechazo(() => validarTarifa({ ...base, tarifa: "10.05" }));
    expect(e.codigo).toBe("ENVIO_TARIFA_INVALIDA");
    expect(e.message).toBe("La tarifa debe ser múltiplo de S/ 0.10");
    expect(rechazo(() => validarTarifa({ ...base, tarifa: "-10.00" })).codigo).toBe(
      "ENVIO_TARIFA_INVALIDA",
    );
    expect(() => validarTarifa({ ...base, tarifa: "0.00" })).not.toThrow();
  });

  it("EN-29 envío gratis desde 0.00", () => {
    expect(rechazo(() => validarTarifa({ ...base, envioGratisDesde: "0.00" })).codigo).toBe(
      "ENVIO_TARIFA_INVALIDA",
    );
    expect(() => validarTarifa({ ...base, envioGratisDesde: "199.00" })).not.toThrow();
  });

  it("EN-30 plazo inválido", () => {
    expect(rechazo(() => validarTarifa({ ...base, diasMin: 3, diasMax: 2 })).codigo).toBe(
      "ENVIO_PLAZO_INVALIDO",
    );
    expect(rechazo(() => validarTarifa({ ...base, diasMin: 0, diasMax: 2 })).codigo).toBe(
      "ENVIO_PLAZO_INVALIDO",
    );
    expect(rechazo(() => validarTarifa({ ...base, diasMin: 1, diasMax: 31 })).codigo).toBe(
      "ENVIO_PLAZO_INVALIDO",
    );
    expect(rechazo(() => validarTarifa({ ...base, diasMin: 1.5, diasMax: 2 })).codigo).toBe(
      "ENVIO_PLAZO_INVALIDO",
    );
  });

  it("EN-31 nombre de zona repetido sin distinguir mayúsculas", () => {
    const existentes = [{ id: "z-centro", nombre: "Lima centro" }];
    expect(rechazo(() => validarNombreZona(" LIMA CENTRO ", existentes)).codigo).toBe(
      "ENVIO_ZONA_REPETIDA",
    );
    expect(() => validarNombreZona("Lima centro", existentes, "z-centro")).not.toThrow();
    expect(rechazo(() => validarNombreZona("  ", existentes)).codigo).toBe("ENVIO_ZONA_INVALIDA");
  });
});

describe("Plazo como texto", () => {
  it("rango y día único", () => {
    expect(textoPlazo(1, 2)).toBe("1 a 2 días hábiles");
    expect(textoPlazo(2, 2)).toBe("2 días hábiles");
    expect(textoPlazo(1, 1)).toBe("1 día hábil");
  });
});

describe("4.6 Plazo de recojo (pago el lunes 2026-12-14 a las 15:00)", () => {
  const pago = lima("2026-12-14T15:00:00");
  it("EN-32 día 5 → recordar, una sola vez", () => {
    expect(estadoRecojo(pago, lima("2026-12-19T08:00:00"), false)).toBe("recordar");
    expect(estadoRecojo(pago, lima("2026-12-19T08:00:00"), true)).toBe("vigente");
  });
  it("EN-33 día 4 → vigente", () => {
    expect(estadoRecojo(pago, lima("2026-12-18T23:59:59"), false)).toBe("vigente");
  });
  it("EN-34 final del día 7 → vigente", () => {
    expect(estadoRecojo(pago, lima("2026-12-21T23:59:59"), true)).toBe("vigente");
  });
  it("EN-35 día 8 → vencido", () => {
    expect(estadoRecojo(pago, lima("2026-12-22T00:00:00"), true)).toBe("vencido");
    expect(estadoRecojo(pago, lima("2026-12-22T00:00:00"), false)).toBe("vencido");
  });
});

describe("Destino escrito a mano (pedido por chat, E2)", () => {
  it("reconoce distritos sin importar tildes ni mayúsculas", () => {
    expect(destinoPorNombre("  jesus   MARIA ")).toBe("150113");
    expect(destinoPorNombre("Miraflores")).toBe("150122");
    expect(destinoPorNombre("Surco")).toBe("150140");
  });

  it("Lima y Callao escritos solos son el distrito, no el departamento", () => {
    expect(destinoPorNombre("Lima")).toBe("150101");
    expect(destinoPorNombre("Callao")).toBe("070101");
  });

  it("una provincia de Lima va a «Lima provincias» y un departamento por su código", () => {
    expect(destinoPorNombre("Cañete")).toBe("LIMA_PROV");
    expect(destinoPorNombre("huaral")).toBe("LIMA_PROV");
    expect(destinoPorNombre("Arequipa")).toBe("04");
    expect(destinoPorNombre("San Martín")).toBe("22");
  });

  it("lo que no reconoce queda para escribir a mano", () => {
    expect(destinoPorNombre("Urb. Los Álamos")).toBeNull();
    expect(destinoPorNombre("")).toBeNull();
  });

  it("cotiza con el código de destino igual que con el ubigeo", () => {
    const porCodigo = (destino: string, total: string) =>
      cotizarEnvio({ entrega: "despacho", destino, totalProductos: total, ahora: AHORA }, ZONAS);
    expect(porCodigo("150122", "100.00")).toEqual(despacho("150122", "100.00"));
    expect(porCodigo("LIMA_PROV", "50.00")).toEqual(despacho("150501", "50.00"));
    expect(porCodigo("150122", "199.00").motivo).toBe("monto");
    expect(rechazo(() => porCodigo("15", "10.00")).codigo).toBe("ENVIO_DESTINO_INVALIDO");
    expect(rechazo(() => porCodigo("25", "10.00")).codigo).toBe("ENVIO_SIN_COBERTURA");
  });
});

describe("Destinos que puede agrupar una zona", () => {
  it("lima_callao: los 50 distritos de Lima y Callao", () => {
    const d = destinosDeTipo("lima_callao");
    expect(d).toHaveLength(50);
    expect(d[0]?.nombre).toBe("Ancón");
  });

  it("provincias: 23 departamentos sin Lima ni Callao, más «Lima provincias»", () => {
    const d = destinosDeTipo("provincias");
    expect(d).toHaveLength(24);
    expect(d.map((x) => x.codigo)).toContain("LIMA_PROV");
    expect(d.map((x) => x.codigo)).not.toContain("15");
    expect(d.map((x) => x.codigo)).not.toContain("07");
  });
});
