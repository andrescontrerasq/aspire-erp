// Consultas de facturas del proveedor (docs/modulos/compras.md, secciones 7 y 8, y sección 14,
// puntos 29 a 31). Solo leen. El contador ve el documento y sus totales, pero no las líneas por
// SKU ni las diferencias de costo: eso necesita `costos.ver`.
import { obtenerDb } from "@aspire/db";
import {
  facturaProveedor,
  facturaProveedorLinea,
  facturaProveedorRecepcion,
  producto,
  proveedor,
  recepcion,
  recepcionLinea,
  sku,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import type { Ejecutor } from "../auditoria";
import { aTexto, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  costoFacturado,
  diferenciasDeCantidad,
  diferenciasDeCosto,
  type DiferenciaDeCantidad,
  type DiferenciaDeCosto,
} from "./factura";

const LIMITE_LISTA = 500;

export interface FacturaResumen {
  id: string;
  proveedorId: string;
  proveedor: string;
  rucProveedor: string | null;
  tipoDocumento: "01" | "03";
  serie: string;
  numero: string;
  /** `YYYY-MM-DD`. */
  fechaEmision: string;
  fechaVencimiento: string | null;
  estado: "registrada" | "anulada";
  baseImponible: string;
  igv: string;
  /** La suma de las líneas. */
  total: string;
  totalImpreso: string;
  /** Total impreso menos la suma de las líneas (redondeo del proveedor, hasta S/ 0.10). */
  diferenciaRedondeo: string;
  percepcion: string | null;
  /** Total impreso más la percepción. */
  totalAPagar: string;
  creadoPor: string;
}

export interface LineaFacturaVista {
  id: string;
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidad: number;
  valorUnitario: string;
  afectacionIgv: string;
  baseImponible: string;
  igv: string;
  total: string;
}

export interface LineaGastoVista {
  id: string;
  descripcion: string;
  cantidad: number;
  valorUnitario: string;
  afectacionIgv: string;
  baseImponible: string;
  igv: string;
  total: string;
}

type ConProducto<T> = T & { codigoSku: string; producto: string };

export interface DiferenciasFactura {
  costo: ConProducto<DiferenciaDeCosto>[];
  cantidad: ConProducto<DiferenciaDeCantidad>[];
}

export interface FacturaDetalle extends FacturaResumen {
  recepciones: { id: string; numero: string; fecha: Date; total: string }[];
  lineasGasto: LineaGastoVista[];
  /** Las líneas por SKU. Solo con `costos.ver`; si no (el contador), `null`. */
  lineas: LineaFacturaVista[] | null;
  /** Solo con `costos.ver` y si la factura está registrada; si no, `null`. */
  diferencias: DiferenciasFactura | null;
}

const columnasFactura = {
  id: facturaProveedor.id,
  proveedorId: facturaProveedor.proveedorId,
  proveedor: proveedor.razonSocial,
  rucProveedor: proveedor.numeroDocumento,
  tipoDocumento: facturaProveedor.tipoDocumento,
  serie: facturaProveedor.serie,
  numero: facturaProveedor.numero,
  fechaEmision: facturaProveedor.fechaEmision,
  fechaVencimiento: facturaProveedor.fechaVencimiento,
  estado: facturaProveedor.estado,
  baseImponible: facturaProveedor.baseImponible,
  igv: facturaProveedor.igv,
  total: facturaProveedor.total,
  totalImpreso: facturaProveedor.totalImpreso,
  percepcion: facturaProveedor.percepcion,
  creadoPor: usuario.name,
};

function facturasCon(db: Ejecutor) {
  return db
    .select(columnasFactura)
    .from(facturaProveedor)
    .innerJoin(proveedor, eq(proveedor.id, facturaProveedor.proveedorId))
    .innerJoin(usuario, eq(usuario.id, facturaProveedor.createdBy));
}

function comoResumen(fila: Omit<FacturaResumen, "diferenciaRedondeo" | "totalAPagar">) {
  return {
    ...fila,
    diferenciaRedondeo: aTexto(restar(monto(fila.totalImpreso), monto(fila.total))),
    totalAPagar: aTexto(sumar(monto(fila.totalImpreso), monto(fila.percepcion ?? "0"))),
  };
}

const fecha = z.iso.date().nullable().catch(null);

export const esquemaFiltrosFacturas = z.object({
  /** Fecha de emisión desde y hasta (incluidas), `YYYY-MM-DD`. */
  desde: fecha,
  hasta: fecha,
  proveedorId: z.uuid().nullable().catch(null),
  estado: z.enum(["registrada", "anulada"]).nullable().catch(null),
});
export type FiltrosFacturas = Partial<z.infer<typeof esquemaFiltrosFacturas>>;

function condicionesFacturas(filtros: FiltrosFacturas): SQL[] {
  const { desde, hasta, proveedorId, estado } = esquemaFiltrosFacturas.parse({
    desde: filtros.desde ?? null,
    hasta: filtros.hasta ?? null,
    proveedorId: filtros.proveedorId ?? null,
    estado: filtros.estado ?? null,
  });
  const condiciones: SQL[] = [];
  if (desde) condiciones.push(gte(facturaProveedor.fechaEmision, desde));
  if (hasta) condiciones.push(lte(facturaProveedor.fechaEmision, hasta));
  if (proveedorId) condiciones.push(eq(facturaProveedor.proveedorId, proveedorId));
  if (estado) condiciones.push(eq(facturaProveedor.estado, estado));
  return condiciones;
}

/**
 * Facturas del proveedor por periodo de emisión, proveedor y estado, de la más nueva a la más
 * antigua, con base, IGV y total (lo que usará el contador para el registro de compras).
 */
export async function listarFacturas(
  actor: Actor,
  filtros: FiltrosFacturas = {},
): Promise<FacturaResumen[]> {
  autorizar(actor, "compras.ver_documentos");
  const filas = await facturasCon(obtenerDb())
    .where(and(...condicionesFacturas(filtros)))
    .orderBy(desc(facturaProveedor.fechaEmision), desc(facturaProveedor.createdAt))
    .limit(LIMITE_LISTA);
  return filas.map(comoResumen);
}

/** Código y nombre de los SKUs, para mostrar las diferencias. */
async function nombresDeSkus(
  db: Ejecutor,
  skuIds: readonly string[],
): Promise<Map<string, { codigoSku: string; producto: string }>> {
  if (skuIds.length === 0) return new Map();
  const filas = await db
    .select({ id: sku.id, codigoSku: sku.codigoSku, producto: producto.nombre })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(inArray(sku.id, [...new Set(skuIds)]));
  return new Map(filas.map((f) => [f.id, { codigoSku: f.codigoSku, producto: f.producto }]));
}

/**
 * Las diferencias de costo y de cantidad de cada factura con sus recepciones ligadas (sección 14,
 * puntos 29 y 30). La cantidad se compara con lo que falta facturar: lo recibido menos lo que ya
 * facturaron otras facturas registradas de esas mismas recepciones.
 */
async function diferenciasDeFacturas(
  db: Ejecutor,
  facturas: readonly { id: string; tipoDocumento: "01" | "03" }[],
): Promise<Map<string, DiferenciasFactura>> {
  const resultado = new Map<string, DiferenciasFactura>();
  if (facturas.length === 0) return resultado;
  const ids = facturas.map((f) => f.id);

  const enlaces = await db
    .select({
      facturaId: facturaProveedorRecepcion.facturaProveedorId,
      recepcionId: facturaProveedorRecepcion.recepcionId,
    })
    .from(facturaProveedorRecepcion)
    .where(inArray(facturaProveedorRecepcion.facturaProveedorId, ids));
  const recepcionIds = [...new Set(enlaces.map((e) => e.recepcionId))];

  const recibidas =
    recepcionIds.length === 0
      ? []
      : await db
          .select({
            recepcionId: recepcionLinea.recepcionId,
            skuId: recepcionLinea.skuId,
            cantidad: recepcionLinea.cantidad,
            costoUnitario: recepcionLinea.costoUnitario,
          })
          .from(recepcionLinea)
          .where(inArray(recepcionLinea.recepcionId, recepcionIds));

  // Todas las facturas registradas de esas recepciones (las pedidas y las otras).
  const enlacesDeRecepciones =
    recepcionIds.length === 0
      ? []
      : await db
          .select({
            facturaId: facturaProveedorRecepcion.facturaProveedorId,
            recepcionId: facturaProveedorRecepcion.recepcionId,
          })
          .from(facturaProveedorRecepcion)
          .innerJoin(
            facturaProveedor,
            eq(facturaProveedor.id, facturaProveedorRecepcion.facturaProveedorId),
          )
          .where(
            and(
              inArray(facturaProveedorRecepcion.recepcionId, recepcionIds),
              eq(facturaProveedor.estado, "registrada"),
            ),
          );
  const facturasConLineas = [...new Set([...ids, ...enlacesDeRecepciones.map((e) => e.facturaId)])];
  const lineasFacturadas = await db
    .select({
      facturaId: facturaProveedorLinea.facturaProveedorId,
      skuId: facturaProveedorLinea.skuId,
      cantidad: facturaProveedorLinea.cantidad,
      valorUnitario: facturaProveedorLinea.valorUnitario,
      total: facturaProveedorLinea.total,
    })
    .from(facturaProveedorLinea)
    .where(inArray(facturaProveedorLinea.facturaProveedorId, facturasConLineas));

  const skuIds = [
    ...recibidas.map((r) => r.skuId),
    ...lineasFacturadas.flatMap((l) => (l.skuId === null ? [] : [l.skuId])),
  ];
  const nombres = await nombresDeSkus(db, skuIds);
  const conProducto = <T extends { skuId: string }>(fila: T): ConProducto<T> => ({
    ...fila,
    codigoSku: nombres.get(fila.skuId)?.codigoSku ?? "",
    producto: nombres.get(fila.skuId)?.producto ?? "",
  });

  for (const factura of facturas) {
    const suyas = new Set(
      enlaces.filter((e) => e.facturaId === factura.id).map((e) => e.recepcionId),
    );
    const recibido = recibidas.filter((r) => suyas.has(r.recepcionId));
    const otras = new Set(
      enlacesDeRecepciones
        .filter((e) => e.facturaId !== factura.id && suyas.has(e.recepcionId))
        .map((e) => e.facturaId),
    );
    const propias = lineasFacturadas.filter((l) => l.facturaId === factura.id);
    const facturadoEnOtras = lineasFacturadas.flatMap((l) =>
      otras.has(l.facturaId) && l.skuId !== null ? [{ skuId: l.skuId, cantidad: l.cantidad }] : [],
    );

    // El mismo SKU al mismo costo en dos recepciones se compara una sola vez.
    const costosRecibidos = new Map<string, { skuId: string; costoUnitario: string }>();
    for (const r of recibido) {
      costosRecibidos.set(`${r.skuId}|${r.costoUnitario}`, {
        skuId: r.skuId,
        costoUnitario: r.costoUnitario,
      });
    }
    resultado.set(factura.id, {
      costo: diferenciasDeCosto({
        recibido: [...costosRecibidos.values()],
        facturado: propias.map((l) => ({
          skuId: l.skuId,
          costoUnitario: costoFacturado(l, factura.tipoDocumento),
        })),
      }).map(conProducto),
      cantidad: diferenciasDeCantidad({ recibido, facturadoEnOtras, facturado: propias }).map(
        conProducto,
      ),
    });
  }
  return resultado;
}

/**
 * La factura con sus recepciones y líneas. Las líneas por SKU y las diferencias de costo y de
 * cantidad, solo con `costos.ver` (el contador ve cabecera, totales y líneas de gasto).
 */
export async function obtenerFactura(actor: Actor, facturaId: string): Promise<FacturaDetalle> {
  autorizar(actor, "compras.ver_documentos");
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver");
  const id = z.uuid().parse(facturaId);
  const db = obtenerDb();
  const [cabecera] = await facturasCon(db).where(eq(facturaProveedor.id, id));
  if (!cabecera) throw new ErrorDeNegocio("FACTURA_NO_EXISTE", "La factura no existe.");

  const recepciones = await db
    .select({
      id: recepcion.id,
      numero: recepcion.numero,
      fecha: recepcion.fecha,
      total: recepcion.total,
    })
    .from(facturaProveedorRecepcion)
    .innerJoin(recepcion, eq(recepcion.id, facturaProveedorRecepcion.recepcionId))
    .where(eq(facturaProveedorRecepcion.facturaProveedorId, id))
    .orderBy(asc(recepcion.numero));

  const columnasMontos = {
    id: facturaProveedorLinea.id,
    cantidad: facturaProveedorLinea.cantidad,
    valorUnitario: facturaProveedorLinea.valorUnitario,
    afectacionIgv: facturaProveedorLinea.afectacionIgv,
    baseImponible: facturaProveedorLinea.baseImponible,
    igv: facturaProveedorLinea.igv,
    total: facturaProveedorLinea.total,
  };
  const gastos = await db
    .select({ ...columnasMontos, descripcion: facturaProveedorLinea.descripcion })
    .from(facturaProveedorLinea)
    .where(
      and(eq(facturaProveedorLinea.facturaProveedorId, id), isNull(facturaProveedorLinea.skuId)),
    )
    .orderBy(asc(facturaProveedorLinea.createdAt), asc(facturaProveedorLinea.id));

  let lineas: LineaFacturaVista[] | null = null;
  let diferencias: DiferenciasFactura | null = null;
  if (conCostos) {
    const filas = await db
      .select({
        ...columnasMontos,
        skuId: facturaProveedorLinea.skuId,
        codigoSku: sku.codigoSku,
        producto: producto.nombre,
      })
      .from(facturaProveedorLinea)
      .innerJoin(sku, eq(sku.id, facturaProveedorLinea.skuId))
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(
        and(
          eq(facturaProveedorLinea.facturaProveedorId, id),
          isNotNull(facturaProveedorLinea.skuId),
        ),
      )
      .orderBy(asc(facturaProveedorLinea.createdAt), asc(facturaProveedorLinea.id));
    lineas = filas.map((f) => ({ ...f, skuId: f.skuId ?? "" }));
    if (cabecera.estado === "registrada") {
      diferencias = (await diferenciasDeFacturas(db, [cabecera])).get(id) ?? null;
    }
  }

  return {
    ...comoResumen(cabecera),
    recepciones,
    lineasGasto: gastos.map((g) => ({ ...g, descripcion: g.descripcion ?? "" })),
    lineas,
    diferencias,
  };
}

export interface FilaDiferenciaFactura {
  facturaId: string;
  documento: string;
  proveedor: string;
  fechaEmision: string;
  tipo: "costo" | "cantidad";
  skuId: string;
  codigoSku: string;
  producto: string;
  /** Costo con que se recibió (6 decimales) o cantidad que faltaba facturar. */
  recibido: string;
  /** Costo según el documento (6 decimales) o cantidad facturada. */
  facturado: string;
  /** Facturado menos recibido. */
  diferencia: string;
}

/**
 * Reporte de diferencias entre recepción y factura (sección 8): costo («recibido a S/ 21.50,
 * facturado a S/ 22.00») y cantidad. Solo facturas registradas. Solo avisa: el kardex no cambia.
 */
export async function listarDiferenciasDeFacturas(
  actor: Actor,
  filtros: Omit<FiltrosFacturas, "estado"> = {},
): Promise<FilaDiferenciaFactura[]> {
  autorizar(actor, "compras.ver_documentos");
  autorizar(actor, "costos.ver");
  const db = obtenerDb();
  const facturas = await facturasCon(db)
    .where(and(...condicionesFacturas({ ...filtros, estado: "registrada" })))
    .orderBy(desc(facturaProveedor.fechaEmision), desc(facturaProveedor.createdAt))
    .limit(LIMITE_LISTA);
  const diferencias = await diferenciasDeFacturas(db, facturas);

  const filas: FilaDiferenciaFactura[] = [];
  for (const f of facturas) {
    const base = {
      facturaId: f.id,
      documento: `${f.serie}-${f.numero}`,
      proveedor: f.proveedor,
      fechaEmision: f.fechaEmision,
    };
    const suyas = diferencias.get(f.id);
    for (const d of suyas?.costo ?? []) {
      filas.push({
        ...base,
        tipo: "costo",
        skuId: d.skuId,
        codigoSku: d.codigoSku,
        producto: d.producto,
        recibido: d.costoRecibido,
        facturado: d.costoFacturado,
        diferencia: d.diferencia,
      });
    }
    for (const d of suyas?.cantidad ?? []) {
      filas.push({
        ...base,
        tipo: "cantidad",
        skuId: d.skuId,
        codigoSku: d.codigoSku,
        producto: d.producto,
        recibido: String(d.porFacturar),
        facturado: String(d.facturado),
        diferencia: String(d.diferencia),
      });
    }
  }
  return filas;
}
