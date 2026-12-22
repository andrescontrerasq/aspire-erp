// Análisis → Garantías (docs/modulos/garantias.md, sección 9). Una sola definición de cada
// indicador: tasa de fallas, procedente, madurez, tiempos, costo y «a revisar» salen de las reglas
// puras de `garantias/reglas.ts`; el costo de un caso, de `costoDeFila` (sección 7). Sin datos del
// cliente. Operaciones lo ve sin montos de venta (11.1).
import { obtenerDb } from "@aspire/db";
import { garantiaCaso, garantiaUnidad, ventaLinea } from "@aspire/db/schema";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { rangoLima } from "../auditoria/consulta";
import { aTexto, monto, sumar } from "../dinero";
import {
  costoSobreVenta,
  diasDeResolucion,
  marcasARevisar,
  pocaMadurez,
  tasaDeFallas,
  tiemposDeResolucion,
  type CasoParaTasa,
} from "../garantias/reglas";
import { costoDeFila, costoDeUnidadDevuelta } from "../garantias/servicio-lecturas";

export const esquemaPeriodoGarantias = z.object({
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export interface FilaTasa {
  clave: string;
  nombre: string;
  categoria: string | null;
  unidades: number;
  procedentes: number;
  tasa: string | null;
  pocosDatos: boolean;
  pocaMadurez: boolean;
}

export interface FilaCosto {
  clave: string;
  nombre: string;
  casos: number;
  costoUnidades: string;
  costoReparacion: string;
  costoTotal: string;
  enRiesgo: string;
  /** % de la venta sin IGV del período. Nulo para operaciones (sin montos de venta). */
  costoSobreVenta: string | null;
}

export interface FilaTiempo {
  clave: string;
  nombre: string;
  casos: number;
  mediana: string | null;
  p90: number | null;
}

export interface AnalisisGarantias {
  porMarca: FilaTasa[];
  porModelo: FilaTasa[];
  porProveedor: FilaTasa[];
  costoPorMarca: FilaCosto[];
  costoPorProveedor: FilaCosto[];
  tiempoPorProveedor: FilaTiempo[];
  tiempoPorTienda: FilaTiempo[];
  /** Días con el proveedor (de enviado a respondido), por proveedor. */
  diasConProveedor: FilaTiempo[];
  aRevisar: { clave: string; categoria: string; tasa: string; promedioCategoria: string }[];
}

interface LineaVendida {
  ventaLineaId: string;
  cantidad: number;
  devueltasSinFalla: number;
  /** GS-42: unidades de una devolución por falla que fueron al almacén de garantía sin caso. */
  fallasSinCaso: number;
  baseImponible: string;
  productoId: string;
  producto: string;
  marcaId: string | null;
  marca: string | null;
  categoriaId: string;
  categoria: string;
  meses: number | null;
  proveedorId: string | null;
  proveedor: string | null;
}

/**
 * Las líneas vendidas en el período (Lima), con lo devuelto sin falla y el proveedor de la unidad:
 * el de la recepción de su serie; sin serie, el de la última recepción del SKU antes de la venta.
 */
async function lineasDelPeriodo(desde: Date, hasta: Date): Promise<LineaVendida[]> {
  const filas = await obtenerDb().execute<{
    venta_linea_id: string;
    cantidad: number;
    devueltas_sin_falla: number;
    fallas_sin_caso: number;
    base_imponible: string;
    producto_id: string;
    producto: string;
    marca_id: string | null;
    marca: string | null;
    categoria_id: string;
    categoria: string;
    meses: number | null;
    proveedor_id: string | null;
    proveedor: string | null;
  }>(sql`
    SELECT vl.id AS venta_linea_id, vl.cantidad, vl.base_imponible::text AS base_imponible,
      coalesce((
        SELECT sum(dl.cantidad) FROM erp.devolucion_linea dl
        JOIN erp.devolucion d ON d.id = dl.devolucion_id
        WHERE dl.venta_linea_id = vl.id AND d.motivo <> 'falla'
      ), 0)::int AS devueltas_sin_falla,
      coalesce((
        SELECT sum(gu.cantidad) FROM erp.garantia_unidad gu WHERE gu.venta_linea_id = vl.id
      ), 0)::int AS fallas_sin_caso,
      p.id AS producto_id, p.nombre AS producto, m.id AS marca_id, m.nombre AS marca,
      c.id AS categoria_id, c.nombre AS categoria,
      coalesce(p.garantia_meses, m.garantia_meses)::int AS meses,
      pr.id AS proveedor_id, pr.razon_social AS proveedor
    FROM erp.venta_linea vl
    JOIN erp.venta v ON v.id = vl.venta_id
    JOIN erp.sku s ON s.id = vl.sku_id
    JOIN erp.producto p ON p.id = s.producto_id
    JOIN erp.categoria c ON c.id = p.categoria_id
    LEFT JOIN erp.marca m ON m.id = p.marca_id
    LEFT JOIN LATERAL (
      SELECT r.proveedor_id FROM erp.numero_serie ns
      JOIN erp.recepcion_linea rl ON rl.sku_id = ns.sku_id
      JOIN erp.recepcion_linea_serie rls ON rls.recepcion_linea_id = rl.id AND rls.serie = ns.serie
      JOIN erp.recepcion r ON r.id = rl.recepcion_id
      WHERE ns.venta_linea_id = vl.id
      LIMIT 1
    ) por_serie ON true
    LEFT JOIN LATERAL (
      SELECT r.proveedor_id FROM erp.recepcion_linea rl
      JOIN erp.recepcion r ON r.id = rl.recepcion_id
      WHERE rl.sku_id = vl.sku_id AND r.estado = 'liberada' AND r.ingresada_en <= v.fecha
      ORDER BY r.ingresada_en DESC
      LIMIT 1
    ) ultima ON true
    LEFT JOIN erp.proveedor pr ON pr.id = coalesce(por_serie.proveedor_id, ultima.proveedor_id)
    WHERE v.estado <> 'anulada' AND vl.tipo = 'producto'
      AND v.fecha >= ${desde.toISOString()}::timestamptz
      AND v.fecha < ${hasta.toISOString()}::timestamptz
  `);
  return filas.map((f) => ({
    ventaLineaId: f.venta_linea_id,
    cantidad: Number(f.cantidad),
    devueltasSinFalla: Number(f.devueltas_sin_falla),
    fallasSinCaso: Number(f.fallas_sin_caso),
    baseImponible: f.base_imponible,
    productoId: f.producto_id,
    producto: f.producto,
    marcaId: f.marca_id,
    marca: f.marca,
    categoriaId: f.categoria_id,
    categoria: f.categoria,
    meses: f.meses === null ? null : Number(f.meses),
    proveedorId: f.proveedor_id,
    proveedor: f.proveedor,
  }));
}

/** Lo que cuesta un caso cerrado o una unidad devuelta por falla (sección 7 y GS-42). */
interface ConCosto {
  ventaLineaId: string;
  proveedorId: string | null;
  costo: ReturnType<typeof costoDeFila>;
}

function agrupar<T>(items: readonly T[], clave: (t: T) => string | null): Map<string, T[]> {
  const r = new Map<string, T[]>();
  for (const i of items) {
    const k = clave(i);
    if (k === null) continue;
    r.set(k, [...(r.get(k) ?? []), i]);
  }
  return r;
}

/** Análisis → Garantías del período `desde`–`hasta` (días de Lima, inclusive). */
export async function analisisGarantias(
  actor: Actor,
  periodo: z.input<typeof esquemaPeriodoGarantias>,
  ahora: Date = new Date(),
): Promise<AnalisisGarantias> {
  autorizar(actor, "garantias.analisis", { ahora });
  const p = esquemaPeriodoGarantias.parse(periodo);
  const rango = rangoLima(p.desde, p.hasta);
  const desde = rango.desde ?? new Date(0);
  const hasta = rango.hasta ?? ahora;
  const conMontosDeVenta = actor.rol !== "operaciones";

  const lineas = await lineasDelPeriodo(desde, hasta);
  const ids = lineas.map((l) => l.ventaLineaId);
  const casos =
    ids.length === 0
      ? []
      : await obtenerDb()
          .select({ caso: garantiaCaso })
          .from(garantiaCaso)
          .where(inArray(garantiaCaso.ventaLineaId, ids));
  const casosDe = agrupar(casos, (c) => c.caso.ventaLineaId);

  const tasaDe = (grupo: readonly LineaVendida[], meses: number | null) => {
    const r = tasaDeFallas({
      vendidas: grupo.reduce((s, l) => s + l.cantidad, 0),
      devueltasSinFalla: grupo.reduce((s, l) => s + l.devueltasSinFalla, 0),
      fallasSinCaso: grupo.reduce((s, l) => s + l.fallasSinCaso, 0),
      casos: grupo.flatMap((l) =>
        (casosDe.get(l.ventaLineaId) ?? []).map((c): CasoParaTasa => ({
          estado: c.caso.estado,
          resolucion: c.caso.resolucion,
          respuesta: c.caso.respuesta,
        })),
      ),
    });
    return {
      unidades: r.unidades,
      procedentes: r.procedentes,
      tasa: r.tasa,
      pocosDatos: r.pocosDatos,
      pocaMadurez: pocaMadurez({ finPeriodo: p.hasta, hoy: ahora, mesesGarantia: meses }),
    };
  };
  const filasTasa = (
    clave: (l: LineaVendida) => string | null,
    nombre: (l: LineaVendida) => string,
  ): FilaTasa[] =>
    [...agrupar(lineas, clave)].map(([k, grupo]) => {
      const primera = grupo[0] as LineaVendida;
      const meses = grupo.every((l) => l.meses === primera.meses) ? primera.meses : null;
      return {
        clave: k,
        nombre: nombre(primera),
        categoria: grupo.every((l) => l.categoriaId === primera.categoriaId)
          ? primera.categoria
          : null,
        ...tasaDe(grupo, meses),
      };
    });
  const porMarca = filasTasa(
    (l) => l.marcaId,
    (l) => l.marca ?? "",
  );
  const porModelo = filasTasa(
    (l) => l.productoId,
    (l) => l.producto,
  );
  const porProveedor = filasTasa(
    (l) => l.proveedorId,
    (l) => l.proveedor ?? "",
  );

  // Costo: casos cerrados en el período, con el costo de su línea (sección 7).
  const cerrados = await obtenerDb()
    .select({ caso: garantiaCaso, costoUnitario: ventaLinea.costoUnitario })
    .from(garantiaCaso)
    .innerJoin(ventaLinea, eq(ventaLinea.id, garantiaCaso.ventaLineaId))
    .where(
      and(
        eq(garantiaCaso.estado, "cerrado"),
        gte(garantiaCaso.cerradoEn, desde),
        lt(garantiaCaso.cerradoEn, hasta),
      ),
    );
  // GS-42: las unidades de una devolución por falla que entraron a garantía en el período.
  const devueltas = await obtenerDb()
    .select()
    .from(garantiaUnidad)
    .where(
      and(
        gte(garantiaUnidad.unidadEnGarantiaDesde, desde),
        lt(garantiaUnidad.unidadEnGarantiaDesde, hasta),
      ),
    );
  const conCosto: ConCosto[] = [
    ...cerrados.map((c) => ({
      ventaLineaId: c.caso.ventaLineaId,
      proveedorId: c.caso.proveedorId,
      costo: costoDeFila(c.caso, c.costoUnitario),
    })),
    ...devueltas.map((u) => ({
      ventaLineaId: u.ventaLineaId,
      proveedorId: u.proveedorId,
      costo: costoDeUnidadDevuelta(u),
    })),
  ];
  const datosDe = new Map<string, { marcaId: string | null; marca: string | null }>();
  if (conCosto.length > 0) {
    const marcas = await obtenerDb().execute<{
      venta_linea_id: string;
      marca_id: string | null;
      marca: string | null;
    }>(sql`
      SELECT vl.id AS venta_linea_id, m.id AS marca_id, m.nombre AS marca
      FROM erp.venta_linea vl JOIN erp.sku s ON s.id = vl.sku_id
      JOIN erp.producto p ON p.id = s.producto_id LEFT JOIN erp.marca m ON m.id = p.marca_id
      WHERE vl.id IN (${sql.join(
        conCosto.map((c) => sql`${c.ventaLineaId}`),
        sql`, `,
      )})
    `);
    for (const m of marcas) datosDe.set(m.venta_linea_id, { marcaId: m.marca_id, marca: m.marca });
  }
  const ventaDeMarca = new Map<string, string>();
  for (const [k, grupo] of agrupar(lineas, (l) => l.marcaId)) {
    ventaDeMarca.set(
      k,
      aTexto(grupo.reduce((s, l) => sumar(s, monto(l.baseImponible)), monto("0"))),
    );
  }
  const ventaDeProveedor = new Map<string, string>();
  for (const [k, grupo] of agrupar(lineas, (l) => l.proveedorId)) {
    ventaDeProveedor.set(
      k,
      aTexto(grupo.reduce((s, l) => sumar(s, monto(l.baseImponible)), monto("0"))),
    );
  }
  const filasCosto = (
    clave: (c: ConCosto) => string | null,
    nombre: (k: string) => string,
    venta: Map<string, string>,
  ): FilaCosto[] =>
    [...agrupar(conCosto, clave)].map(([k, grupo]) => {
      let unidades = monto("0");
      let reparacion = monto("0");
      let riesgo = monto("0");
      for (const c of grupo) {
        const costo = c.costo;
        unidades = sumar(unidades, monto(costo.costoUnidades));
        reparacion = sumar(reparacion, monto(costo.costoReparacion));
        riesgo = sumar(riesgo, monto(costo.enRiesgo));
      }
      const total = aTexto(sumar(unidades, reparacion));
      const ventaK = venta.get(k);
      return {
        clave: k,
        nombre: nombre(k),
        casos: grupo.length,
        costoUnidades: aTexto(unidades),
        costoReparacion: aTexto(reparacion),
        costoTotal: total,
        enRiesgo: aTexto(riesgo),
        costoSobreVenta:
          conMontosDeVenta && ventaK !== undefined ? costoSobreVenta(total, ventaK) : null,
      };
    });
  const nombreMarca = new Map(
    [...datosDe.values()].flatMap((d) => (d.marcaId ? [[d.marcaId, d.marca ?? ""] as const] : [])),
  );
  const costoPorMarca = filasCosto(
    (c) => datosDe.get(c.ventaLineaId)?.marcaId ?? null,
    (k) => nombreMarca.get(k) ?? "",
    ventaDeMarca,
  );
  const nombreProveedor = new Map(
    lineas.flatMap((l) => (l.proveedorId ? [[l.proveedorId, l.proveedor ?? ""] as const] : [])),
  );
  const costoPorProveedor = filasCosto(
    (c) => c.proveedorId,
    (k) => nombreProveedor.get(k) ?? "",
    ventaDeProveedor,
  );

  const tiempos = (
    clave: (c: (typeof cerrados)[number]) => string | null,
    dias: (c: (typeof cerrados)[number]) => number | null,
  ): FilaTiempo[] =>
    [...agrupar(cerrados, clave)].map(([k, grupo]) => ({
      clave: k,
      nombre: nombreProveedor.get(k) ?? "",
      ...tiemposDeResolucion(grupo.flatMap((c) => (dias(c) === null ? [] : [dias(c) as number]))),
    }));
  const resolucion = (c: (typeof cerrados)[number]) =>
    c.caso.cerradoEn ? diasDeResolucion(c.caso.createdAt, c.caso.cerradoEn) : null;

  return {
    porMarca,
    porModelo,
    porProveedor,
    costoPorMarca,
    costoPorProveedor,
    tiempoPorProveedor: tiempos((c) => c.caso.proveedorId, resolucion),
    tiempoPorTienda: tiempos((c) => c.caso.localId, resolucion),
    diasConProveedor: tiempos(
      (c) => c.caso.proveedorId,
      (c) =>
        c.caso.enviadoEn && c.caso.respondidoEn
          ? diasDeResolucion(c.caso.enviadoEn, c.caso.respondidoEn)
          : null,
    ),
    aRevisar: marcasARevisar(
      porModelo.flatMap((f) =>
        f.categoria === null
          ? []
          : [
              {
                clave: f.nombre,
                categoria: f.categoria,
                unidades: f.unidades,
                procedentes: f.procedentes,
              },
            ],
      ),
    ),
  };
}
