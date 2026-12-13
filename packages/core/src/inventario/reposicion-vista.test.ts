import { describe, expect, it } from "vitest";
import { detalleSugerencia, hojasReposicion } from "./reposicion-vista";
import type { FilaReposicion, VistaReposicion } from "./servicio-stock-minimo";

// Caso 8 y 13 de docs/modulos/inventario.md 16.9, solo en cómo se muestran.
const fila: FilaReposicion = {
  skuId: "sku-1",
  codigoSku: "PEL-5",
  producto: "Pelota fútbol",
  talla: "5",
  color: null,
  almacenId: "alm-t1",
  almacen: "Principal",
  local: "TDA1",
  existencia: 2,
  reservado: 0,
  disponible: 2,
  enCamino: 0,
  minimo: 5,
  maximo: 10,
  bajoMinimo: true,
  agotado: false,
  objetivo: 10,
  faltante: 8,
  cubiertoEnCamino: false,
};

function vista(conCostos: boolean): VistaReposicion {
  return {
    filas: [fila],
    sugerencia: {
      transferencias: [
        {
          origenAlmacenId: "alm-cen",
          destinoAlmacenId: "alm-t1",
          lineas: [{ skuId: "sku-1", cantidad: 6 }],
        },
      ],
      compras: [
        {
          proveedorId: "prov-a",
          lineas: [
            {
              skuId: "sku-1",
              almacenDestinoId: "alm-t1",
              cantidad: 2,
              costoReferencia: conCostos ? "25.000000" : null,
            },
          ],
        },
        {
          proveedorId: null,
          lineas: [
            { skuId: "sku-1", almacenDestinoId: "alm-cen", cantidad: 1, costoReferencia: null },
          ],
        },
      ],
    },
    proveedores: { "prov-a": "Mayorista A" },
    conCostos,
    almacenes: [
      { id: "alm-cen", nombre: "Principal", local: "CEN", esCentral: true },
      { id: "alm-t1", nombre: "Principal", local: "TDA1", esCentral: false },
    ],
  };
}

describe("detalleSugerencia", () => {
  it("pone nombres y agrupa las compras por almacén de destino", () => {
    const d = detalleSugerencia(vista(true));
    expect(d.transferencias).toEqual([
      {
        origenAlmacenId: "alm-cen",
        origen: "CEN · Principal",
        destinoAlmacenId: "alm-t1",
        destino: "TDA1 · Principal",
        lineas: [
          { skuId: "sku-1", codigoSku: "PEL-5", descripcion: "Pelota fútbol · 5", cantidad: 6 },
        ],
      },
    ]);
    expect(d.compras[0]?.proveedor).toBe("Mayorista A");
    expect(d.compras[0]?.grupos[0]?.lineas[0]?.costoReferencia).toBe("25.000000");
    expect(d.compras[1]?.proveedor).toBeNull();
  });
});

describe("hojasReposicion", () => {
  it("lleva las filas bajo mínimo, la sugerencia y, si se pide, los SKU sin mínimo", () => {
    const hojas = hojasReposicion(vista(true), [
      {
        skuId: "sku-2",
        codigoSku: "TOB-M",
        producto: "Tobillera",
        talla: "M",
        color: null,
        almacenId: "alm-t1",
        almacen: "Principal",
        local: "TDA1",
        unidades: 3,
      },
    ]);
    expect(hojas.map((h) => h.nombre)).toEqual([
      "Bajo mínimo",
      "Sugerencia",
      "Sin mínimo con ventas",
    ]);
    expect(hojas[0]?.filas[1]).toEqual([
      "PEL-5",
      "Pelota fútbol",
      "5",
      null,
      "TDA1",
      2,
      0,
      0,
      5,
      10,
      8,
      null,
    ]);
    expect(hojas[1]?.filas[1]).toEqual([
      "Transferir",
      "PEL-5",
      "Pelota fútbol · 5",
      "CEN · Principal",
      "TDA1 · Principal",
      6,
      null,
    ]);
    expect(hojas[1]?.filas[2]?.at(-1)).toEqual({ soles: "25.000000" });
    expect(hojas[2]?.filas[1]).toEqual(["TOB-M", "Tobillera", "M", null, "TDA1", 3]);
  });

  it("sin costos.ver no hay columna de costo", () => {
    const hojas = hojasReposicion(vista(false), null);
    expect(hojas.map((h) => h.nombre)).toEqual(["Bajo mínimo", "Sugerencia"]);
    expect(hojas[1]?.filas.every((f) => f.length === 6)).toBe(true);
  });
});
