import { describe, expect, it } from "vitest";
import {
  armarEtiquetas,
  capacidadNombre,
  esquemaTamanoEtiqueta,
  recortarNombre,
  type SkuParaEtiqueta,
} from ".";

// docs/modulos/catalogo.md, sección 8 y decisión 11 de la sección 12.

const ROLLO = { anchoMm: 50, altoMm: 25 };

function sku(extra: Partial<SkuParaEtiqueta> = {}): SkuParaEtiqueta {
  return {
    id: "sku-cam-m-azu",
    codigoSku: "CAM014-M-AZU",
    nombre: "Camiseta Pro",
    talla: "M",
    color: "Azul",
    activo: true,
    precioBase: "59.90",
    codigoPrincipal: { codigo: "7751234567908", tipo: "ean13" },
    ...extra,
  };
}

const L_NEGRO = sku({
  id: "sku-cam-l-neg",
  codigoSku: "CAM014-L-NEG",
  talla: "L",
  color: "Negro",
  codigoPrincipal: { codigo: "2900000000018", tipo: "interno" },
});

describe("armarEtiquetas", () => {
  it("arma la etiqueta de un SKU con nombre, talla, color, precio y EAN-13", () => {
    expect(armarEtiquetas([{ skuId: "sku-cam-m-azu", copias: 1 }], [sku()], ROLLO)).toEqual({
      etiquetas: [
        {
          skuId: "sku-cam-m-azu",
          codigoSku: "CAM014-M-AZU",
          nombre: ["Camiseta Pro"],
          detalle: "M · Azul",
          precio: "S/ 59.90",
          codigoBarras: "7751234567908",
          simbologia: "ean13",
        },
      ],
      omitidos: [],
    });
  });

  it("repite las copias seguidas y respeta el orden pedido", () => {
    const { etiquetas } = armarEtiquetas(
      [
        { skuId: "sku-cam-l-neg", copias: 2 },
        { skuId: "sku-cam-m-azu", copias: 3 },
      ],
      [sku(), L_NEGRO],
      ROLLO,
    );
    expect(etiquetas.map((e) => e.codigoSku)).toEqual([
      "CAM014-L-NEG",
      "CAM014-L-NEG",
      "CAM014-M-AZU",
      "CAM014-M-AZU",
      "CAM014-M-AZU",
    ]);
  });

  it("junta las copias si el mismo SKU viene dos veces", () => {
    const { etiquetas } = armarEtiquetas(
      [
        { skuId: "sku-cam-m-azu", copias: 2 },
        { skuId: "sku-cam-l-neg", copias: 1 },
        { skuId: "sku-cam-m-azu", copias: 1 },
      ],
      [sku(), L_NEGRO],
      ROLLO,
    );
    expect(etiquetas.map((e) => e.codigoSku)).toEqual([
      "CAM014-M-AZU",
      "CAM014-M-AZU",
      "CAM014-M-AZU",
      "CAM014-L-NEG",
    ]);
  });

  it("el código interno 29… también es EAN-13; un código «otro» sale como Code 128", () => {
    const { etiquetas } = armarEtiquetas(
      [
        { skuId: "sku-cam-l-neg", copias: 1 },
        { skuId: "sku-otro", copias: 1 },
      ],
      [L_NEGRO, sku({ id: "sku-otro", codigoPrincipal: { codigo: "INT-POL-L", tipo: "otro" } })],
      ROLLO,
    );
    expect(etiquetas.map((e) => [e.codigoBarras, e.simbologia])).toEqual([
      ["2900000000018", "ean13"],
      ["INT-POL-L", "code128"],
    ]);
  });

  it("sin talla o sin color no deja separadores sueltos", () => {
    const detalle = (talla: string | null, color: string | null) =>
      armarEtiquetas([{ skuId: "s", copias: 1 }], [sku({ id: "s", talla, color })], ROLLO)
        .etiquetas[0]?.detalle;
    expect(detalle("N.° 5", null)).toBe("N.° 5");
    expect(detalle(null, "Azul")).toBe("Azul");
    expect(detalle(null, null)).toBe("");
  });

  it("muestra el precio siempre con dos decimales", () => {
    const precio = (p: string) =>
      armarEtiquetas([{ skuId: "s", copias: 1 }], [sku({ id: "s", precioBase: p })], ROLLO)
        .etiquetas[0]?.precio;
    expect(precio("60")).toBe("S/ 60.00");
    expect(precio("129.5")).toBe("S/ 129.50");
  });

  describe("lo que no se imprime", () => {
    it("omite el SKU sin precio, sin código o desactivado y avisa por qué; imprime los demás", () => {
      expect(
        armarEtiquetas(
          [
            { skuId: "sin-precio", copias: 1 },
            { skuId: "sku-cam-m-azu", copias: 1 },
            { skuId: "sin-codigo", copias: 2 },
            { skuId: "inactivo", copias: 1 },
            { skuId: "no-existe", copias: 1 },
          ],
          [
            sku(),
            sku({ id: "sin-precio", codigoSku: "CAM014-S-AZU", precioBase: null }),
            sku({ id: "sin-codigo", codigoSku: "CAM014-L-AZU", codigoPrincipal: null }),
            sku({ id: "inactivo", codigoSku: "CAM014-XL-AZU", activo: false }),
          ],
          ROLLO,
        ),
      ).toEqual({
        etiquetas: [expect.objectContaining({ codigoSku: "CAM014-M-AZU" })],
        omitidos: [
          {
            skuId: "sin-precio",
            codigoSku: "CAM014-S-AZU",
            motivo: "CAM014-S-AZU no tiene precio: ponlo en Precios.",
          },
          {
            skuId: "sin-codigo",
            codigoSku: "CAM014-L-AZU",
            motivo: "CAM014-L-AZU no tiene código de barras: agrégalo en su ficha.",
          },
          {
            skuId: "inactivo",
            codigoSku: "CAM014-XL-AZU",
            motivo: "CAM014-XL-AZU está desactivado.",
          },
          { skuId: "no-existe", codigoSku: null, motivo: "Uno de los SKUs pedidos no existe." },
        ],
      });
    });
  });

  describe("límites", () => {
    it.each([0, 101, 1.5, -1])("rechaza %s copias", (copias) => {
      expect(() => armarEtiquetas([{ skuId: "sku-cam-m-azu", copias }], [sku()], ROLLO)).toThrow(
        "Las copias van de 1 a 100 por SKU.",
      );
    });

    it("acepta 100 copias de un SKU y hasta 500 etiquetas por impresión", () => {
      const cinco = Array.from({ length: 5 }, (_, i) => sku({ id: `s${String(i)}` }));
      const pedido = cinco.map((s) => ({ skuId: s.id, copias: 100 }));
      expect(armarEtiquetas(pedido, cinco, ROLLO).etiquetas).toHaveLength(500);
    });

    it("rechaza más de 500 etiquetas por impresión", () => {
      const seis = Array.from({ length: 6 }, (_, i) => sku({ id: `s${String(i)}` }));
      const pedido = seis.map((s) => ({ skuId: s.id, copias: 100 }));
      expect(() => armarEtiquetas(pedido, seis, ROLLO)).toThrow(
        "Máximo 500 etiquetas por impresión (pediste 600).",
      );
    });

    it("rechaza un pedido vacío", () => {
      expect(() => armarEtiquetas([], [], ROLLO)).toThrow("Elige al menos un SKU.");
    });
  });
});

describe("nombre corto", () => {
  it("en 50 × 25 mm caben 22 caracteres por línea y 2 líneas", () => {
    expect(capacidadNombre({ anchoMm: 50, altoMm: 25 })).toEqual({ caracteres: 22, lineas: 2 });
  });

  it("una etiqueta más chica tiene menos caracteres y una sola línea", () => {
    expect(capacidadNombre({ anchoMm: 30, altoMm: 20 })).toEqual({ caracteres: 13, lineas: 1 });
  });

  it("una más grande tiene más caracteres", () => {
    expect(capacidadNombre({ anchoMm: 100, altoMm: 50 })).toEqual({ caracteres: 44, lineas: 2 });
  });

  it("deja el nombre que cabe tal cual", () => {
    expect(recortarNombre("Camiseta Pro", 22, 2)).toEqual(["Camiseta Pro"]);
  });

  it("pasa a la segunda línea sin partir palabras", () => {
    expect(recortarNombre("Camiseta Pro Fútbol Temporada 2026", 22, 2)).toEqual([
      "Camiseta Pro Fútbol",
      "Temporada 2026",
    ]);
  });

  it("si no cabe, la última línea termina en …", () => {
    expect(recortarNombre("Camiseta Pro Fútbol Temporada 2026 Edición Especial", 22, 2)).toEqual([
      "Camiseta Pro Fútbol",
      "Temporada 2026…",
    ]);
    expect(recortarNombre("Camiseta Pro Fútbol Temporada 2026", 22, 1)).toEqual([
      "Camiseta Pro Fútbol…",
    ]);
  });

  it("corta una palabra más larga que la línea", () => {
    expect(recortarNombre("Supercalifragilístico", 13, 1)).toEqual(["Supercalifra…"]);
  });

  it("ignora espacios repetidos", () => {
    expect(recortarNombre("  Polo   Dry  ", 22, 2)).toEqual(["Polo Dry"]);
  });

  it("armarEtiquetas recorta el nombre según el tamaño del rollo", () => {
    const largo = sku({ nombre: "Camiseta Pro Fútbol Temporada 2026" });
    const pedido = [{ skuId: largo.id, copias: 1 }];
    expect(armarEtiquetas(pedido, [largo], ROLLO).etiquetas[0]?.nombre).toEqual([
      "Camiseta Pro Fútbol",
      "Temporada 2026",
    ]);
    expect(
      armarEtiquetas(pedido, [largo], { anchoMm: 30, altoMm: 20 }).etiquetas[0]?.nombre,
    ).toEqual(["Camiseta Pro…"]);
  });
});

describe("esquemaTamanoEtiqueta", () => {
  it("acepta los límites de la base", () => {
    expect(esquemaTamanoEtiqueta.safeParse({ anchoMm: 20, altoMm: 10 }).success).toBe(true);
    expect(esquemaTamanoEtiqueta.safeParse({ anchoMm: 110, altoMm: 150 }).success).toBe(true);
  });

  it.each([
    [{ anchoMm: 19, altoMm: 25 }, "El ancho de la etiqueta va de 20 a 110 mm."],
    [{ anchoMm: 111, altoMm: 25 }, "El ancho de la etiqueta va de 20 a 110 mm."],
    [{ anchoMm: 50, altoMm: 9 }, "El alto de la etiqueta va de 10 a 150 mm."],
    [{ anchoMm: 50, altoMm: 151 }, "El alto de la etiqueta va de 10 a 150 mm."],
    [{ anchoMm: 50.5, altoMm: 25 }, "El ancho de la etiqueta va en mm enteros."],
  ])("rechaza %o", (tamano, mensaje) => {
    const r = esquemaTamanoEtiqueta.safeParse(tamano);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(mensaje);
  });
});
