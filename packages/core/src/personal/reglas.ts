// Ficha de trabajador y asistencia por turno (docs/modulos/trabajador.md, aprobada el
// 2026-12-17). Funciones puras: qué marca toca, cuándo se rechaza, y el cálculo del día y del mes
// (sección 6). Los minutos son enteros; las horas vienen del servidor, en Lima.
import { diaEnLima } from "../acceso/vigencia";
import { ErrorDeNegocio } from "../errores";

/** Minutos de tolerancia antes de contar tardanza (AS-P7). */
export const TOLERANCIA_TARDANZA_MINUTOS = 10;
/** Una marca a menos de esto de la anterior es un doble clic (AS-02). */
export const MINUTOS_MARCA_REPETIDA = 2;
/** Las horas extra cuentan si pasan de esto sobre lo programado (AS-P11). */
export const UMBRAL_EXTRA_MINUTOS = 30;
/** Un turno de más de 6 h lleva refrigerio (AS-P6). */
export const MINUTOS_PARA_REFRIGERIO = 6 * 60;
export const REFRIGERIO_POR_DEFECTO_MINUTOS = 45;
/** La encargada corrige hasta este día del mes siguiente (AS-P10). */
export const DIA_CIERRE_CORRECCIONES = 5;

export const VINCULOS_TRABAJADOR = ["planilla", "temporal", "practicas", "honorarios"] as const;
export type VinculoTrabajador = (typeof VINCULOS_TRABAJADOR)[number];
/** Los que marcan asistencia (AS-P8). */
export const VINCULOS_QUE_MARCAN: readonly VinculoTrabajador[] = [
  "planilla",
  "temporal",
  "practicas",
];

export type TipoMarca = "entrada" | "salida";

/** Una marca que cuenta: no anulada, o una corrección. */
export interface MarcaEfectiva {
  tipo: TipoMarca;
  hora: Date;
  localId: string;
}

export type DiaProgramado =
  | {
      tipo: "turno";
      /** `HH:MM` en Lima. */
      entrada: string;
      salida: string;
      refrigerioMinutos: number;
      localId: string;
    }
  | { tipo: "descanso" }
  | { tipo: "vacaciones" }
  | { tipo: "licencia"; conGoce: boolean }
  | { tipo: "feriado_no_laborable" };

const MS_MINUTO = 60_000;

function minutosDelDia(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new ErrorDeNegocio("HORARIO_INVALIDO", `La hora «${hhmm}» no es válida.`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** El instante de una hora `HH:MM` de un día de Lima (UTC−5, sin horario de verano). */
function instante(dia: string, hhmm: string): Date {
  minutosDelDia(hhmm);
  return new Date(`${dia}T${hhmm}:00-05:00`);
}

export function refrigerioPorDefecto(entrada: string, salida: string): number {
  return minutosDelDia(salida) - minutosDelDia(entrada) > MINUTOS_PARA_REFRIGERIO
    ? REFRIGERIO_POR_DEFECTO_MINUTOS
    : 0;
}

/** Un día de horario: no cruza la medianoche y el refrigerio cabe en el turno (sección 5.1). */
export function validarHorarioDia(h: {
  entrada: string;
  salida: string;
  refrigerioMinutos: number;
}): void {
  const duracion = minutosDelDia(h.salida) - minutosDelDia(h.entrada);
  if (duracion <= 0) {
    throw new ErrorDeNegocio("HORARIO_INVALIDO", "La salida debe ser después de la entrada.");
  }
  if (
    !Number.isInteger(h.refrigerioMinutos) ||
    h.refrigerioMinutos < 0 ||
    h.refrigerioMinutos >= duracion
  ) {
    throw new ErrorDeNegocio("HORARIO_INVALIDO", "El refrigerio no cabe en el turno.");
  }
}

/** Entrada si no hay una entrada abierta ese día; si la hay, salida (sección 5.2). */
export function tipoDeMarca(marcasDelDia: readonly MarcaEfectiva[]): TipoMarca {
  const ultima = [...marcasDelDia].sort((a, b) => a.hora.getTime() - b.hora.getTime()).at(-1);
  return ultima?.tipo === "entrada" ? "salida" : "entrada";
}

/** AS-02, AS-07 y AS-08: quién puede marcar y cuándo. */
export function validarMarca(datos: {
  vinculo: VinculoTrabajador;
  /** Último día trabajado (Lima), o nulo. */
  fechaCese: string | null;
  ultimaMarca: Date | null;
  ahora: Date;
}): void {
  if (!VINCULOS_QUE_MARCAN.includes(datos.vinculo)) {
    throw new ErrorDeNegocio("NO_MARCA_ASISTENCIA", "Este trabajador no marca asistencia.");
  }
  if (datos.fechaCese !== null && diaEnLima(datos.ahora) > datos.fechaCese) {
    throw new ErrorDeNegocio("TRABAJADOR_CESADO", "El trabajador ya cesó: no puede marcar.");
  }
  if (
    datos.ultimaMarca !== null &&
    datos.ahora.getTime() - datos.ultimaMarca.getTime() < MINUTOS_MARCA_REPETIDA * MS_MINUTO
  ) {
    throw new ErrorDeNegocio(
      "MARCA_REPETIDA",
      `Ya marcaste hace menos de ${String(MINUTOS_MARCA_REPETIDA)} minutos.`,
    );
  }
}

export type EstadoDia =
  | "trabajado"
  | "falta"
  | "pendiente"
  | "sin_salida"
  | "descanso"
  | "vacaciones"
  | "licencia"
  | "feriado_no_laborable";

export interface DiaCalculado {
  dia: string;
  estado: EstadoDia;
  /** Del turno, sin refrigerio. 0 si no hay turno. */
  minutosProgramados: number;
  minutosTrabajados: number;
  tardanzaMinutos: number;
  salidaAnticipadaMinutos: number;
  extraMinutos: number;
  feriadoMinutos: number;
  /** Marcó sin turno ese día (descanso o sin horario). */
  diaExtra: boolean;
  /** Marcó en una tienda distinta a la de su turno. */
  otraTienda: boolean;
}

/** Sección 6: el día de un trabajador, con sus marcas efectivas y su horario. */
export function calcularDia(datos: {
  dia: string;
  programado: DiaProgramado | null;
  marcas: readonly MarcaEfectiva[];
  esFeriado: boolean;
  /** El día ya terminó (en Lima): recién ahí hay falta. */
  terminado: boolean;
}): DiaCalculado {
  const { dia, programado } = datos;
  const ordenadas = [...datos.marcas].sort((a, b) => a.hora.getTime() - b.hora.getTime());
  const turno = programado?.tipo === "turno" ? programado : null;

  // Pares entrada → salida. Una salida sin entrada abierta no suma.
  const tramos: { desde: Date; hasta: Date }[] = [];
  let abierta: Date | null = null;
  for (const m of ordenadas) {
    if (m.tipo === "entrada") abierta ??= m.hora;
    else if (abierta) {
      tramos.push({ desde: abierta, hasta: m.hora });
      abierta = null;
    }
  }
  const segundos = tramos.reduce((s, t) => s + (t.hasta.getTime() - t.desde.getTime()) / 1000, 0);
  const bruto = Math.floor(segundos / 60);
  // Con un solo tramo de más de 6 h se descuenta el refrigerio (el del turno o el por defecto).
  const refrigerio =
    tramos.length === 1 && bruto > MINUTOS_PARA_REFRIGERIO
      ? (turno?.refrigerioMinutos ?? REFRIGERIO_POR_DEFECTO_MINUTOS)
      : 0;
  const trabajados = Math.max(0, bruto - refrigerio);

  const programados = turno
    ? minutosDelDia(turno.salida) - minutosDelDia(turno.entrada) - turno.refrigerioMinutos
    : 0;
  const primeraEntrada = ordenadas.find((m) => m.tipo === "entrada")?.hora ?? null;
  const ultimaSalida = tramos.at(-1)?.hasta ?? null;

  let tardanza = 0;
  let anticipada = 0;
  if (turno && primeraEntrada) {
    const atraso = (primeraEntrada.getTime() - instante(dia, turno.entrada).getTime()) / 1000;
    if (atraso > TOLERANCIA_TARDANZA_MINUTOS * 60) tardanza = Math.ceil(atraso / 60);
  }
  if (turno && ultimaSalida && abierta === null) {
    const antes = (instante(dia, turno.salida).getTime() - ultimaSalida.getTime()) / 1000;
    if (antes > 0) anticipada = Math.floor(antes / 60);
  }

  const marco = ordenadas.length > 0;
  const diaExtra = marco && !turno;
  const sobre = trabajados - programados;
  const extra = diaExtra ? trabajados : sobre > UMBRAL_EXTRA_MINUTOS ? sobre : 0;

  let estado: EstadoDia;
  if (abierta !== null) estado = "sin_salida";
  else if (marco) estado = "trabajado";
  else if (turno) estado = datos.terminado ? "falta" : "pendiente";
  else estado = programado && programado.tipo !== "turno" ? programado.tipo : "descanso";

  return {
    dia,
    estado,
    minutosProgramados: programados,
    minutosTrabajados: trabajados,
    tardanzaMinutos: tardanza,
    salidaAnticipadaMinutos: anticipada,
    extraMinutos: extra,
    feriadoMinutos: datos.esFeriado ? trabajados : 0,
    diaExtra,
    otraTienda: turno !== null && ordenadas.some((m) => m.localId !== turno.localId),
  };
}

export interface ResumenMes {
  diasProgramados: number;
  diasTrabajados: number;
  faltas: number;
  tardanzas: number;
  tardanzaMinutos: number;
  salidaAnticipadaMinutos: number;
  minutosTrabajados: number;
  extraAutorizadaMinutos: number;
  extraPorAutorizarMinutos: number;
  feriadoMinutos: number;
  vacaciones: number;
  licencias: number;
  sinSalida: number;
  diasExtra: number;
}

/** Sección 6, resumen del mes. `extraAutorizada`: lo que marcó la encargada (nulo = sin marcar). */
export function resumenDelMes(
  dias: readonly (DiaCalculado & { extraAutorizada: boolean | null })[],
): ResumenMes {
  const r: ResumenMes = {
    diasProgramados: 0,
    diasTrabajados: 0,
    faltas: 0,
    tardanzas: 0,
    tardanzaMinutos: 0,
    salidaAnticipadaMinutos: 0,
    minutosTrabajados: 0,
    extraAutorizadaMinutos: 0,
    extraPorAutorizarMinutos: 0,
    feriadoMinutos: 0,
    vacaciones: 0,
    licencias: 0,
    sinSalida: 0,
    diasExtra: 0,
  };
  for (const d of dias) {
    if (d.minutosProgramados > 0) r.diasProgramados += 1;
    if (d.minutosTrabajados > 0) r.diasTrabajados += 1;
    if (d.estado === "falta") r.faltas += 1;
    if (d.estado === "vacaciones") r.vacaciones += 1;
    if (d.estado === "licencia") r.licencias += 1;
    if (d.estado === "sin_salida") r.sinSalida += 1;
    if (d.diaExtra) r.diasExtra += 1;
    if (d.tardanzaMinutos > 0) r.tardanzas += 1;
    r.tardanzaMinutos += d.tardanzaMinutos;
    r.salidaAnticipadaMinutos += d.salidaAnticipadaMinutos;
    r.minutosTrabajados += d.minutosTrabajados;
    r.feriadoMinutos += d.feriadoMinutos;
    if (d.extraAutorizada === true) r.extraAutorizadaMinutos += d.extraMinutos;
    else if (d.extraAutorizada === null) r.extraPorAutorizarMinutos += d.extraMinutos;
  }
  return r;
}

/** Último día (Lima) en que la encargada puede corregir un día: el 5 del mes siguiente. */
export function ultimoDiaParaCorregir(dia: string): string {
  const [anio, mes] = dia.split("-").map(Number) as [number, number];
  const siguiente = mes === 12 ? [anio + 1, 1] : [anio, mes + 1];
  return `${String(siguiente[0])}-${String(siguiente[1]).padStart(2, "0")}-${String(DIA_CIERRE_CORRECCIONES).padStart(2, "0")}`;
}

/** AS-26, AS-27 y AS-29. El permiso por tienda lo verifica el servicio. */
export function validarCorreccion(datos: {
  actorUsuarioId: string;
  /** El usuario del trabajador, si tiene. */
  trabajadorUsuarioId: string | null;
  dia: string;
  esAdmin: boolean;
  motivo: string;
  ahora: Date;
}): void {
  if (datos.trabajadorUsuarioId !== null && datos.trabajadorUsuarioId === datos.actorUsuarioId) {
    throw new ErrorDeNegocio(
      "NO_SE_CORRIGE_LA_PROPIA",
      "Nadie corrige su propia asistencia: pídeselo a otra persona.",
    );
  }
  if (datos.motivo.trim() === "") {
    throw new ErrorDeNegocio("MOTIVO_OBLIGATORIO", "Escribe el motivo de la corrección.");
  }
  if (!datos.esAdmin && diaEnLima(datos.ahora) > ultimoDiaParaCorregir(datos.dia)) {
    throw new ErrorDeNegocio(
      "MES_CERRADO",
      "Ese mes ya se cerró para el contador: solo el admin lo corrige.",
    );
  }
}
