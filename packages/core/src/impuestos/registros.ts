// Registros de ventas y de compras del mes para el contador (docs/modulos/contabilidad.md §12.5,
// entrega 9.3). Mismas reglas que la 9.2 (comprobanteCuenta, crédito fiscal), para que las sumas
// cuadren con «Impuestos del mes». Solo lectura.
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  facturaProveedor,
  importacion,
  importacionDua,
  importacionGasto,
  proveedor,
} from "@aspire/db/schema";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { exigir, sumarDias } from "../analisis/consultas-comunes";
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import { aTexto, monto, multiplicar, redondear, sumar } from "../dinero";
import { comprobanteCuenta } from "./reglas";
import { esquemaFiltrosImpuestos, type FiltrosImpuestos } from "./servicio";

const NOMBRES_TIPO: Record<string, string> = {
  "01": "Factura",
  "03": "Boleta",
  "07": "Nota de crédito",
};

export interface FilaRegistroVenta {
  fecha: string;
  tipo: string;
  serie: string;
  numero: number;
  clienteDocumento: string;
  clienteNombre: string;
  /** En 0 si no cuenta (rechazado o de baja), con el estado que lo explica. */
  base: string;
  igv: string;
  icbper: string;
  total: string;
  estadoSunat: string;
  cuenta: boolean;
  /** En una nota de crédito: el comprobante que modifica. */
  modifica: string | null;
}

export interface FilaRegistroCompra {
  fecha: string;
  tipo: "Factura" | "Boleta" | "DUA" | "Gasto de importación";
  documento: string;
  proveedorDocumento: string;
  proveedorNombre: string;
  moneda: string;
  tipoCambio: string | null;
  base: string;
  /** Lo que da crédito fiscal, en soles. */
  igv: string;
  percepcion: string;
  total: string;
}

export interface RegistrosDelMes {
  mes: string;
  enCurso: boolean;
  ventas: FilaRegistroVenta[];
  compras: FilaRegistroCompra[];
  /** Comprobantes del mes que siguen pendientes o rechazados ante SUNAT. */
  porRevisar: FilaRegistroVenta[];
  totalVentas: { base: string; igv: string; icbper: string; total: string };
  totalCompras: { base: string; igv: string; percepcion: string };
}

function ultimoDia(mes: string): string {
  return sumarDias(`${sumarDias(`${mes}-01`, 31).slice(0, 7)}-01`, -1);
}

const sumarCampo = <T>(filas: readonly T[], campo: (f: T) => string) =>
  aTexto(sumar(monto("0"), ...filas.map((f) => monto(campo(f)))));

/**
 * Los registros de ventas y compras de un mes (por defecto, el mes pasado).
 * Lanza `ErrorDeNegocio` `NO_AUTORIZADO` sin `impuestos.registros`.
 */
export async function registrosDelMes(
  actor: Actor,
  filtros: FiltrosImpuestos = {},
  ahora = new Date(),
): Promise<RegistrosDelMes> {
  exigir(actor, ["impuestos.registros"], ahora);
  const mesActual = diaEnLima(ahora).slice(0, 7);
  const pedido = esquemaFiltrosImpuestos.parse({ mes: filtros.mes ?? null }).mes;
  const mes = pedido ?? sumarDias(`${mesActual}-01`, -1).slice(0, 7);
  const desde = `${mes}-01`;
  const hasta = ultimoDia(mes);
  const db = obtenerDb();
  const referencia = alias(comprobante, "referencia");

  const [docs, facturas, duas, gastos] = await Promise.all([
    db
      .select({
        fecha: comprobante.fechaEmision,
        tipo: comprobante.tipoDocumento,
        serie: comprobante.serie,
        numero: comprobante.correlativo,
        clienteTipo: comprobante.clienteTipoDocumento,
        clienteNumero: comprobante.clienteNumeroDocumento,
        clienteNombre: comprobante.clienteNombre,
        base: comprobante.baseImponible,
        igv: comprobante.igv,
        icbper: comprobante.impuestoBolsas,
        total: comprobante.total,
        estadoSunat: comprobante.estadoSunat,
        porDarDeBaja: comprobante.porDarDeBaja,
        refSerie: referencia.serie,
        refNumero: referencia.correlativo,
      })
      .from(comprobante)
      .leftJoin(referencia, eq(referencia.id, comprobante.comprobanteReferenciaId))
      .where(and(gte(comprobante.fechaEmision, desde), lte(comprobante.fechaEmision, hasta)))
      .orderBy(asc(comprobante.fechaEmision), asc(comprobante.serie), asc(comprobante.correlativo)),
    db
      .select({
        fecha: facturaProveedor.fechaEmision,
        tipo: facturaProveedor.tipoDocumento,
        serie: facturaProveedor.serie,
        numero: facturaProveedor.numero,
        proveedorDocumento: proveedor.numeroDocumento,
        proveedorNombre: proveedor.razonSocial,
        base: facturaProveedor.baseImponible,
        igv: facturaProveedor.igv,
        percepcion: facturaProveedor.percepcion,
        total: facturaProveedor.total,
      })
      .from(facturaProveedor)
      .innerJoin(proveedor, eq(proveedor.id, facturaProveedor.proveedorId))
      .where(
        and(
          eq(facturaProveedor.estado, "registrada"),
          gte(facturaProveedor.fechaEmision, desde),
          lte(facturaProveedor.fechaEmision, hasta),
        ),
      )
      .orderBy(asc(facturaProveedor.fechaEmision)),
    db
      .select({
        fecha: importacionDua.fechaNumeracion,
        numero: importacionDua.numero,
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
      )
      .orderBy(asc(importacionDua.fechaNumeracion)),
    db
      .select({
        fecha: importacionGasto.fechaEmision,
        comprobante: importacionGasto.comprobante,
        numero: importacionGasto.numeroComprobante,
        proveedorDocumento: proveedor.numeroDocumento,
        proveedorNombre: proveedor.razonSocial,
        moneda: importacionGasto.moneda,
        tipoCambio: importacionGasto.tipoCambio,
        base: importacionGasto.base,
        igv: importacionGasto.igv,
        total: importacionGasto.total,
      })
      .from(importacionGasto)
      .innerJoin(importacion, eq(importacion.id, importacionGasto.importacionId))
      .leftJoin(proveedor, eq(proveedor.id, importacionGasto.proveedorId))
      .where(
        and(
          ne(importacion.estado, "anulada"),
          eq(importacionGasto.estimado, false),
          isNull(importacionGasto.anuladoEn),
          inArray(importacionGasto.comprobante, ["factura", "boleta"]),
          gte(importacionGasto.fechaEmision, desde),
          lte(importacionGasto.fechaEmision, hasta),
        ),
      )
      .orderBy(asc(importacionGasto.fechaEmision)),
  ]);

  const ventas: FilaRegistroVenta[] = docs.map((d) => {
    const cuenta = comprobanteCuenta(d);
    const cero = "0.00";
    return {
      fecha: d.fecha,
      tipo: NOMBRES_TIPO[d.tipo] ?? d.tipo,
      serie: d.serie,
      numero: d.numero,
      clienteDocumento: d.clienteNumero,
      clienteNombre: d.clienteNombre,
      base: cuenta ? d.base : cero,
      igv: cuenta ? d.igv : cero,
      icbper: cuenta ? d.icbper : cero,
      total: cuenta ? d.total : cero,
      estadoSunat: d.porDarDeBaja ? "por dar de baja" : d.estadoSunat.replace("_", " "),
      cuenta,
      modifica: d.refSerie && d.refNumero !== null ? `${d.refSerie}-${String(d.refNumero)}` : null,
    };
  });

  const soles = (v: string, tc: string | null) =>
    tc === null ? v : aTexto(redondear(multiplicar(monto(v), monto(tc))));
  const compras: FilaRegistroCompra[] = [
    ...facturas.map((f) => ({
      fecha: f.fecha,
      tipo: f.tipo === "01" ? ("Factura" as const) : ("Boleta" as const),
      documento: `${f.serie}-${f.numero}`,
      proveedorDocumento: f.proveedorDocumento ?? "",
      proveedorNombre: f.proveedorNombre,
      moneda: "PEN",
      tipoCambio: null,
      base: f.base,
      igv: f.tipo === "01" ? f.igv : "0.00",
      percepcion: f.percepcion ?? "0.00",
      total: f.total,
    })),
    ...duas.map((d) => {
      const igv = aTexto(sumar(monto(d.igv), monto(d.ipm)));
      return {
        fecha: d.fecha,
        tipo: "DUA" as const,
        documento: d.numero,
        proveedorDocumento: "",
        proveedorNombre: "SUNAT (Aduanas)",
        moneda: "PEN",
        tipoCambio: null,
        base: "0.00",
        igv,
        percepcion: d.percepcion,
        total: igv,
      };
    }),
    ...gastos.map((g) => ({
      fecha: g.fecha,
      tipo: "Gasto de importación" as const,
      documento: g.numero ?? "",
      proveedorDocumento: g.proveedorDocumento ?? "",
      proveedorNombre: g.proveedorNombre ?? "",
      moneda: g.moneda,
      tipoCambio: g.tipoCambio,
      base: soles(g.base, g.tipoCambio),
      igv: g.comprobante === "factura" ? soles(g.igv, g.tipoCambio) : "0.00",
      percepcion: "0.00",
      total: soles(g.total, g.tipoCambio),
    })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha));

  return {
    mes,
    enCurso: mes >= mesActual,
    ventas,
    compras,
    porRevisar: ventas.filter(
      (v) => v.estadoSunat === "pendiente" || v.estadoSunat === "rechazado",
    ),
    totalVentas: {
      base: sumarCampo(ventas, (v) => (v.tipo === "Nota de crédito" ? `-${v.base}` : v.base)),
      igv: sumarCampo(ventas, (v) => (v.tipo === "Nota de crédito" ? `-${v.igv}` : v.igv)),
      icbper: sumarCampo(ventas, (v) => (v.tipo === "Nota de crédito" ? `-${v.icbper}` : v.icbper)),
      total: sumarCampo(ventas, (v) => (v.tipo === "Nota de crédito" ? `-${v.total}` : v.total)),
    },
    totalCompras: {
      base: sumarCampo(compras, (c) => c.base),
      igv: sumarCampo(compras, (c) => c.igv),
      percepcion: sumarCampo(compras, (c) => c.percepcion),
    },
  };
}

/** El Excel con las tres hojas: ventas, compras y por revisar. */
export function hojasRegistros(r: RegistrosDelMes): HojaReporte[] {
  const s = (v: string): CeldaReporte => ({ soles: v });
  const filaVenta = (v: FilaRegistroVenta): CeldaReporte[] => [
    v.fecha,
    v.tipo,
    v.serie,
    v.numero,
    v.clienteDocumento,
    v.clienteNombre,
    s(v.base),
    s(v.igv),
    s(v.icbper),
    s(v.total),
    v.estadoSunat,
    v.modifica,
  ];
  const encabezadoVenta = [
    "Fecha",
    "Tipo",
    "Serie",
    "Número",
    "Documento del cliente",
    "Cliente",
    "Base",
    "IGV",
    "ICBPER",
    "Total",
    "Estado SUNAT",
    "Modifica a",
  ];
  return [
    {
      nombre: "Ventas",
      filas: [
        [`Registro de ventas de ${r.mes}. Las notas de crédito restan en los totales.`],
        encabezadoVenta,
        ...r.ventas.map(filaVenta),
        [],
        [
          "Totales",
          null,
          null,
          null,
          null,
          null,
          s(r.totalVentas.base),
          s(r.totalVentas.igv),
          s(r.totalVentas.icbper),
          s(r.totalVentas.total),
        ],
      ],
    },
    {
      nombre: "Compras",
      filas: [
        [`Registro de compras de ${r.mes}. Montos en soles; el IGV es el que da crédito fiscal.`],
        [
          "Fecha",
          "Tipo",
          "Serie y número",
          "RUC del proveedor",
          "Proveedor",
          "Moneda",
          "Tipo de cambio",
          "Base",
          "IGV",
          "Percepción",
          "Total",
        ],
        ...r.compras.map((c) => [
          c.fecha,
          c.tipo,
          c.documento,
          c.proveedorDocumento,
          c.proveedorNombre,
          c.moneda,
          c.tipoCambio,
          s(c.base),
          s(c.igv),
          s(c.percepcion),
          s(c.total),
        ]),
        [],
        [
          "Totales",
          null,
          null,
          null,
          null,
          null,
          null,
          s(r.totalCompras.base),
          s(r.totalCompras.igv),
          s(r.totalCompras.percepcion),
        ],
      ],
    },
    {
      nombre: "Por revisar",
      filas: [
        ["Comprobantes del mes pendientes o rechazados ante SUNAT: revisarlos antes de declarar."],
        encabezadoVenta,
        ...r.porRevisar.map(filaVenta),
      ],
    },
  ];
}
