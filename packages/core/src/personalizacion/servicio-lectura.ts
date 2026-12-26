// Consultas de Análisis → Personalización (docs/modulos/personalizacion.md, sección 10h). Pide
// `reportes.margen` (como el margen real): muestra venta, costos y margen. No muestra datos de
// la clienta: el número del pedido basta para buscarlo en la bandeja.
import { obtenerDb } from "@aspire/db";
import {
  local,
  movimientoKardex,
  pedidoPersonalizacion,
  pedidoPersonalizacionEvento,
  pedidoPersonalizacionLinea,
  proveedor,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import {
  alcanceDe,
  codigosDeLocales,
  exigir,
  fecha,
  idOpcional,
  localesConsultados,
  periodos,
} from "../analisis/consultas-comunes";
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import {
  lecturaPersonalizacion,
  type EventoParaLectura,
  type LecturaPersonalizacion,
  type PedidoParaLectura,
} from "./lectura";

/** Por defecto, los últimos 6 meses (el actual y los 5 anteriores). */
export const MESES_LECTURA_PERSONALIZACION = 6;

export const esquemaFiltrosLecturaPersonalizacion = z.object({
  desde: fecha,
  hasta: fecha,
  localId: idOpcional,
});
export type FiltrosLecturaPersonalizacion = Partial<
  z.input<typeof esquemaFiltrosLecturaPersonalizacion>
>;

export interface ReportePersonalizacion extends LecturaPersonalizacion {
  desde: string;
  hasta: string;
  locales: { id: string; codigo: string }[];
}

function desdePorDefecto(ahora: Date): string {
  const [anio, mes] = diaEnLima(ahora).split("-").map(Number) as [number, number];
  const total = anio * 12 + (mes - 1) - (MESES_LECTURA_PERSONALIZACION - 1);
  return `${String(Math.floor(total / 12))}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

export async function reportePersonalizacion(
  actor: Actor,
  entrada: FiltrosLecturaPersonalizacion,
  ahora: Date = new Date(),
): Promise<ReportePersonalizacion> {
  exigir(actor, ["reportes.margen"], ahora);
  const filtros = esquemaFiltrosLecturaPersonalizacion.parse(entrada);
  const alcance = alcanceDe(actor, ["reportes.margen"], ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const { actual } = periodos(filtros.desde ?? desdePorDefecto(ahora), filtros.hasta, ahora, "mes");
  const codigos = await codigosDeLocales();

  const { pedidos, eventos } = await leer(actual.inicio, consultados);
  return {
    desde: actual.desde,
    hasta: actual.hasta,
    ...lecturaPersonalizacion(pedidos, eventos, actual, ahora),
    locales: [...codigos]
      .filter(([id]) => alcance === "todos" || alcance.includes(id))
      .map(([id, codigo]) => ({ id, codigo }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  };
}

/** Los pedidos abiertos y los que tuvieron algún hecho desde `inicio`, con su dinero. */
async function leer(
  inicio: Date,
  locales: "todos" | readonly string[],
): Promise<{ pedidos: PedidoParaLectura[]; eventos: EventoParaLectura[] }> {
  if (locales !== "todos" && locales.length === 0) return { pedidos: [], eventos: [] };
  const db = obtenerDb();
  const p = pedidoPersonalizacion;
  const filtro: SQL[] = [
    or(
      inArray(p.estado, ["registrado", "en_taller", "listo"]),
      gte(p.createdAt, inicio),
      gte(p.entregadoEn, inicio),
      gte(p.cerradoEn, inicio),
      gte(p.listoEn, inicio),
    ) as SQL,
  ];
  if (locales !== "todos") filtro.push(inArray(p.localId, [...locales]));
  const filas = await db
    .select({
      id: p.id,
      numero: p.numero,
      local: local.codigo,
      estado: p.estado,
      creadoEn: p.createdAt,
      fechaPrometida: p.fechaPrometida,
      total: p.total,
      adelanto: p.adelanto,
      taller: proveedor.razonSocial,
      listoEn: p.listoEn,
      entregadoEn: p.entregadoEn,
      cerradoEn: p.cerradoEn,
      costoSublimado: p.costoSublimado,
      ventaAnticipoId: p.ventaAnticipoId,
      ventaFinalId: p.ventaFinalId,
    })
    .from(p)
    .innerJoin(local, eq(local.id, p.localId))
    .leftJoin(proveedor, eq(proveedor.id, p.tallerId))
    .where(and(...filtro));
  if (filas.length === 0) return { pedidos: [], eventos: [] };

  const ids = filas.map((f) => f.id);
  const ventasFinales = filas.flatMap((f) => (f.ventaFinalId ? [f.ventaFinalId] : []));
  const abandonados = filas.filter((f) => f.estado === "abandonado").map((f) => f.id);

  const [finales, anticipos, perdidas, eventos] = await Promise.all([
    ventasFinales.length === 0
      ? []
      : db
          .select({
            ventaId: ventaLinea.ventaId,
            base: sql<string>`coalesce(sum(${ventaLinea.baseImponible}), 0)::text`,
            prendas: sql<string>`coalesce(sum(${ventaLinea.costoTotal}) filter (where ${ventaLinea.tipo} = 'producto'), 0)::text`,
            servicios: sql<string>`coalesce(sum(${ventaLinea.costoTotal}) filter (where ${ventaLinea.tipo} = 'servicio'), 0)::text`,
          })
          .from(ventaLinea)
          .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
          .where(and(inArray(ventaLinea.ventaId, ventasFinales), eq(venta.estado, "completada")))
          .groupBy(ventaLinea.ventaId),
    abandonados.length === 0
      ? []
      : db
          .select({
            ventaId: ventaLinea.ventaId,
            base: sql<string>`coalesce(sum(${ventaLinea.baseImponible}), 0)::text`,
          })
          .from(ventaLinea)
          .where(
            inArray(
              ventaLinea.ventaId,
              filas.filter((f) => f.estado === "abandonado").map((f) => f.ventaAnticipoId),
            ),
          )
          .groupBy(ventaLinea.ventaId),
    abandonados.length === 0
      ? []
      : db
          .select({
            pedidoId: pedidoPersonalizacionLinea.pedidoId,
            // La salida guarda su costo en negativo.
            costo: sql<string>`coalesce(sum(abs(${movimientoKardex.costoTotal})), 0)::text`,
          })
          .from(movimientoKardex)
          .innerJoin(
            pedidoPersonalizacionLinea,
            eq(pedidoPersonalizacionLinea.id, movimientoKardex.personalizacionLineaId),
          )
          .where(
            and(
              inArray(pedidoPersonalizacionLinea.pedidoId, abandonados),
              eq(movimientoKardex.tipo, "ajuste_salida"),
            ),
          )
          .groupBy(pedidoPersonalizacionLinea.pedidoId),
    db
      .select({
        pedidoId: pedidoPersonalizacionEvento.pedidoId,
        accion: pedidoPersonalizacionEvento.accion,
        fecha: pedidoPersonalizacionEvento.fecha,
        motivo: pedidoPersonalizacionEvento.motivo,
      })
      .from(pedidoPersonalizacionEvento)
      .where(
        and(
          inArray(pedidoPersonalizacionEvento.pedidoId, ids),
          inArray(pedidoPersonalizacionEvento.accion, ["enviar", "recibir", "rehacer"]),
        ),
      ),
  ]);

  const finalPorVenta = new Map(finales.map((f) => [f.ventaId, f]));
  const anticipoPorVenta = new Map(anticipos.map((a) => [a.ventaId, a.base]));
  const perdidaPorPedido = new Map(perdidas.map((x) => [x.pedidoId, x.costo]));
  return {
    pedidos: filas.map((f) => {
      const final = f.ventaFinalId ? finalPorVenta.get(f.ventaFinalId) : undefined;
      return {
        id: f.id,
        numero: f.numero,
        local: f.local,
        estado: f.estado,
        creadoEn: f.creadoEn,
        fechaPrometida: f.fechaPrometida,
        total: f.total,
        adelanto: f.adelanto,
        taller: f.taller,
        listoEn: f.listoEn,
        entregadoEn: f.entregadoEn,
        cerradoEn: f.cerradoEn,
        costoSublimado: f.costoSublimado,
        ventaFinal: final
          ? { base: final.base, costoPrendas: final.prendas, costoSublimado: final.servicios }
          : null,
        adelantoSinIgv: anticipoPorVenta.get(f.ventaAnticipoId) ?? "0.00",
        costoPrendasAbandonadas: perdidaPorPedido.get(f.id) ?? "0.00",
      };
    }),
    eventos,
  };
}

// ---------------------------------------------------------------- Excel

const soles = (v: string | null): CeldaReporte => (v === null ? null : { soles: v });

const NOMBRE_ESTADO: Record<string, string> = {
  registrado: "Registrado",
  en_taller: "En el taller",
  listo: "Listo",
};

/** El Excel de la lectura: los mismos números que la pantalla. */
export function hojasPersonalizacion(r: ReportePersonalizacion): HojaReporte[] {
  const meses: CeldaReporte[][] = [
    [
      "Mes",
      "Registrados",
      "Entregados",
      "Cancelados",
      "No recogidos",
      "Venta sin IGV",
      "Costo prendas",
      "Costo sublimado",
      "Margen",
      "Margen %",
      "Adelanto retenido sin IGV",
      "Prendas perdidas al costo",
    ],
    ...[...r.meses.map((m) => ({ nombre: m.mes, ...m })), { nombre: "Total", ...r.total }].map(
      (m) => [
        m.nombre,
        m.registrados,
        m.entregados,
        m.cancelados,
        m.abandonados,
        soles(m.ventaNeta),
        soles(m.costoPrendas),
        soles(m.costoSublimado),
        soles(m.margen),
        { pct: m.margenPct },
        soles(m.adelantoRetenido),
        soles(m.prendasPerdidas),
      ],
    ),
  ];
  const talleres: CeldaReporte[][] = [
    [
      "Taller",
      "Vueltas",
      "Días promedio",
      "Días máximo",
      "Rehechos",
      "En el taller ahora",
      "Días del más largo",
      "Costo sublimado",
    ],
    ...r.talleres.map((t) => [
      t.taller,
      t.vueltas,
      t.diasPromedio,
      t.diasMaximo,
      t.rehechos,
      t.enTallerAhora,
      t.diasMasLargoAhora,
      soles(t.costoSublimado),
    ]),
  ];
  const pendientes: CeldaReporte[][] = [
    ["Tipo", "Pedido", "Tienda", "Estado", "Días", "Fecha prometida", "Adelanto", "Saldo"],
    ...[
      ...r.atrasados.map((a) => ({ tipo: "Atrasado", ...a })),
      ...r.porRecoger.map((a) => ({ tipo: "Por recoger", ...a })),
    ].map((a) => [
      a.tipo,
      a.numero,
      a.local,
      NOMBRE_ESTADO[a.estado] ?? a.estado,
      a.dias,
      a.fechaPrometida,
      soles(a.adelanto),
      soles(a.saldo),
    ]),
  ];
  const rehechos: CeldaReporte[][] = [
    ["Fecha", "Pedido", "Tienda", "Taller", "Motivo"],
    ...r.rehechos.map((x) => [{ fecha: x.fecha }, x.numero, x.local, x.taller, x.motivo]),
  ];
  return [
    { nombre: "Por mes", filas: meses },
    { nombre: "Talleres", filas: talleres },
    { nombre: "Atrasados y por recoger", filas: pendientes },
    { nombre: "Rehechos", filas: rehechos },
  ];
}
