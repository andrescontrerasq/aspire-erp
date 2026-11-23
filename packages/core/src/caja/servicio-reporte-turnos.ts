// «Turnos» en el ERP (docs/modulos/pos.md, pantalla 9 y punto 49; entrega C4b): los turnos de
// caja por tienda y fecha con sus arqueos y diferencias. Con `reportes.ventas` (la encargada,
// solo su tienda). Sin costos. Un turno abierto sale sin ventas ni arqueo: lo esperado no se
// muestra antes de cerrar (sección 10).
import { obtenerDb } from "@aspire/db";
import { arqueo, caja, local, turnoCaja, usuario, venta } from "@aspire/db/schema";
import { and, desc, eq, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { rangoLima } from "../auditoria/consulta";
import { aTexto, comparar, monto, restar } from "../dinero";
import { MEDIOS_ARQUEO, type MedioArqueo } from "./arqueo";

/** Tope de filas: con dos tiendas y un turno por caja al día, alcanza para varios meses. */
export const LIMITE_TURNOS = 300;

const fechaLima = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);

export const esquemaFiltrosTurnos = z.object({
  /** `null` = todas las tiendas que el actor puede ver. */
  localId: z.uuid().nullable().catch(null),
  /** Fechas de calendario de Lima (AAAA-MM-DD), incluidas, sobre la apertura del turno. */
  desde: fechaLima,
  hasta: fechaLima,
});
export type FiltrosTurnos = Partial<z.infer<typeof esquemaFiltrosTurnos>>;

export interface DiferenciaArqueo {
  medio: MedioArqueo;
  /** Contado − esperado: negativo si faltó, positivo si sobró. */
  diferencia: string;
}

export interface TurnoResumen {
  id: string;
  localNombre: string;
  cajaNombre: string;
  estado: "abierto" | "cerrado";
  abiertoPor: string;
  abiertoEn: Date;
  fondoInicial: string;
  /** Fondo inicial − fondo fijo de la caja (sección 4); cero si se abrió con el fondo fijo. */
  diferenciaFondo: string;
  observacionApertura: string | null;
  cerradoPor: string | null;
  cerradoEn: Date | null;
  /** Ventas no anuladas. `null` con el turno abierto. */
  ventas: { cantidad: number; total: string } | null;
  /** Solo los medios con diferencia distinta de cero. `null` con el turno abierto. */
  diferencias: DiferenciaArqueo[] | null;
  observacion: string | null;
}

/**
 * Turnos de caja, del más reciente al más antiguo, con `reportes.ventas`. Sin tienda en el
 * filtro, los de todas las tiendas que el actor puede ver; con una tienda ajena, `NO_AUTORIZADO`.
 */
export async function listarTurnos(
  actor: Actor,
  filtros: FiltrosTurnos = {},
  ahora = new Date(),
): Promise<TurnoResumen[]> {
  const {
    localId,
    desde: fechaDesde,
    hasta: fechaHasta,
  } = esquemaFiltrosTurnos.parse({
    localId: filtros.localId ?? null,
    desde: filtros.desde ?? null,
    hasta: filtros.hasta ?? null,
  });
  const permitidos = localesPermitidos(actor, "reportes.ventas", ahora);
  if (localId) {
    autorizar(actor, "reportes.ventas", { localId, ahora });
  } else if (permitidos !== "todos" && permitidos.length === 0) {
    // Lanza el motivo exacto (rol, inactivo o vencido).
    autorizar(actor, "reportes.ventas", { ahora });
  }

  const { desde, hasta } = rangoLima(fechaDesde, fechaHasta);
  const condiciones: SQL[] = [];
  if (localId) condiciones.push(eq(caja.localId, localId));
  else if (permitidos !== "todos") condiciones.push(inArray(caja.localId, [...permitidos]));
  if (desde) condiciones.push(gte(turnoCaja.abiertoEn, desde));
  if (hasta) condiciones.push(lt(turnoCaja.abiertoEn, hasta));

  const db = obtenerDb();
  const abre = alias(usuario, "abre");
  const cierra = alias(usuario, "cierra");
  const turnos = await db
    .select({
      id: turnoCaja.id,
      localNombre: local.nombre,
      cajaNombre: caja.nombre,
      estado: turnoCaja.estado,
      abiertoPor: abre.name,
      abiertoEn: turnoCaja.abiertoEn,
      fondoInicial: turnoCaja.fondoInicial,
      fondoFijo: caja.fondoFijo,
      observacionApertura: turnoCaja.observacionApertura,
      cerradoPor: cierra.name,
      cerradoEn: turnoCaja.cerradoEn,
    })
    .from(turnoCaja)
    .innerJoin(caja, eq(caja.id, turnoCaja.cajaId))
    .innerJoin(local, eq(local.id, caja.localId))
    .innerJoin(abre, eq(abre.id, turnoCaja.abiertoPor))
    .leftJoin(cierra, eq(cierra.id, turnoCaja.cerradoPor))
    .where(and(...condiciones))
    .orderBy(desc(turnoCaja.abiertoEn), desc(turnoCaja.id))
    .limit(LIMITE_TURNOS);

  // Ventas y arqueo, solo de los cerrados: un número fijo de consultas, no una por turno.
  const cerrados = turnos.filter((t) => t.estado === "cerrado").map((t) => t.id);
  const ventas =
    cerrados.length === 0
      ? []
      : await db
          .select({
            turnoId: venta.turnoCajaId,
            cantidad: sql<number>`count(*)::int`,
            total: sql<string>`coalesce(sum(${venta.total}), 0)::numeric(14,2)::text`,
          })
          .from(venta)
          .where(and(inArray(venta.turnoCajaId, cerrados), ne(venta.estado, "anulada")))
          .groupBy(venta.turnoCajaId);
  const arqueos =
    cerrados.length === 0
      ? []
      : await db
          .select({
            turnoId: arqueo.turnoCajaId,
            medio: arqueo.medioPago,
            diferencia: arqueo.diferencia,
            observacion: arqueo.observacion,
          })
          .from(arqueo)
          .where(inArray(arqueo.turnoCajaId, cerrados));

  const cero = monto("0");
  return turnos.map((t) => {
    const abierto = t.estado !== "cerrado";
    const delTurno = arqueos.filter((a) => a.turnoId === t.id);
    const deVentas = ventas.find((v) => v.turnoId === t.id);
    return {
      id: t.id,
      localNombre: t.localNombre,
      cajaNombre: t.cajaNombre,
      estado: abierto ? "abierto" : "cerrado",
      abiertoPor: t.abiertoPor,
      abiertoEn: t.abiertoEn,
      fondoInicial: t.fondoInicial,
      diferenciaFondo: aTexto(restar(monto(t.fondoInicial), monto(t.fondoFijo))),
      observacionApertura: t.observacionApertura,
      cerradoPor: t.cerradoPor,
      cerradoEn: t.cerradoEn,
      ventas: abierto
        ? null
        : { cantidad: deVentas?.cantidad ?? 0, total: deVentas?.total ?? "0.00" },
      diferencias: abierto
        ? null
        : MEDIOS_ARQUEO.flatMap((medio) => {
            const fila = delTurno.find((a) => a.medio === medio);
            return fila && comparar(monto(fila.diferencia), cero) !== 0
              ? [{ medio, diferencia: fila.diferencia }]
              : [];
          }),
      observacion: delTurno.find((a) => a.observacion)?.observacion ?? null,
    };
  });
}
