// Reporte mensual de bolsas plásticas e ICBPER (docs/modulos/bolsas.md, BO-11): lo que se declara
// en el formulario 1670 y, para decidir, cuánto dejan o cuestan las bolsas.
import { obtenerDb } from "@aspire/db";
import { local, venta, ventaLinea } from "@aspire/db/schema";
import { and, eq, gt, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { localesPermitidos, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { rangoLima } from "../auditoria/consulta";
import { aTexto, monto, restar, sumar } from "../dinero";
import { resumenBolsas } from "../ventas/bolsas";
import { alcanceDe, exigir, sumarDias } from "./consultas-comunes";
import type { CeldaReporte, HojaReporte } from "./excel-reportes";

export const esquemaFiltrosBolsas = z.object({
  /** `YYYY-MM`. Sin mes (o con uno que no vale): el mes pasado, que es el que toca declarar. */
  mes: z
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
    .nullable()
    .catch(null),
});
export type FiltrosBolsas = Partial<z.input<typeof esquemaFiltrosBolsas>>;

export interface MontosBolsas {
  bolsas: number;
  /** ICBPER cobrado: lo que se paga a SUNAT. */
  impuesto: string;
  /** Lo cobrado por las bolsas, sin IGV ni ICBPER. */
  ventaNeta: string;
  /** Nulos sin `costos.ver`. */
  costo: string | null;
  margen: string | null;
}

export interface ReporteBolsas {
  mes: string;
  desde: string;
  hasta: string;
  /** El mes todavía no termina: el total puede subir. */
  enCurso: boolean;
  /** El actor ve todos los locales: el total sirve para la declaración de la empresa. */
  todosLosLocales: boolean;
  conCostos: boolean;
  total: MontosBolsas;
  /** Bolsas de ventas anuladas: no suman. */
  anuladas: number;
  porTienda: (MontosBolsas & { localId: string; codigo: string; nombre: string })[];
}

interface LineaBolsa {
  localId: string;
  codigo: string;
  nombre: string;
  cantidad: number;
  impuestoBolsas: string;
  base: string;
  costo: string;
  ventaAnulada: boolean;
}

function montosDe(lineas: readonly LineaBolsa[], conCostos: boolean): MontosBolsas {
  const vigentes = lineas.filter((l) => !l.ventaAnulada);
  const ventaNeta = sumar(...vigentes.map((l) => monto(l.base)));
  const costo = sumar(...vigentes.map((l) => monto(l.costo)));
  return {
    ...resumenBolsas(lineas),
    ventaNeta: aTexto(ventaNeta),
    costo: conCostos ? aTexto(costo) : null,
    margen: conCostos ? aTexto(restar(ventaNeta, costo)) : null,
  };
}

/**
 * Bolsas plásticas vendidas en un mes (hora de Lima), por tienda y en total, en los locales que el
 * actor ve. Suma el impuesto que guardó cada venta y deja fuera las anuladas.
 * Lanza `ErrorDeNegocio` `NO_AUTORIZADO` sin `reportes.ventas`.
 */
export async function reporteBolsas(
  actor: Actor,
  filtros: FiltrosBolsas = {},
  ahora = new Date(),
): Promise<ReporteBolsas> {
  exigir(actor, ["reportes.ventas"], ahora);
  const mesActual = diaEnLima(ahora).slice(0, 7);
  const pedido = esquemaFiltrosBolsas.parse({ mes: filtros.mes ?? null }).mes;
  const mes = pedido ?? sumarDias(`${mesActual}-01`, -1).slice(0, 7);
  const desde = `${mes}-01`;
  const hasta = sumarDias(`${sumarDias(desde, 31).slice(0, 7)}-01`, -1);
  const rango = rangoLima(desde, hasta);
  if (!rango.desde || !rango.hasta) throw new Error("Mes sin fechas.");

  const alcance = alcanceDe(actor, ["reportes.ventas"], ahora);
  const conCostos = localesPermitidos(actor, "costos.ver", ahora) === "todos";
  const lineas: LineaBolsa[] =
    alcance !== "todos" && alcance.length === 0
      ? []
      : (
          await obtenerDb()
            .select({
              localId: venta.localId,
              codigo: local.codigo,
              nombre: local.nombre,
              cantidad: ventaLinea.cantidad,
              impuestoBolsas: ventaLinea.impuestoBolsas,
              base: ventaLinea.baseImponible,
              costo: ventaLinea.costoTotal,
              estado: venta.estado,
            })
            .from(ventaLinea)
            .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
            .innerJoin(local, eq(local.id, venta.localId))
            .where(
              and(
                gt(ventaLinea.impuestoBolsas, "0"),
                gte(venta.fecha, rango.desde),
                lt(venta.fecha, rango.hasta),
                alcance === "todos" ? undefined : inArray(venta.localId, [...alcance]),
              ),
            )
        ).map(({ estado, ...l }) => ({ ...l, ventaAnulada: estado === "anulada" }));

  const tiendas = new Map<string, LineaBolsa[]>();
  for (const l of lineas) tiendas.set(l.localId, [...(tiendas.get(l.localId) ?? []), l]);
  return {
    mes,
    desde,
    hasta,
    enCurso: mes >= mesActual,
    todosLosLocales: alcance === "todos",
    conCostos,
    total: montosDe(lineas, conCostos),
    anuladas: lineas.filter((l) => l.ventaAnulada).reduce((suma, l) => suma + l.cantidad, 0),
    porTienda: [...tiendas]
      .flatMap(([localId, suyas]) => {
        const [una] = suyas;
        return una
          ? [{ localId, codigo: una.codigo, nombre: una.nombre, ...montosDe(suyas, conCostos) }]
          : [];
      })
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  };
}

/** El Excel del reporte, con los mismos números que la pantalla. */
export function hojasBolsas(r: ReporteBolsas): HojaReporte[] {
  const soles = (v: string | null): CeldaReporte => (v === null ? null : { soles: v });
  const fila = (nombre: string, m: MontosBolsas): CeldaReporte[] => [
    nombre,
    m.bolsas,
    soles(m.impuesto),
    soles(m.ventaNeta),
    ...(r.conCostos ? [soles(m.costo), soles(m.margen)] : []),
  ];
  return [
    {
      nombre: "Bolsas",
      filas: [
        [`Bolsas plásticas del ${r.desde} al ${r.hasta}`],
        [
          "Tienda",
          "Bolsas",
          "ICBPER",
          "Venta sin impuestos",
          ...(r.conCostos ? ["Costo", "Margen"] : []),
        ],
        ...r.porTienda.map((t) => fila(`${t.codigo} · ${t.nombre}`, t)),
        fila("Total", r.total),
        [],
        ["Bolsas de ventas anuladas (no suman)", r.anuladas],
      ],
    },
  ];
}
