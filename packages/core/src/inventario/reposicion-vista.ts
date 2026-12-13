// Cómo se muestra la reposición (docs/modulos/inventario.md, sección 16.5): la sugerencia con los
// nombres de SKU, almacén y proveedor, y las hojas del Excel. Funciones puras: los números salen
// de `consultarReposicion`, así la pantalla y el Excel dicen lo mismo.
import type { HojaReporte } from "../analisis/excel-reportes";
import type {
  FilaReposicion,
  FilaSinMinimoConVentas,
  VistaReposicion,
} from "./servicio-stock-minimo";

export interface LineaSugerenciaVista {
  skuId: string;
  codigoSku: string;
  descripcion: string;
  cantidad: number;
}

export interface TransferenciaSugeridaVista {
  origenAlmacenId: string;
  origen: string;
  destinoAlmacenId: string;
  destino: string;
  lineas: LineaSugerenciaVista[];
}

export interface GrupoCompraSugeridaVista {
  almacenDestinoId: string;
  destino: string;
  lineas: (LineaSugerenciaVista & { costoReferencia: string | null })[];
}

export interface CompraSugeridaVista {
  /** `null` = «sin proveedor»: nunca se compró. */
  proveedorId: string | null;
  proveedor: string | null;
  /** Una orden de compra tiene un solo almacén de destino: un grupo, un borrador. */
  grupos: GrupoCompraSugeridaVista[];
}

export interface SugerenciaVista {
  transferencias: TransferenciaSugeridaVista[];
  compras: CompraSugeridaVista[];
}

const descripcionDe = (f: Pick<FilaReposicion, "producto" | "talla" | "color">) =>
  [f.producto, f.talla, f.color].filter((t) => t !== null).join(" · ");

/** La sugerencia de la vista con los nombres que se leen en pantalla y en el Excel. */
export function detalleSugerencia(vista: VistaReposicion): SugerenciaVista {
  const skus = new Map<string, { codigoSku: string; descripcion: string }>();
  for (const f of vista.filas) {
    skus.set(f.skuId, { codigoSku: f.codigoSku, descripcion: descripcionDe(f) });
  }
  const almacen = (id: string) => {
    const a = vista.almacenes.find((x) => x.id === id);
    return a ? `${a.local} · ${a.nombre}` : id;
  };
  const linea = (skuId: string, cantidad: number): LineaSugerenciaVista => ({
    skuId,
    codigoSku: skus.get(skuId)?.codigoSku ?? skuId,
    descripcion: skus.get(skuId)?.descripcion ?? "",
    cantidad,
  });

  return {
    transferencias: vista.sugerencia.transferencias.map((t) => ({
      origenAlmacenId: t.origenAlmacenId,
      origen: almacen(t.origenAlmacenId),
      destinoAlmacenId: t.destinoAlmacenId,
      destino: almacen(t.destinoAlmacenId),
      lineas: t.lineas.map((l) => linea(l.skuId, l.cantidad)),
    })),
    compras: vista.sugerencia.compras.map((c) => {
      const destinos = [...new Set(c.lineas.map((l) => l.almacenDestinoId))];
      return {
        proveedorId: c.proveedorId,
        proveedor: c.proveedorId === null ? null : (vista.proveedores[c.proveedorId] ?? null),
        grupos: destinos.map((d) => ({
          almacenDestinoId: d,
          destino: almacen(d),
          lineas: c.lineas
            .filter((l) => l.almacenDestinoId === d)
            .map((l) => ({ ...linea(l.skuId, l.cantidad), costoReferencia: l.costoReferencia })),
        })),
      };
    }),
  };
}

function marca(f: FilaReposicion): string | null {
  if (f.agotado) return "Agotado";
  if (f.cubiertoEnCamino) return "En camino";
  return null;
}

/** Hojas del Excel de «Reposición», con los mismos filtros y números que la pantalla. */
export function hojasReposicion(
  vista: VistaReposicion,
  sinMinimo: readonly FilaSinMinimoConVentas[] | null,
): HojaReporte[] {
  const sugerencia = detalleSugerencia(vista);
  const bajoMinimo: HojaReporte = {
    nombre: "Bajo mínimo",
    filas: [
      [
        "SKU",
        "Producto",
        "Talla",
        "Color",
        "Almacén",
        "Disponible",
        "Reservado",
        "En camino",
        "Mínimo",
        "Objetivo",
        "Faltante",
        "Marca",
      ],
      ...vista.filas.map((f) => [
        f.codigoSku,
        f.producto,
        f.talla,
        f.color,
        f.local,
        f.disponible,
        f.reservado,
        f.enCamino,
        f.minimo,
        f.objetivo,
        f.faltante,
        marca(f),
      ]),
    ],
  };
  const filasSugerencia: HojaReporte["filas"] = [
    [
      "Acción",
      "SKU",
      "Descripción",
      "Origen o proveedor",
      "Destino",
      "Cantidad",
      ...(vista.conCostos ? ["Costo de referencia"] : []),
    ],
  ];
  for (const t of sugerencia.transferencias) {
    for (const l of t.lineas) {
      filasSugerencia.push([
        "Transferir",
        l.codigoSku,
        l.descripcion,
        t.origen,
        t.destino,
        l.cantidad,
        ...(vista.conCostos ? [null] : []),
      ]);
    }
  }
  for (const c of sugerencia.compras) {
    for (const g of c.grupos) {
      for (const l of g.lineas) {
        filasSugerencia.push([
          "Comprar",
          l.codigoSku,
          l.descripcion,
          c.proveedor ?? "Sin proveedor",
          g.destino,
          l.cantidad,
          ...(vista.conCostos
            ? [l.costoReferencia === null ? null : { soles: l.costoReferencia }]
            : []),
        ]);
      }
    }
  }
  const hojas: HojaReporte[] = [bajoMinimo, { nombre: "Sugerencia", filas: filasSugerencia }];
  if (sinMinimo) {
    hojas.push({
      nombre: "Sin mínimo con ventas",
      filas: [
        ["SKU", "Producto", "Talla", "Color", "Almacén", "Unidades vendidas (90 días)"],
        ...sinMinimo.map((f) => [f.codigoSku, f.producto, f.talla, f.color, f.local, f.unidades]),
      ],
    });
  }
  return hojas;
}
