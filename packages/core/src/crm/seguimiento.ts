// Seguimiento y campañas del CRM (docs/modulos/crm.md, sección 13; aprobada el 2026-12-16): reglas
// puras de tareas, reparto, recordatorios de temporada, campañas con grupo de control, puntos de
// regalo y medición. Las fechas de día son texto `AAAA-MM-DD` en Lima.
import { diaEnLima } from "../acceso/vigencia";
import { aTexto, dividir, monto, multiplicar, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { CompraCrm, ResultadoContacto } from "./reglas";

// ------------------------------------------------------------------------- Tareas (S1 a S7)

export const ORIGENES_TAREA = ["manual", "recordatorio", "campana"] as const;
export type OrigenTarea = (typeof ORIGENES_TAREA)[number];
export const ESTADOS_TAREA = ["pendiente", "hecha", "descartada"] as const;
export type EstadoTarea = (typeof ESTADOS_TAREA)[number];

export const MOTIVO_TAREA_MIN = 5;
export const MOTIVO_TAREA_MAX = 200;

/** S1 y S5: el motivo de una tarea o de su descarte, sin espacios a los lados. */
export function validarMotivoTarea(texto: string): string {
  const limpio = texto.trim();
  if (limpio.length < MOTIVO_TAREA_MIN || limpio.length > MOTIVO_TAREA_MAX) {
    throw new ErrorDeNegocio(
      "MOTIVO_TAREA_INVALIDO",
      `Escribe el motivo (de ${MOTIVO_TAREA_MIN} a ${MOTIVO_TAREA_MAX} caracteres).`,
    );
  }
  return limpio;
}

/** S5: una tarea hecha o descartada no se cierra ni se reabre. */
export function validarCerrarTarea(estado: EstadoTarea): void {
  if (estado !== "pendiente") {
    throw new ErrorDeNegocio("TAREA_CERRADA", "Esta tarea ya se cerró: si hace falta, crea otra.");
  }
}

/** S6: a tiempo si se cerró hasta el día límite (en Lima), inclusive. */
export function cerradaATiempo(venceEl: string, cerradaEn: Date): boolean {
  return diaEnLima(cerradaEn) <= venceEl;
}

/**
 * S4: «Pidió no recibir mensajes» y «Número equivocado» descartan las demás tareas pendientes de
 * marketing del cliente (recordatorio y campaña); las manuales siguen.
 */
export function tareasQueDescarta(
  resultado: ResultadoContacto,
  tareas: readonly { id: string; origen: OrigenTarea; estado: EstadoTarea }[],
): string[] {
  if (resultado !== "no_contactar" && resultado !== "numero_equivocado") return [];
  return tareas.filter((t) => t.estado === "pendiente" && t.origen !== "manual").map((t) => t.id);
}

// ----------------------------------------------------------------------- Reparto (S8)

export const ROLES_TAREA = ["encargada", "vendedora", "ventas_online"] as const;
export type RolTarea = (typeof ROLES_TAREA)[number];

export interface CandidataTarea {
  id: string;
  nombre: string;
  rol: RolTarea | "admin";
  /** Locales donde trabaja (vacío para `ventas_online`, que ve todos los canales de mensaje). */
  locales: readonly string[];
  pendientes: number;
}

const CANALES_DE_MENSAJE = new Set(["whatsapp", "instagram", "facebook", "telefono", "web"]);

/**
 * S8: canal principal de mensaje o web → `ventas_online`; si no, alguien de los roles elegidos en
 * su tienda principal. Entre varias, la de menos pendientes (empate: orden alfabético). `null` =
 * sin asignar (la ve la encargada).
 */
export function elegirAsignada(datos: {
  canalPrincipal: string | null;
  localPrincipal: string | null;
  roles: readonly RolTarea[];
  candidatas: readonly CandidataTarea[];
}): string | null {
  const porMensaje = datos.canalPrincipal !== null && CANALES_DE_MENSAJE.has(datos.canalPrincipal);
  const posibles = datos.candidatas.filter((c) =>
    porMensaje
      ? c.rol === "ventas_online"
      : c.rol !== "ventas_online" &&
        c.rol !== "admin" &&
        datos.roles.includes(c.rol) &&
        datos.localPrincipal !== null &&
        c.locales.includes(datos.localPrincipal),
  );
  const [elegida] = [...posibles].sort(
    (a, b) => a.pendientes - b.pendientes || a.nombre.localeCompare(b.nombre, "es"),
  );
  return elegida?.id ?? null;
}

// ------------------------------------------------------- Recordatorios de temporada (S10 a S13)

export interface FechasRecordatorio {
  mesDesde: number;
  mesHasta: number;
  avisoDia: number;
  avisoMes: number;
  diasParaHacer: number;
}

const DIAS_PARA_HACER_MAX = 90;

const diasDelMes = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const dosDigitos = (n: number) => String(n).padStart(2, "0");
const dia = (anio: number, mes: number, d: number) => `${anio}-${dosDigitos(mes)}-${dosDigitos(d)}`;

/** S10: meses de 1 a 12, un día de aviso que exista (el 29 de febrero vale) y 1 a 90 días. */
export function validarRecordatorio(r: FechasRecordatorio): void {
  const entero = (n: number, min: number, max: number) =>
    Number.isInteger(n) && n >= min && n <= max;
  const valido =
    entero(r.mesDesde, 1, 12) &&
    entero(r.mesHasta, 1, 12) &&
    entero(r.avisoMes, 1, 12) &&
    entero(r.avisoDia, 1, diasDelMes(2024, r.avisoMes)) &&
    entero(r.diasParaHacer, 1, DIAS_PARA_HACER_MAX);
  if (!valido) {
    throw new ErrorDeNegocio(
      "RECORDATORIO_INVALIDO",
      `Revisa los meses, el día del aviso y los días para hacerlo (de 1 a ${DIAS_PARA_HACER_MAX}).`,
    );
  }
}

/** El día de aviso de ese año (un 29 de febrero cae el 28 en un año no bisiesto). */
export function avisoDelAnio(r: FechasRecordatorio, anio: number): string {
  return dia(anio, r.avisoMes, Math.min(r.avisoDia, diasDelMes(anio, r.avisoMes)));
}

/** S10: fecha límite = aviso + N días. */
export function venceElTarea(aviso: string, diasParaHacer: number): string {
  const f = new Date(`${aviso}T00:00:00Z`);
  f.setUTCDate(f.getUTCDate() + diasParaHacer);
  return f.toISOString().slice(0, 10);
}

/**
 * S11: las dos temporadas más recientes que **terminaron antes** del aviso de `anioAviso`. Una
 * temporada que cruza el año (diciembre a febrero) empieza un año y termina el siguiente.
 */
export function ventanasDeRecordatorio(
  r: FechasRecordatorio,
  anioAviso: number,
): { desde: string; hasta: string }[] {
  const aviso = avisoDelAnio(r, anioAviso);
  const cruza = r.mesDesde > r.mesHasta;
  const ventanas: { desde: string; hasta: string }[] = [];
  // La temporada que termina en el año `fin`.
  for (let fin = anioAviso; ventanas.length < 2; fin--) {
    const hasta = dia(fin, r.mesHasta, diasDelMes(fin, r.mesHasta));
    if (hasta >= aviso) continue;
    ventanas.push({ desde: dia(cruza ? fin - 1 : fin, r.mesDesde, 1), hasta });
  }
  return ventanas;
}

/** S11: alguna compra con unidades netas en esas categorías o marcas dentro de una ventana. */
export function comprasEnVentanas(
  compras: readonly { fecha: Date; unidadesNetas: number }[],
  ventanas: readonly { desde: string; hasta: string }[],
): boolean {
  return compras.some((c) => {
    if (c.unidadesNetas <= 0) return false;
    const d = diaEnLima(c.fecha);
    return ventanas.some((v) => d >= v.desde && d <= v.hasta);
  });
}

/**
 * S12: corre una vez por año, el día del aviso o el primero después en que el worker corra. Un
 * recordatorio creado después de su aviso de ese año empieza el año siguiente.
 */
export function debeCorrerRecordatorio(
  r: FechasRecordatorio,
  hoy: string,
  aniosCorridos: readonly number[],
  opciones: { creadoEl?: string } = {},
): { anio: number; aviso: string } | null {
  const anio = Number(hoy.slice(0, 4));
  const aviso = avisoDelAnio(r, anio);
  if (hoy < aviso || aniosCorridos.includes(anio)) return null;
  if (opciones.creadoEl && opciones.creadoEl > aviso) return null;
  return { anio, aviso };
}

// ------------------------------------------------------------- Campañas (S14 a S18)

export const CONTROL_PORCENTAJE = 10;
export const CONTROL_MINIMO = 50;
export const VENTANA_MIN = 7;
export const VENTANA_MAX = 90;
export const VENTANA_POR_DEFECTO = 30;

/**
 * S17: con `minimo` o más clientes, el `porcentaje` (hacia abajo) se elige al azar para el control.
 * `azar` devuelve un número en [0, 1) (en el servicio, `crypto`). La audiencia no se modifica.
 */
export function separarControl<T>(
  audiencia: readonly T[],
  opciones: { porcentaje: number; minimo: number; azar: () => number },
): { objetivo: T[]; control: T[] } {
  if (audiencia.length < opciones.minimo) return { objetivo: [...audiencia], control: [] };
  const k = Math.floor((audiencia.length * opciones.porcentaje) / 100);
  const mezcla = [...audiencia];
  // Fisher-Yates parcial: los primeros k quedan elegidos al azar.
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(opciones.azar() * (mezcla.length - i));
    [mezcla[i], mezcla[j]] = [mezcla[j]!, mezcla[i]!];
  }
  return { control: mezcla.slice(0, k), objetivo: mezcla.slice(k) };
}

/** SG-P4: la ventana de medición, de 7 a 90 días. */
export function validarVentanaMedicion(dias: number): void {
  if (!Number.isInteger(dias) || dias < VENTANA_MIN || dias > VENTANA_MAX) {
    throw new ErrorDeNegocio(
      "VENTANA_INVALIDA",
      `La medición va de ${VENTANA_MIN} a ${VENTANA_MAX} días.`,
    );
  }
}

/** El último día que se mide (lanzamiento + ventana). */
export function finDeMedicion(lanzadaEl: string, ventanaDias: number): string {
  return venceElTarea(lanzadaEl, ventanaDias);
}

/**
 * S18: los clientes que ya están en una campaña lanzada cuya medición se cruza con la nueva; quedan
 * fuera de ella.
 */
export function clientesEnCampanasCruzadas(
  lanzadas: readonly { clientes: readonly string[]; lanzadaEl: string; ventanaDias: number }[],
  nueva: { lanzadaEl: string; ventanaDias: number },
): Set<string> {
  const finNueva = finDeMedicion(nueva.lanzadaEl, nueva.ventanaDias);
  const fuera = new Set<string>();
  for (const c of lanzadas) {
    const fin = finDeMedicion(c.lanzadaEl, c.ventanaDias);
    if (c.lanzadaEl <= finNueva && nueva.lanzadaEl <= fin)
      c.clientes.forEach((id) => fuera.add(id));
  }
  return fuera;
}

// ---------------------------------------------------------------- Regalo (S19 a S22)

export const REGALO_MAX_POR_DEFECTO = 500;

/** S20: de 1 al tope, entero. */
export function validarPuntosRegalo(puntos: number, tope: number): void {
  if (!Number.isInteger(puntos) || puntos < 1 || puntos > tope) {
    throw new ErrorDeNegocio(
      "REGALO_INVALIDO",
      `Los puntos de regalo van de 1 a ${tope} por cliente.`,
    );
  }
}

/** S20 y S24: puntos × valor del punto × clientes, a 2 decimales. */
export function costoRegalo(datos: {
  puntos: number;
  valorPunto: string;
  clientes: number;
}): string {
  return aTexto(
    multiplicar(
      multiplicar(monto(String(datos.puntos)), monto(datos.valorPunto)),
      monto(String(datos.clientes)),
    ),
  );
}

// ------------------------------------------------------------- Medición (S23 y S24)

export interface ClienteMedido {
  clienteId: string;
  /** Sus compras según la regla 1 (`comprasDelCliente`), de cualquier fecha. */
  compras: readonly CompraCrm[];
}

export interface GrupoMedido {
  clientes: number;
  volvieron: number;
  /** Porcentaje con un decimal; `null` sin clientes. */
  tasa: string | null;
  /** Total comprado dentro de la ventana por los que volvieron (regla 5). */
  venta: string;
  ventaPorCliente: string | null;
}

const CIEN = monto("100");

function medirGrupo(
  grupo: readonly ClienteMedido[],
  desde: string,
  hasta: string,
): GrupoMedido & { tasaExacta: ReturnType<typeof monto> | null } {
  let volvieron = 0;
  let venta = monto("0");
  for (const c of grupo) {
    const dentro = c.compras.filter((k) => {
      const d = diaEnLima(k.fecha);
      return d >= desde && d <= hasta;
    });
    if (dentro.length === 0) continue;
    volvieron++;
    venta = dentro.reduce((s, k) => sumar(s, monto(k.neto)), venta);
  }
  const n = grupo.length;
  const tasaExacta =
    n === 0 ? null : dividir(multiplicar(monto(String(volvieron)), CIEN), monto(String(n)));
  return {
    clientes: n,
    volvieron,
    tasa: tasaExacta === null ? null : aTexto(tasaExacta, 1),
    tasaExacta,
    venta: aTexto(venta),
    ventaPorCliente: n === 0 ? null : aTexto(dividir(venta, monto(String(n)))),
  };
}

/**
 * S23 y S24: volvió = una compra entre el lanzamiento y el fin de la ventana (inclusive, días de
 * Lima), igual para objetivo y control. Diferencia = tasa objetivo − tasa control, en puntos.
 */
export function resultadoCampana(datos: {
  lanzadaEl: string;
  ventanaDias: number;
  objetivo: readonly ClienteMedido[];
  control: readonly ClienteMedido[];
}): { objetivo: GrupoMedido; control: GrupoMedido; diferencia: string | null; hasta: string } {
  const hasta = finDeMedicion(datos.lanzadaEl, datos.ventanaDias);
  const { tasaExacta: o, ...objetivo } = medirGrupo(datos.objetivo, datos.lanzadaEl, hasta);
  const { tasaExacta: k, ...control } = medirGrupo(datos.control, datos.lanzadaEl, hasta);
  const diferencia = o === null || k === null ? null : aTexto(restar(o, k), 1);
  return { objetivo, control, diferencia, hasta };
}
