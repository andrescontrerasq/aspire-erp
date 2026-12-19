import { hoyLima } from "@/componentes/nombres";

// Meses y días para las pantallas de asistencia (calendario de Lima).

/** `YYYY-MM` válido o el mes de hoy. */
export function mesDe(valor: string | string[] | undefined): string {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : hoyLima().slice(0, 7);
}

/** `YYYY-MM-DD` válido o hoy. */
export function diaDe(valor: string | string[] | undefined): string {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : hoyLima();
}

export function rangoDelMes(mes: string): { desde: string; hasta: string } {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

export function mesVecino(mes: string, delta: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const nombreMes = new Intl.DateTimeFormat("es-PE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function formatoMes(mes: string): string {
  const t = nombreMes.format(new Date(`${mes}-01T00:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const diaCorto = new Intl.DateTimeFormat("es-PE", {
  weekday: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** «lun 1». */
export function formatoDiaCorto(dia: string): string {
  return diaCorto.format(new Date(`${dia}T00:00:00Z`));
}

export const NOMBRE_DIA_SEMANA = [
  "",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
];

export const NOMBRE_VINCULO: Record<string, string> = {
  planilla: "Planilla",
  temporal: "Temporal",
  practicas: "Prácticas",
  honorarios: "Honorarios",
};

export const NOMBRE_CAMBIO_DE_DIA: Record<string, string> = {
  descanso: "Descanso",
  turno: "Otro turno",
  vacaciones: "Vacaciones",
  licencia_con_goce: "Licencia con goce",
  licencia_sin_goce: "Licencia sin goce",
  licencia_salud: "Licencia por salud",
  feriado_no_laborable: "Feriado no laborable",
};
