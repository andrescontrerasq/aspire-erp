// Reglas puras del módulo de clientes (docs/modulos/clientes.md, secciones 4 y 10). Sin base de
// datos ni HTTP: los servicios de la entrega 2 las llaman. Datos personales (Ley 29733).
import { ErrorDeNegocio } from "../errores";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";

// --- Normalización (reglas 17 y 21) -----------------------------------------------------------

/**
 * Teléfono para buscar y detectar duplicados: solo dígitos y, si tiene 11 y empieza con `51`,
 * sin el prefijo del país. Lo que se muestra es lo que se escribió.
 */
export function normalizarTelefono(telefono: string): string {
  const digitos = telefono.replace(/\D/g, "");
  return digitos.length === 11 && digitos.startsWith("51") ? digitos.slice(2) : digitos;
}

/** Nombre para buscar: sin tildes, en minúsculas y con los espacios juntados. */
export function normalizarNombre(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Las columnas `nombre_busqueda` y `telefono_normalizado` que core mantiene en la ficha. */
export function columnasDeBusqueda(
  nombre: string,
  telefono: string | null,
): { nombreBusqueda: string; telefonoNormalizado: string | null } {
  const tel = telefono ? normalizarTelefono(telefono) : "";
  return { nombreBusqueda: normalizarNombre(nombre), telefonoNormalizado: tel === "" ? null : tel };
}

// --- Consentimientos (reglas 7 a 9) -----------------------------------------------------------

export interface EstadoConsentimientos {
  aceptaMarketing: boolean;
  consentimientoEn: Date | null;
  /** `AAAA-MM-DD`. */
  fechaNacimiento: string | null;
  consienteFechaNacimiento: boolean;
  consentimientoFechaNacimientoEn: Date | null;
}

/** Marketing aceptado por el cliente. Si ya estaba, conserva la fecha original. */
export function darConsentimientoMarketing(
  estado: EstadoConsentimientos,
  ahora: Date,
): EstadoConsentimientos {
  if (estado.aceptaMarketing && estado.consentimientoEn) return { ...estado };
  return { ...estado, aceptaMarketing: true, consentimientoEn: ahora };
}

/** Retira marketing: falso y sin fecha. No toca la fecha de nacimiento. */
export function retirarConsentimientoMarketing(
  estado: EstadoConsentimientos,
): EstadoConsentimientos {
  return { ...estado, aceptaMarketing: false, consentimientoEn: null };
}

/** El cliente acepta que se guarde su fecha de nacimiento. Si ya estaba, conserva su fecha. */
export function darConsentimientoFechaNacimiento(
  estado: EstadoConsentimientos,
  ahora: Date,
): EstadoConsentimientos {
  if (estado.consienteFechaNacimiento && estado.consentimientoFechaNacimientoEn) {
    return { ...estado };
  }
  return { ...estado, consienteFechaNacimiento: true, consentimientoFechaNacimientoEn: ahora };
}

/** Retirar el consentimiento de la fecha de nacimiento **borra la fecha**. No toca marketing. */
export function retirarConsentimientoFechaNacimiento(
  estado: EstadoConsentimientos,
): EstadoConsentimientos {
  return {
    ...estado,
    fechaNacimiento: null,
    consienteFechaNacimiento: false,
    consentimientoFechaNacimientoEn: null,
  };
}

const FECHA_MINIMA = "1900-01-01";

/** El día de hoy en Lima (UTC-5 todo el año) como `AAAA-MM-DD`. */
function hoyEnLima(ahora: Date): string {
  return new Date(ahora.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function esFechaReal(texto: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (!m) return false;
  const f = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(f.getTime()) && f.toISOString().slice(0, 10) === texto;
}

/**
 * Guarda la fecha de nacimiento. Exige su consentimiento (`CONSENTIMIENTO_REQUERIDO`) y que la
 * fecha exista, no sea futura (hoy en Lima vale) ni anterior a 1900 (`FECHA_INVALIDA`).
 */
export function guardarFechaNacimiento(
  estado: EstadoConsentimientos,
  fecha: string,
  ahora: Date,
): EstadoConsentimientos {
  if (!estado.consienteFechaNacimiento || !estado.consentimientoFechaNacimientoEn) {
    throw new ErrorDeNegocio(
      "CONSENTIMIENTO_REQUERIDO",
      "La fecha de nacimiento solo se guarda si el cliente lo acepta.",
    );
  }
  if (!esFechaReal(fecha) || fecha < FECHA_MINIMA || fecha > hoyEnLima(ahora)) {
    throw new ErrorDeNegocio(
      "FECHA_INVALIDA",
      "La fecha de nacimiento no es válida: usa una fecha real entre 1900 y hoy.",
    );
  }
  return { ...estado, fechaNacimiento: fecha };
}

// --- Duplicados (reglas 15 a 17) --------------------------------------------------------------

export interface ClienteParaDuplicados {
  id: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  telefono: string | null;
  activo: boolean;
}

/** La ficha que se crea o edita. `id` solo al editar: así no se avisa contra sí misma. */
export interface CandidataDuplicados {
  id?: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombre: string;
  telefono: string | null;
}

export type TipoAvisoDuplicado = "TELEFONO_REPETIDO" | "DNI_Y_RUC_PERSONA" | "NOMBRE_REPETIDO";

export interface AvisoDuplicado {
  tipo: TipoAvisoDuplicado;
  clienteId: string;
}

export interface ResultadoDuplicados {
  /** Otra ficha (activa o no) con el mismo tipo y número de documento: bloquea. */
  documentoExistente: { id: string; activo: boolean } | null;
  /** Posibles duplicados: avisan, no bloquean. */
  avisos: AvisoDuplicado[];
}

/** DNI que lleva un RUC de persona natural (`10` + DNI + dígito verificador), o `null`. */
function dniDeRucPersona(ruc: string): string | null {
  return /^10\d{9}$/.test(ruc) ? ruc.slice(2, 10) : null;
}

function esDniYRucPersona(
  a: { tipoDocumento: string; numeroDocumento: string },
  b: { tipoDocumento: string; numeroDocumento: string },
): boolean {
  const [dni, ruc] = a.tipoDocumento === "1" ? [a, b] : [b, a];
  return (
    dni.tipoDocumento === "1" &&
    ruc.tipoDocumento === "6" &&
    dniDeRucPersona(ruc.numeroDocumento) === dni.numeroDocumento
  );
}

/**
 * Busca otra ficha con el mismo documento y los posibles duplicados (mismo teléfono normalizado,
 * DNI y RUC de la misma persona, mismo nombre normalizado). VARIOS no cuenta. Las fichas
 * desactivadas también cuentan.
 */
export function detectarDuplicados(
  candidata: CandidataDuplicados,
  existentes: readonly ClienteParaDuplicados[],
): ResultadoDuplicados {
  const telefono = candidata.telefono ? normalizarTelefono(candidata.telefono) : "";
  const nombre = normalizarNombre(candidata.nombre);
  let documentoExistente: ResultadoDuplicados["documentoExistente"] = null;
  const avisos: AvisoDuplicado[] = [];

  for (const e of existentes) {
    if (e.tipoDocumento === "0" || e.id === candidata.id) continue;
    if (
      e.tipoDocumento === candidata.tipoDocumento &&
      e.numeroDocumento === candidata.numeroDocumento
    ) {
      documentoExistente = { id: e.id, activo: e.activo };
      continue;
    }
    if (telefono !== "" && e.telefono && normalizarTelefono(e.telefono) === telefono) {
      avisos.push({ tipo: "TELEFONO_REPETIDO", clienteId: e.id });
    }
    if (esDniYRucPersona(candidata, e)) {
      avisos.push({ tipo: "DNI_Y_RUC_PERSONA", clienteId: e.id });
    }
    if (nombre !== "" && normalizarNombre(e.nombre) === nombre) {
      avisos.push({ tipo: "NOMBRE_REPETIDO", clienteId: e.id });
    }
  }
  return { documentoExistente, avisos };
}

// --- Lista de precios (reglas 11 y 12) --------------------------------------------------------

export interface ListaAsignable {
  tipo: "base" | "cliente";
  activo: boolean;
}

/**
 * Solo se asigna una lista de tipo `cliente` y activa. `null` es quitar la lista (vuelve a la
 * base). Lanza `LISTA_NO_ASIGNABLE`.
 */
export function validarListaAsignable(lista: ListaAsignable | null): void {
  if (lista === null) return;
  if (lista.tipo !== "cliente") {
    throw new ErrorDeNegocio(
      "LISTA_NO_ASIGNABLE",
      "La lista base no se asigna: para volver a la base, quita la lista del cliente.",
    );
  }
  if (!lista.activo) {
    throw new ErrorDeNegocio("LISTA_NO_ASIGNABLE", "Esa lista está desactivada.");
  }
}

// --- Historial de contacto (regla 22) ---------------------------------------------------------

export const CAMPOS_CONTACTO = ["telefono", "email", "direccion"] as const;
export type CampoContacto = (typeof CAMPOS_CONTACTO)[number];

export type DatosContacto = Record<CampoContacto, string | null>;

export interface CambioContacto {
  campo: CampoContacto;
  valorAnterior: string | null;
  valorNuevo: string | null;
}

/** Un cambio por cada dato de contacto distinto, en el orden teléfono, correo, dirección. */
export function diferenciasContacto(
  antes: DatosContacto,
  despues: DatosContacto,
): CambioContacto[] {
  return CAMPOS_CONTACTO.flatMap((campo) =>
    antes[campo] === despues[campo]
      ? []
      : [{ campo, valorAnterior: antes[campo], valorNuevo: despues[campo] }],
  );
}

// --- Documento editable (regla 19) ------------------------------------------------------------

/**
 * El documento de una ficha con ventas o pedidos no se edita: el comprobante emitido ya lo
 * lleva. Lanza `DOCUMENTO_NO_EDITABLE`.
 */
export function exigirDocumentoEditable(movimientos: {
  tieneVentas: boolean;
  tienePedidos: boolean;
}): void {
  if (movimientos.tieneVentas || movimientos.tienePedidos) {
    throw new ErrorDeNegocio(
      "DOCUMENTO_NO_EDITABLE",
      "Este cliente ya tiene ventas o pedidos: su documento no se cambia. Desactívalo y registra el correcto.",
    );
  }
}
