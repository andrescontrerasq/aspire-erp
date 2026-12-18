// Análisis → Personal (docs/modulos/trabajador.md, sección 8; entrega 10.2e): las consultas y el
// Excel. Lo ven `admin` y `gerente` (`personal.analisis`). Solo venta de la caja (canal tienda,
// completada): es la que atiende quien está en la tienda. Las devoluciones no se restan: miden lo
// que se atendió en esa franja.
import { obtenerDb } from "@aspire/db";
import { marcaAsistencia, trabajador, venta } from "@aspire/db/schema";
import { and, eq, gte, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../acceso/permisos";
import {
  alcanceDe,
  exigir,
  fecha,
  idOpcional,
  localesConsultados,
  periodos,
} from "../analisis/consultas-comunes";
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import { comparar, monto } from "../dinero";
import { codigosDeLocales } from "./consultas";
import { horasMinutos } from "./excel";
import { lecturaPersonal, type FranjaPersonal, type LecturaPersonal } from "./lectura";

/** Por defecto, las últimas 4 semanas: cada día de la semana aparece 4 veces. */
export const DIAS_LECTURA_PERSONAL = 28;
/** Una franja entra en «más» o «menos venta por persona» con al menos estas horas-persona. */
export const HORAS_MINIMAS_FRANJA = "2";

export const esquemaFiltrosLecturaPersonal = z.object({
  desde: fecha,
  hasta: fecha,
  localId: idOpcional,
});

export interface ReportePersonal extends LecturaPersonal {
  desde: string;
  hasta: string;
  locales: { id: string; codigo: string }[];
  codigos: Record<string, string>;
  /** Las 5 franjas con más venta por persona (falta gente) y las 5 con menos (sobra gente). */
  masVentaPorPersona: FranjaPersonal[];
  menosVentaPorPersona: FranjaPersonal[];
}

export async function reportePersonal(
  actor: Actor,
  entrada: z.input<typeof esquemaFiltrosLecturaPersonal>,
  ahora: Date = new Date(),
): Promise<ReportePersonal> {
  exigir(actor, ["personal.analisis"], ahora);
  const filtros = esquemaFiltrosLecturaPersonal.parse(entrada);
  const alcance = alcanceDe(actor, ["personal.analisis"], ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const { actual } = periodos(filtros.desde, filtros.hasta, ahora, DIAS_LECTURA_PERSONAL);
  const codigos = await codigosDeLocales();
  const db = obtenerDb();

  const porLocal = (columna: typeof venta.localId | typeof marcaAsistencia.localId): SQL[] =>
    consultados === "todos" ? [] : [inArray(columna, [...consultados])];
  const sinLocales = consultados !== "todos" && consultados.length === 0;

  const [ventas, marcas] = sinLocales
    ? [[], []]
    : await Promise.all([
        db
          .select({
            localId: venta.localId,
            fecha: venta.fecha,
            vendedoraId: venta.vendedoraId,
            base: venta.baseImponible,
          })
          .from(venta)
          .where(
            and(
              eq(venta.canal, "tienda"),
              eq(venta.estado, "completada"),
              gte(venta.fecha, actual.inicio),
              lt(venta.fecha, actual.fin),
              ...porLocal(venta.localId),
            ),
          ),
        db
          .select({
            trabajadorId: marcaAsistencia.trabajadorId,
            tipo: marcaAsistencia.tipo,
            hora: marcaAsistencia.hora,
            localId: marcaAsistencia.localId,
          })
          .from(marcaAsistencia)
          .where(
            and(
              isNull(marcaAsistencia.anuladaEn),
              gte(marcaAsistencia.hora, actual.inicio),
              lt(marcaAsistencia.hora, actual.fin),
              ...porLocal(marcaAsistencia.localId),
            ),
          ),
      ]);

  const idsMarcas = [...new Set(marcas.map((m) => m.trabajadorId))];
  const vendedoras = [...new Set(ventas.flatMap((v) => (v.vendedoraId ? [v.vendedoraId] : [])))];
  const trabajadores =
    idsMarcas.length === 0 && vendedoras.length === 0
      ? []
      : await db
          .select({
            id: trabajador.id,
            nombres: trabajador.nombres,
            usuarioId: trabajador.usuarioId,
          })
          .from(trabajador)
          .where(
            or(
              idsMarcas.length > 0 ? inArray(trabajador.id, idsMarcas) : undefined,
              vendedoras.length > 0 ? inArray(trabajador.usuarioId, vendedoras) : undefined,
            ),
          );

  const lectura = lecturaPersonal({ ventas, marcas, trabajadores });
  const conGente = lectura.franjas.filter(
    (f) =>
      f.ventaPorHoraPersona !== null &&
      comparar(monto(f.horasPersona), monto(HORAS_MINIMAS_FRANJA)) >= 0,
  );
  const orden = (a: FranjaPersonal, b: FranjaPersonal) =>
    comparar(monto(b.ventaPorHoraPersona ?? "0"), monto(a.ventaPorHoraPersona ?? "0"));
  const ordenadas = [...conGente].sort(orden);

  return {
    desde: actual.desde,
    hasta: actual.hasta,
    ...lectura,
    codigos,
    locales: Object.entries(codigos)
      .filter(([id]) => alcance === "todos" || alcance.includes(id))
      .map(([id, codigo]) => ({ id, codigo }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
    masVentaPorPersona: ordenadas.slice(0, 5),
    menosVentaPorPersona: ordenadas.slice(-5).reverse(),
  };
}

const DIAS = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** «Lunes 10:00–10:59». */
export function nombreFranja(f: Pick<FranjaPersonal, "diaSemana" | "hora">): string {
  const hh = String(f.hora).padStart(2, "0");
  return `${DIAS[f.diaSemana] ?? ""} ${hh}:00–${hh}:59`;
}

export function hojasPersonal(r: ReportePersonal): HojaReporte[] {
  const soles = (v: string | null): CeldaReporte => (v === null ? null : { soles: v });
  return [
    {
      nombre: "Franjas",
      filas: [
        ["Tienda", "Día", "Franja", "Venta sin IGV", "Horas-persona", "Venta por hora-persona"],
        ...r.franjas.map((f) => [
          r.codigos[f.localId] ?? "",
          DIAS[f.diaSemana] ?? "",
          `${String(f.hora).padStart(2, "0")}:00`,
          soles(f.venta),
          f.horasPersona,
          soles(f.ventaPorHoraPersona),
        ]),
      ],
    },
    {
      nombre: "Personas",
      filas: [
        ["Trabajador", "Horas presente", "Venta atendida sin IGV", "Venta por hora"],
        ...r.personas.map((p) => [
          p.nombres,
          horasMinutos(p.minutosPresente),
          soles(p.ventaAtendida),
          soles(p.ventaPorHora),
        ]),
      ],
    },
  ];
}
