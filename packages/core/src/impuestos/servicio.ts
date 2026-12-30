// Impuestos del mes y límite del RER (docs/modulos/contabilidad.md §12, entrega 9.2b): lee los
// comprobantes, las facturas de proveedor y las importaciones y arma los estimados con las reglas
// puras. Solo lectura: no guarda nada.
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  facturaProveedor,
  importacion,
  importacionDua,
  importacionGasto,
} from "@aspire/db/schema";
import { and, eq, gte, isNull, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { exigir, sumarDias } from "../analisis/consultas-comunes";
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import { aTexto, monto, sumar } from "../dinero";
import {
  avisoLimiteRer,
  comprasDelAnio,
  comprobanteCuenta,
  encadenarMeses,
  PRIMER_MES_DECLARADO,
  TOPE_ANUAL_RER,
  type AvisoLimiteRer,
  type CompraDelMes,
  type DocumentoVentaDelMes,
  type ImpuestosDelMes,
} from "./reglas";

export const esquemaFiltrosImpuestos = z.object({
  /** `AAAA-MM`. Sin mes (o con uno que no vale): el mes pasado, que es el que toca declarar. */
  mes: z
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
    .nullable()
    .catch(null),
});
export type FiltrosImpuestos = Partial<z.input<typeof esquemaFiltrosImpuestos>>;

export type MesImpuestos = ImpuestosDelMes & {
  mes: string;
  /** IGV a pagar más la cuota del RER. */
  totalAPagar: string;
};

export interface ReporteImpuestos {
  mes: string;
  /** El mes todavía no termina: las cifras pueden cambiar. */
  enCurso: boolean;
  /** El mes es anterior al primero declarado: no hay cifras. */
  antesDelInicio: boolean;
  actual: MesImpuestos | null;
  /** Los meses del año del mes pedido, hasta ese mes. */
  mesesDelAnio: MesImpuestos[];
  tope: string;
  ventasDelAnio: string;
  comprasDelAnio: string;
  avisoVentas: AvisoLimiteRer | null;
  avisoCompras: AvisoLimiteRer | null;
}

function ultimoDia(mes: string): string {
  return sumarDias(`${sumarDias(`${mes}-01`, 31).slice(0, 7)}-01`, -1);
}

/** Los comprobantes desde el primer mes declarado hasta `hasta`, como los leen las reglas. */
export async function ventasParaImpuestos(
  hasta: string,
): Promise<(DocumentoVentaDelMes & { id: string })[]> {
  const filas = await obtenerDb()
    .select({
      id: comprobante.id,
      tipo: comprobante.tipoDocumento,
      fechaEmision: comprobante.fechaEmision,
      base: comprobante.baseImponible,
      igv: comprobante.igv,
      estadoSunat: comprobante.estadoSunat,
      porDarDeBaja: comprobante.porDarDeBaja,
    })
    .from(comprobante)
    .where(
      and(
        gte(comprobante.fechaEmision, `${PRIMER_MES_DECLARADO}-01`),
        lte(comprobante.fechaEmision, hasta),
      ),
    );
  // Los montos del comprobante final de una personalización ya restan su anticipo (0054): no
  // hay nada que regularizar aquí.
  return filas.map((f) => ({
    id: f.id,
    tipo: f.tipo === "07" ? "nota_credito" : "comprobante",
    fechaEmision: f.fechaEmision,
    base: f.base,
    igv: f.igv,
    anulado: !comprobanteCuenta(f),
  }));
}

async function leerCompras(desde: string, hasta: string): Promise<CompraDelMes[]> {
  const db = obtenerDb();
  const [facturas, duas, gastos] = await Promise.all([
    db
      .select({
        tipo: facturaProveedor.tipoDocumento,
        fechaEmision: facturaProveedor.fechaEmision,
        base: facturaProveedor.baseImponible,
        igv: facturaProveedor.igv,
        percepcion: facturaProveedor.percepcion,
        estado: facturaProveedor.estado,
      })
      .from(facturaProveedor)
      .where(
        and(gte(facturaProveedor.fechaEmision, desde), lte(facturaProveedor.fechaEmision, hasta)),
      ),
    db
      .select({
        fechaEmision: importacionDua.fechaNumeracion,
        igv: importacionDua.igv,
        ipm: importacionDua.ipm,
        percepcion: importacionDua.percepcion,
      })
      .from(importacionDua)
      .innerJoin(importacion, eq(importacion.id, importacionDua.importacionId))
      .where(
        and(
          ne(importacion.estado, "anulada"),
          gte(importacionDua.fechaNumeracion, desde),
          lte(importacionDua.fechaNumeracion, hasta),
        ),
      ),
    db
      .select({
        fechaEmision: importacionGasto.fechaEmision,
        base: importacionGasto.base,
        igv: importacionGasto.igv,
        tipoCambio: importacionGasto.tipoCambio,
      })
      .from(importacionGasto)
      .innerJoin(importacion, eq(importacion.id, importacionGasto.importacionId))
      .where(
        and(
          ne(importacion.estado, "anulada"),
          eq(importacionGasto.estimado, false),
          isNull(importacionGasto.anuladoEn),
          gte(importacionGasto.fechaEmision, desde),
          lte(importacionGasto.fechaEmision, hasta),
        ),
      ),
  ]);
  return [
    ...facturas.map((f) => ({
      tipo: f.tipo === "01" ? ("factura" as const) : ("boleta" as const),
      fechaEmision: f.fechaEmision,
      base: f.base,
      igv: f.igv,
      percepcion: f.percepcion,
      tipoCambio: null,
      anulada: f.estado === "anulada",
    })),
    ...duas.map((d) => ({
      tipo: "dua" as const,
      fechaEmision: d.fechaEmision,
      base: "0",
      igv: aTexto(sumar(monto(d.igv), monto(d.ipm))),
      percepcion: d.percepcion,
      tipoCambio: null,
      anulada: false,
    })),
    // Sin factura, el IGV es 0 por un check de la 0057: solo suma a las compras del año.
    ...gastos.map((g) => ({
      tipo: "gasto_importacion" as const,
      fechaEmision: g.fechaEmision,
      base: g.base,
      igv: g.igv,
      percepcion: null,
      tipoCambio: g.tipoCambio,
      anulada: false,
    })),
  ];
}

function conTotal(m: ImpuestosDelMes & { mes: string }): MesImpuestos {
  return { ...m, totalAPagar: aTexto(sumar(monto(m.igvAPagar), monto(m.cuotaRer))) };
}

/**
 * IGV y cuota del RER estimados del mes pedido, los meses de su año y lo acumulado frente al tope.
 * Lanza `ErrorDeNegocio` `NO_AUTORIZADO` sin `impuestos.ver`.
 */
export async function reporteImpuestos(
  actor: Actor,
  filtros: FiltrosImpuestos = {},
  ahora = new Date(),
): Promise<ReporteImpuestos> {
  exigir(actor, ["impuestos.ver"], ahora);
  const mesActual = diaEnLima(ahora).slice(0, 7);
  const pedido = esquemaFiltrosImpuestos.parse({ mes: filtros.mes ?? null }).mes;
  const mes = pedido ?? sumarDias(`${mesActual}-01`, -1).slice(0, 7);
  const anio = mes.slice(0, 4);
  const vacio: ReporteImpuestos = {
    mes,
    enCurso: mes >= mesActual,
    antesDelInicio: true,
    actual: null,
    mesesDelAnio: [],
    tope: TOPE_ANUAL_RER,
    ventasDelAnio: "0.00",
    comprasDelAnio: "0.00",
    avisoVentas: null,
    avisoCompras: null,
  };
  if (mes < PRIMER_MES_DECLARADO) return vacio;

  const hasta = ultimoDia(mes);
  // Las compras del año desde enero; la cadena del saldo a favor, desde el primer mes declarado.
  const inicioAnio = `${anio}-01-01`;
  const inicioCadena = `${PRIMER_MES_DECLARADO}-01`;
  const desdeCompras = inicioAnio < inicioCadena ? inicioAnio : inicioCadena;
  const [ventas, compras] = await Promise.all([
    ventasParaImpuestos(hasta),
    leerCompras(desdeCompras, hasta),
  ]);
  const meses = encadenarMeses({ hasta: mes, ventas, compras }).map(conTotal);
  const delAnio = meses.filter((m) => m.mes.startsWith(anio));
  const ventasDelAnio = aTexto(sumar(monto("0"), ...delAnio.map((m) => monto(m.baseVentas))));
  const comprasAnio = comprasDelAnio(compras, anio);
  return {
    ...vacio,
    antesDelInicio: false,
    actual: meses.at(-1) ?? null,
    mesesDelAnio: delAnio,
    ventasDelAnio,
    comprasDelAnio: comprasAnio,
    avisoVentas: avisoLimiteRer(ventasDelAnio),
    avisoCompras: avisoLimiteRer(comprasAnio),
  };
}

/** El Excel de Análisis → Impuestos, con los mismos números que la pantalla. */
export function hojasImpuestos(r: ReporteImpuestos): HojaReporte[] {
  const s = (v: string): CeldaReporte => ({ soles: v });
  return [
    {
      nombre: "Impuestos",
      filas: [
        [
          `Impuestos estimados del año ${r.mes.slice(0, 4)} hasta ${r.mes} (RER). La cifra oficial es la del contador.`,
        ],
        [
          "Mes",
          "Ventas sin IGV",
          "IGV de ventas",
          "IGV de compras",
          "Percepciones",
          "IGV a pagar",
          "Saldo a favor que pasa",
          "Cuota RER (1.5 %)",
          "Total a pagar",
        ],
        ...r.mesesDelAnio.map((m) => [
          m.mes,
          s(m.baseVentas),
          s(m.igvVentas),
          s(m.igvCompras),
          s(m.percepciones),
          s(m.igvAPagar),
          s(m.saldoAFavorSiguiente),
          s(m.cuotaRer),
          s(m.totalAPagar),
        ]),
        [],
        ["Ventas del año", s(r.ventasDelAnio)],
        ["Compras del año", s(r.comprasDelAnio)],
        ["Tope del RER", s(r.tope)],
      ],
    },
  ];
}
