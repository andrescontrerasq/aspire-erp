// El Excel de asistencia para el contador (docs/modulos/trabajador.md, sección 8): una fila por
// trabajador con el resumen del mes y una hoja con el detalle diario. Solo arma filas; el archivo
// lo escribe la app. Las horas van como «h:mm» para que no se lean como decimales.
import type { CeldaReporte, HojaReporte } from "../analisis/excel-reportes";
import type { EstadoDia } from "./reglas";
import type { AsistenciaDeTrabajador } from "./servicio";

export const NOMBRE_ESTADO_DIA: Record<EstadoDia, string> = {
  trabajado: "Trabajó",
  falta: "Falta",
  pendiente: "Pendiente",
  sin_salida: "Sin salida",
  descanso: "Descanso",
  vacaciones: "Vacaciones",
  licencia: "Licencia",
  feriado_no_laborable: "Feriado no laborable",
};

/** Minutos → «h:mm» (0 → «0:00»). */
export function horasMinutos(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

const horaLima = new Intl.DateTimeFormat("es-PE", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "America/Lima",
});

/** Una hora del día en Lima, «08:57». */
export function horaEnLima(instante: Date): string {
  return horaLima.format(instante);
}

export function hojasAsistencia(
  filas: readonly AsistenciaDeTrabajador[],
  codigos: Readonly<Record<string, string>>,
): HojaReporte[] {
  const resumen: CeldaReporte[][] = [
    [
      "Trabajador",
      "Días programados",
      "Días trabajados",
      "Faltas",
      "Tardanzas",
      "Minutos de tardanza",
      "Minutos de salida anticipada",
      "Horas trabajadas",
      "Horas extra autorizadas",
      "Horas extra por autorizar",
      "Horas en feriado",
      "Días de vacaciones",
      "Días de licencia",
      "Días sin salida",
      "Días extra",
    ],
    ...filas.map((f) => {
      const r = f.resumen;
      return [
        f.nombres,
        r.diasProgramados,
        r.diasTrabajados,
        r.faltas,
        r.tardanzas,
        r.tardanzaMinutos,
        r.salidaAnticipadaMinutos,
        horasMinutos(r.minutosTrabajados),
        horasMinutos(r.extraAutorizadaMinutos),
        horasMinutos(r.extraPorAutorizarMinutos),
        horasMinutos(r.feriadoMinutos),
        r.vacaciones,
        r.licencias,
        r.sinSalida,
        r.diasExtra,
      ];
    }),
  ];
  const detalle: CeldaReporte[][] = [
    [
      "Trabajador",
      "Día",
      "Estado",
      "Marcas",
      "Horas programadas",
      "Horas trabajadas",
      "Minutos de tardanza",
      "Minutos de salida anticipada",
      "Horas extra",
      "Extra autorizada",
      "Horas en feriado",
      "Otra tienda",
    ],
    ...filas.flatMap((f) =>
      f.dias.map((d) => [
        f.nombres,
        d.dia,
        NOMBRE_ESTADO_DIA[d.estado],
        d.marcas
          .map((m) =>
            `${m.tipo === "entrada" ? "E" : "S"} ${horaEnLima(m.hora)} ${codigos[m.localId] ?? ""}`.trim(),
          )
          .join(", "),
        horasMinutos(d.minutosProgramados),
        horasMinutos(d.minutosTrabajados),
        d.tardanzaMinutos,
        d.salidaAnticipadaMinutos,
        horasMinutos(d.extraMinutos),
        d.extraMinutos === 0
          ? ""
          : d.extraAutorizada === null
            ? "Sin decidir"
            : d.extraAutorizada
              ? "Sí"
              : "No",
        horasMinutos(d.feriadoMinutos),
        d.otraTienda ? "Sí" : "",
      ]),
    ),
  ];
  return [
    { nombre: "Resumen", filas: resumen },
    { nombre: "Detalle diario", filas: detalle },
  ];
}
