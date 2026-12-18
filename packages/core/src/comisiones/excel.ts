// El Excel de comisiones del mes para el contador (docs/modulos/comisiones.md, secciones 7 y 8):
// una fila por vendedora con las columnas del cierre. Solo arma filas; el archivo lo escribe la app.
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import type { ComisionesDelMes } from "./servicio";

export function hojasComisiones(
  r: ComisionesDelMes,
  codigos: Readonly<Record<string, string>>,
): HojaReporte[] {
  const soles = (v: string | null): CeldaReporte => (v === null ? null : { soles: v });
  const filas: CeldaReporte[][] = [
    [
      `Comisiones ${r.mes}`,
      r.estado === "cerrado" ? "Mes cerrado" : "Mes abierto: cálculo estimado, no definitivo",
    ],
    [],
    [
      "Vendedora",
      "Tienda",
      "Venta comisionable (sin IGV)",
      "De ella, en liquidación",
      "Devoluciones",
      "De ellas, en liquidación",
      "Venta neta",
      "Meta",
      "Cumplimiento %",
      "Tasa %",
      "Comisión",
      "Ajustes",
      "Total a pagar",
    ],
    ...r.vendedoras.map((v) => [
      v.nombres,
      codigos[v.localId] ?? "",
      soles(v.comisionable),
      soles(v.liquidacion),
      soles(v.devoluciones),
      soles(v.devolucionesLiquidacion),
      soles(v.ventaNeta),
      soles(v.meta),
      // Como texto: el formato «0.0» de % mostraría 99,99 como 100,0 y no llega al tramo.
      v.cumplimiento ?? "Sin meta",
      v.tasa,
      soles(v.comision),
      soles(v.ajustes),
      soles(v.total),
    ]),
  ];
  return [{ nombre: "Comisiones", filas }];
}
