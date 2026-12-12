// Lo que va al Excel de cada reporte de Análisis (docs/modulos/analisis.md, sección 3): los
// mismos números que la pantalla, porque salen del mismo resultado (CT-07). Solo arma filas;
// el archivo lo escribe la app.
import type { ReporteCurvaTallas, ReporteMargen, ReporteStockParado } from "./servicio-reportes";

/** Una celda: texto, unidades, soles (texto con 2 decimales), % (texto con 1) o fecha. */
export type CeldaReporte =
  string | number | null | { soles: string } | { pct: string | null } | { fecha: Date | null };

export interface HojaReporte {
  nombre: string;
  filas: CeldaReporte[][];
}

const soles = (v: string | null): CeldaReporte => (v === null ? null : { soles: v });
const pct = (v: string | null): CeldaReporte => ({ pct: v });

export function hojasStockParado(r: ReporteStockParado): HojaReporte[] {
  const encabezado = [
    "SKU",
    "Producto",
    "Talla",
    "Color",
    "Categoría",
    "Marca",
    "Tienda",
    "Existencia",
    ...(r.conCostos ? ["Costo promedio", "Valor"] : []),
    "Días sin venta",
    "Última venta",
    "Último ingreso por compra",
    "Hay demanda en",
  ];
  const detalle: CeldaReporte[][] = [
    encabezado,
    ...r.filas.map((f) => [
      f.codigoSku,
      f.producto,
      f.talla,
      f.color,
      f.categoria,
      f.marca,
      f.local,
      f.existencia,
      ...(r.conCostos ? [soles(f.costoPromedio), soles(f.valor)] : []),
      f.diasSinVenta,
      { fecha: f.ultimaVenta },
      { fecha: f.ultimoIngresoCompra },
      f.demandaEn.join(", ") || null,
    ]),
  ];
  const resumen: CeldaReporte[][] = [
    [`Sin venta en ${String(r.dias)} días o más`],
    ["Unidades paradas", r.unidades],
    ...(r.total
      ? [
          ["Valor parado", soles(r.total.parado)],
          ["Inventario a costo", soles(r.total.inventario)],
          ["% del inventario", pct(r.total.porcentaje)],
        ]
      : []),
    [],
    ...(
      [
        ["Por categoría", r.porCategoria],
        ["Por marca", r.porMarca],
        ["Por tienda", r.porTienda],
      ] as const
    ).flatMap(([titulo, grupos]) => [
      [titulo, "SKUs", "Unidades", ...(r.conCostos ? ["Valor"] : [])],
      ...grupos.map((g) => [
        g.nombre,
        g.skus,
        g.unidades,
        ...(r.conCostos ? [soles(g.valor)] : []),
      ]),
      [],
    ]),
  ];
  return [
    { nombre: "Resumen", filas: resumen },
    { nombre: "Detalle", filas: detalle },
  ];
}

export function hojasMargen(r: ReporteMargen): HojaReporte[] {
  const grupo = { categoria: "Categoría", marca: "Marca", producto: "Producto", tienda: "Tienda" }[
    r.agrupar
  ];
  const fila = (nombre: string, m: ReporteMargen["total"]): CeldaReporte[] => [
    nombre,
    m.unidades,
    soles(m.ventaNeta),
    soles(m.costo),
    soles(m.margen),
    pct(m.margenPct),
    soles(m.descuento),
    pct(m.descuentoPct),
    m.sinCosto.unidades,
    soles(m.sinCosto.ventaNeta),
  ];
  const encabezado = [
    grupo,
    "Unidades",
    "Venta neta (sin IGV)",
    "Costo",
    "Margen",
    "Margen %",
    "Descuento (sin IGV)",
    "Descuento %",
    "Unidades sin costo",
    "Venta sin costo",
  ];
  return [
    {
      nombre: "Margen",
      filas: [
        [`Del ${r.desde} al ${r.hasta}`],
        encabezado,
        ...r.filas.map((f) => fila(f.nombre, f)),
        fila("Total", r.total),
        fila(`Anterior (${r.anterior.desde} al ${r.anterior.hasta})`, r.totalAnterior),
        [],
        ["Ingreso por envío (sin IGV)", soles(r.total.ingresoEnvio)],
      ],
    },
    {
      nombre: "Descuentos",
      filas: [
        ["Vendió", "Descuento (sin IGV)", "Descuento %"],
        ...r.descuentosPorPersona.map((d) => [d.nombre, soles(d.descuento), pct(d.descuentoPct)]),
      ],
    },
    {
      nombre: "Bajo costo",
      filas: [
        [
          "Fecha",
          "Tienda",
          "Producto",
          "Unidades",
          "Venta neta",
          "Costo",
          "Margen",
          "Aprobó",
          "Motivo",
        ],
        ...r.bajoCosto.map((b) => [
          { fecha: b.fecha },
          b.local,
          b.producto,
          b.cantidad,
          soles(b.ventaNeta),
          soles(b.costo),
          soles(b.margen),
          b.autorizo,
          b.motivo,
        ]),
      ],
    },
  ];
}

export function hojasCurvaTallas(r: ReporteCurvaTallas): HojaReporte[] {
  return [
    {
      nombre: "Curva de tallas",
      filas: [
        [`Del ${r.desde} al ${r.hasta}`],
        ...(r.dineroEnTallasLentas !== null
          ? [["En tallas que casi no se venden (a costo)", soles(r.dineroEnTallasLentas)]]
          : []),
        ["Tallas agotadas con demanda", r.tallasAgotadasConDemanda],
        ["Productos con pocos datos (menos de 10 vendidas)", r.pocosDatos],
        [],
        [
          "Producto",
          "Categoría",
          "Marca",
          "Talla",
          "Vendidas",
          "Existencia",
          "% de venta",
          "% de stock",
          "Desajuste",
          "Agotada con demanda",
        ],
        ...r.curvas.flatMap((c) =>
          c.curva.tallas.map((t, i) => [
            c.producto,
            c.categoria,
            c.marca,
            t.talla,
            c.unidades[i]?.vendidas ?? null,
            c.unidades[i]?.existencia ?? null,
            pct(t.pctVenta),
            pct(t.pctStock),
            pct(t.desajuste),
            t.agotadaConDemanda ? "Sí" : null,
          ]),
        ),
      ],
    },
  ];
}
