import { describe, expect, it } from "vitest";
import { esquemaEvento } from ".";
import {
  datosCategoria,
  datosClienteAnonimizado,
  datosDisponibilidad,
  datosMarca,
  datosPedidoAnonimizado,
  datosPrecio,
  datosProducto,
  datosTarifaEnvio,
  sin,
  sobre,
} from "./fixtures";

const ejemplos = {
  categoria: datosCategoria,
  marca: datosMarca,
  producto: datosProducto,
  precio: datosPrecio,
  disponibilidad: datosDisponibilidad,
  tarifa_envio: datosTarifaEnvio,
  cliente_anonimizado: datosClienteAnonimizado,
  pedido_anonimizado: datosPedidoAnonimizado,
} as const;

describe("sobre del evento (sección 4.2)", () => {
  it.each(Object.entries(ejemplos))("acepta un ejemplo válido de %s", (tipo, datos) => {
    expect(esquemaEvento.safeParse(sobre(tipo, datos)).success).toBe(true);
  });

  it("pedido_anonimizado no admite datos personales ni otro campo (clientes.md, C30)", () => {
    for (const extra of [{ nombre: "Lucía" }, { cliente_web_id: datosPrecio }]) {
      const datos = { ...datosPedidoAnonimizado, ...extra };
      expect(esquemaEvento.safeParse(sobre("pedido_anonimizado", datos)).success).toBe(false);
    }
    expect(esquemaEvento.safeParse(sobre("pedido_anonimizado", {})).success).toBe(false);
  });

  it("rechaza un tipo que no existe", () => {
    expect(esquemaEvento.safeParse(sobre("cliente", { nombre: "x" })).success).toBe(false);
  });

  it("rechaza un campo de más en el sobre", () => {
    expect(esquemaEvento.safeParse({ ...sobre("precio", datosPrecio), extra: 1 }).success).toBe(
      false,
    );
  });

  it.each([
    ["id que no es UUID", { id: "abc" }],
    ["entidad_id que no es UUID", { entidad_id: "abc" }],
    ["version numérica en vez de texto", { version: 18342 }],
    ["version con letras", { version: "18x" }],
    ["version vacía", { version: "" }],
    ["version negativa", { version: "-5" }],
    ["fecha sin zona horaria", { ocurrido_en: "2026-12-01T15:04:05" }],
    ["fecha que no es fecha", { ocurrido_en: "ayer" }],
    ["esquema 2 (aún no existe)", { esquema: 2 }],
    ["esquema como texto", { esquema: "1" }],
  ])("rechaza %s", (_motivo, cambio) => {
    expect(esquemaEvento.safeParse({ ...sobre("precio", datosPrecio), ...cambio }).success).toBe(
      false,
    );
  });

  it("rechaza un evento sin datos", () => {
    const sinDatos = sin(sobre("precio", datosPrecio), "datos");
    expect(esquemaEvento.safeParse(sinDatos).success).toBe(false);
  });

  it("los datos tienen que corresponder al tipo (precio con datos de marca)", () => {
    expect(esquemaEvento.safeParse(sobre("precio", datosMarca)).success).toBe(false);
  });
});

describe.each(Object.entries(ejemplos))("datos de %s", (tipo, datos) => {
  it("rechaza un campo de más", () => {
    expect(esquemaEvento.safeParse(sobre(tipo, { ...datos, extra: 1 })).success).toBe(false);
  });
});

describe("precio (punto 3: solo desde 1 unidad)", () => {
  it("el precio es texto con 2 decimales", () => {
    expect(esquemaEvento.safeParse(sobre("precio", { precio: 59.9 })).success).toBe(false);
    expect(esquemaEvento.safeParse(sobre("precio", { precio: "59.9" })).success).toBe(false);
  });

  it("las escalas por volumen no viajan", () => {
    const conEscalas = { ...datosPrecio, escalas: [{ desde: 6, precio: "54.90" }] };
    expect(esquemaEvento.safeParse(sobre("precio", conEscalas)).success).toBe(false);
  });
});

describe("precio anterior y datos de la web (2026-11-29)", () => {
  it("precio_anterior es texto con 2 decimales o nulo, y es obligatorio", () => {
    const ok = (datos: object) => esquemaEvento.safeParse(sobre("precio", datos)).success;
    expect(ok({ precio: "79.90", precio_anterior: "99.90" })).toBe(true);
    expect(ok({ precio: "79.90", precio_anterior: null })).toBe(true);
    expect(ok({ precio: "79.90", precio_anterior: 99.9 })).toBe(false);
    expect(ok({ precio: "79.90", precio_anterior: "99.9" })).toBe(false);
    expect(ok({ precio: "79.90" })).toBe(false);
  });

  it("el producto trae dos deportes, el público y publicado_desde", () => {
    const dos = {
      ...datosProducto,
      deportes: [
        { id: datosProducto.deportes[0]!.id, nombre: "Running" },
        { id: datosProducto.marca_id, nombre: "Training" },
      ],
    };
    expect(esquemaEvento.safeParse(sobre("producto", dos)).success).toBe(true);
    const sinDeportes = { ...datosProducto, deportes: [], publicado_desde: null };
    expect(esquemaEvento.safeParse(sobre("producto", sinDeportes)).success).toBe(true);
  });

  it.each(["hombre", "mujer", "nino", "nina", "unisex"])("acepta el público %s", (publico) => {
    expect(esquemaEvento.safeParse(sobre("producto", { ...datosProducto, publico })).success).toBe(
      true,
    );
  });

  it("rechaza un público desconocido, campos de más en un deporte y publicado_desde mal formado", () => {
    const mal = (cambio: object) =>
      esquemaEvento.safeParse(sobre("producto", { ...datosProducto, ...cambio })).success;
    expect(mal({ publico: "todos" })).toBe(false);
    expect(mal({ deportes: [{ id: datosProducto.marca_id, nombre: "Running", orden: 1 }] })).toBe(
      false,
    );
    expect(mal({ publicado_desde: "ayer" })).toBe(false);
  });
});

describe("disponibilidad (punto 6: nivel, nunca la cantidad)", () => {
  it.each(["disponible", "ultimas", "agotado"])("acepta el nivel %s", (nivel) => {
    expect(esquemaEvento.safeParse(sobre("disponibilidad", { nivel })).success).toBe(true);
  });

  it("rechaza la cantidad, sola o junto al nivel", () => {
    expect(esquemaEvento.safeParse(sobre("disponibilidad", { cantidad: 3 })).success).toBe(false);
    expect(
      esquemaEvento.safeParse(sobre("disponibilidad", { nivel: "ultimas", cantidad: 3 })).success,
    ).toBe(false);
  });
});

describe("producto (sección 4.1)", () => {
  it("no admite código de barras, costo ni proveedor (no viajan)", () => {
    const sku = datosProducto.skus[0]!;
    for (const prohibido of [
      { codigo_barras: "7750000000012" },
      { costo: "30.00" },
      { proveedor_id: "x" },
    ]) {
      const datos = { ...datosProducto, skus: [{ ...sku, ...prohibido }] };
      expect(esquemaEvento.safeParse(sobre("producto", datos)).success).toBe(false);
      expect(
        esquemaEvento.safeParse(sobre("producto", { ...datosProducto, ...prohibido })).success,
      ).toBe(false);
    }
  });

  it("un producto retirado de la web se envía con publicado = false y sin SKUs activos", () => {
    const retirado = { ...datosProducto, publicado: false };
    expect(esquemaEvento.safeParse(sobre("producto", retirado)).success).toBe(true);
  });

  it("la foto principal exige id, hash, ancho y alto", () => {
    const foto = datosProducto.fotos_principales[0]!;
    for (const falta of ["id", "hash", "ancho", "alto", "color_id"] as const) {
      const incompleta = sin(foto, falta);
      const datos = { ...datosProducto, fotos_principales: [incompleta] };
      expect(esquemaEvento.safeParse(sobre("producto", datos)).success).toBe(false);
    }
  });

  it("27. la foto de un producto sin color va con color_id null y sigue sin aceptar campos de más", () => {
    const foto = { ...datosProducto.fotos_principales[0]!, color_id: null };
    const datos = { ...datosProducto, fotos_principales: [foto] };
    expect(esquemaEvento.safeParse(sobre("producto", datos)).success).toBe(true);
    const conDeMas = { ...datosProducto, fotos_principales: [{ ...foto, url: "https://x" }] };
    expect(esquemaEvento.safeParse(sobre("producto", conDeMas)).success).toBe(false);
  });

  it("un producto sin fotos es válido", () => {
    expect(
      esquemaEvento.safeParse(sobre("producto", { ...datosProducto, fotos_principales: [] }))
        .success,
    ).toBe(true);
  });

  it("en liquidación (cupones.md P1): viaja como booleano y no admite otro valor", () => {
    const enLiquidacion = { ...datosProducto, en_liquidacion: true };
    const r = esquemaEvento.safeParse(sobre("producto", enLiquidacion));
    expect(r.success && r.data.tipo === "producto" && r.data.datos.en_liquidacion).toBe(true);
    for (const mal of ["si", 1, null]) {
      const datos = { ...datosProducto, en_liquidacion: mal };
      expect(esquemaEvento.safeParse(sobre("producto", datos)).success).toBe(false);
    }
  });

  it("un evento guardado antes de en_liquidacion (2026-12-11) se lee como no liquidado", () => {
    const r = esquemaEvento.safeParse(sobre("producto", sin(datosProducto, "en_liquidacion")));
    expect(r.success && r.data.tipo === "producto" && r.data.datos.en_liquidacion).toBe(false);
  });

  it("el color en pantalla es un hexadecimal de 6 dígitos", () => {
    const sku = datosProducto.skus[0]!;
    const mal = { ...datosProducto, skus: [{ ...sku, color: { ...sku.color, hex: "rojo" } }] };
    expect(esquemaEvento.safeParse(sobre("producto", mal)).success).toBe(false);
  });
});

describe("tarifa_envio (sección 10.1)", () => {
  it("una zona de provincias con departamentos y Lima provincias es válida", () => {
    const provincia = {
      ...datosTarifaEnvio,
      nombre: "Sur",
      tipo: "provincias",
      destinos: ["04", "23", "LIMA_PROV"],
      tarifa: "25.00",
      envio_gratis_desde: null,
    };
    expect(esquemaEvento.safeParse(sobre("tarifa_envio", provincia)).success).toBe(true);
  });

  it("una zona desactivada viaja sin tarifa ni plazo", () => {
    const apagada = {
      ...datosTarifaEnvio,
      tarifa: null,
      envio_gratis_desde: null,
      plazo_dias_min: null,
      plazo_dias_max: null,
      activo: false,
    };
    expect(esquemaEvento.safeParse(sobre("tarifa_envio", apagada)).success).toBe(true);
    const aMedias = { ...apagada, plazo_dias_min: 1 };
    expect(esquemaEvento.safeParse(sobre("tarifa_envio", aMedias)).success).toBe(false);
  });

  it("los destinos son códigos, no nombres", () => {
    const mal = { ...datosTarifaEnvio, destinos: ["Miraflores"] };
    expect(esquemaEvento.safeParse(sobre("tarifa_envio", mal)).success).toBe(false);
  });

  it("el plazo mínimo no puede superar al máximo", () => {
    const mal = { ...datosTarifaEnvio, plazo_dias_min: 3, plazo_dias_max: 2 };
    expect(esquemaEvento.safeParse(sobre("tarifa_envio", mal)).success).toBe(false);
  });

  it("la tarifa y el envío gratis son montos de texto", () => {
    expect(
      esquemaEvento.safeParse(sobre("tarifa_envio", { ...datosTarifaEnvio, tarifa: 10 })).success,
    ).toBe(false);
    expect(
      esquemaEvento.safeParse(
        sobre("tarifa_envio", { ...datosTarifaEnvio, envio_gratis_desde: "199" }),
      ).success,
    ).toBe(false);
  });
});
