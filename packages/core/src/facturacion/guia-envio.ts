// Estados de la guía de remisión, qué permite cada uno, cuándo sale la transferencia y qué stock
// queda apartado (docs/modulos/facturacion.md, 13.4, 13.5, 13.8 y 13.9). Funciones puras.
import { ErrorDeNegocio } from "../errores";
import { StockInsuficiente } from "../inventario/errores";
import { sumarPorSku } from "../inventario/lineas";
import type { EstadoTransferencia, LineaCantidad } from "../inventario/transferencias";
import { limpiarTexto } from "./comun";
import { esCorrelativoValido, esFechaValida } from "./documento";
import type { FalloNubefact } from "./respuesta";

export const ESTADOS_GUIA = [
  "pendiente",
  "enviado",
  "aceptado",
  "observado",
  "rechazado",
  "descartada",
  "sustituida",
  "de_baja",
] as const;
export type EstadoGuia = (typeof ESTADOS_GUIA)[number];

const SIGUIENTES: Record<EstadoGuia, readonly EstadoGuia[]> = {
  pendiente: ["enviado", "aceptado", "observado", "rechazado", "descartada", "sustituida"],
  // Vuelve a `pendiente` si al consultar Nubefact responde 24 «no existe» (GR-30).
  enviado: ["pendiente", "aceptado", "observado", "rechazado", "sustituida"],
  aceptado: ["de_baja"],
  observado: ["de_baja"],
  rechazado: [],
  descartada: [],
  sustituida: [],
  de_baja: [],
};

export function puedePasarA(desde: EstadoGuia, hasta: EstadoGuia): boolean {
  return SIGUIENTES[desde].includes(hasta);
}

/** Viva: aparta stock e impide editar, anular o emitir otra. Hay a lo más una por transferencia. */
export function esGuiaViva(estado: EstadoGuia): boolean {
  return (
    estado === "pendiente" ||
    estado === "enviado" ||
    estado === "aceptado" ||
    estado === "observado"
  );
}

/** Solo una guía con la constancia de SUNAT aceptada ampara el traslado. */
export function permiteEnviar(estado: EstadoGuia): boolean {
  return estado === "aceptado" || estado === "observado";
}

/** Una transferencia con guía viva no se edita ni se anula (GR-41). */
export function validarSinGuiaViva(guias: readonly { estado: EstadoGuia }[]): void {
  if (guias.some((g) => esGuiaViva(g.estado))) {
    throw new ErrorDeNegocio(
      "TRANSFERENCIA_CON_GUIA",
      "La transferencia tiene una guía de remisión vigente. Dala de baja en SUNAT y regístralo aquí antes de cambiarla.",
    );
  }
}

/**
 * Lo que se comprueba antes de tomar el correlativo (GR-18 a GR-22). Devuelve la serie del local
 * de partida. `disponible` es el del origen, ya sin reservas ni lo apartado por otras guías.
 */
export function validarEmisionGuia<S>(e: {
  almacenOrigenId: string;
  guias: readonly { estado: EstadoGuia }[];
  /** Series `09` activas del local de partida. */
  seriesActivas: readonly S[];
  colaPausada: boolean;
  lineas: readonly (LineaCantidad & { controlaSerie: boolean })[];
  disponible: ReadonlyMap<string, number>;
}): S {
  if (e.guias.some((g) => esGuiaViva(g.estado))) {
    throw new ErrorDeNegocio("GUIA_YA_EXISTE", "Esta transferencia ya tiene una guía vigente.");
  }
  if (e.colaPausada) {
    throw new ErrorDeNegocio(
      "COLA_PAUSADA",
      "El envío a SUNAT está pausado por un problema de la cuenta. Avisa a un administrador.",
    );
  }
  const [serie, otra] = e.seriesActivas;
  if (serie === undefined) {
    throw new ErrorDeNegocio(
      "GUIA_SIN_SERIE",
      "El local de partida no tiene una serie de guía activa. Créala en Maestros.",
    );
  }
  if (otra !== undefined) {
    throw new ErrorDeNegocio(
      "GUIA_SERIE_AMBIGUA",
      "El local de partida tiene más de una serie de guía activa. Deja una sola en Maestros.",
    );
  }
  if (e.lineas.some((l) => l.controlaSerie)) {
    throw new ErrorDeNegocio(
      "GUIA_CON_SERIE",
      "Hay un producto con número de serie: aún no se puede emitir su guía desde el ERP.",
    );
  }
  const faltantes = [...unidadesPorSku(e.lineas)]
    .map(([skuId, solicitado]) => ({
      skuId,
      disponible: e.disponible.get(skuId) ?? 0,
      solicitado,
    }))
    .filter((f) => f.solicitado > f.disponible);
  if (faltantes.length > 0) throw new StockInsuficiente(e.almacenOrigenId, faltantes);
  return serie;
}

function unidadesPorSku(lineas: readonly LineaCantidad[]): Map<string, number> {
  return sumarPorSku(
    lineas,
    (l) => l.skuId,
    (l) => l.cantidad,
  );
}

/**
 * Si hoy se exige guía. `desde` es `GUIA_REMISION_DESDE` (día de Lima): vacía o futura, no.
 * Mal escrita lanza `GUIA_CONFIGURACION`: detiene el worker y bloquea «Emitir guía» y «Enviar».
 */
export function guiaObligatoria(desde: string | undefined, hoy: string): boolean {
  const dia = desde?.trim() ?? "";
  if (dia === "") return false;
  if (!esFechaValida(dia)) {
    throw new ErrorDeNegocio(
      "GUIA_CONFIGURACION",
      "GUIA_REMISION_DESDE está mal escrita: debe ser una fecha AAAA-MM-DD.",
    );
  }
  return hoy >= dia;
}

export interface EnvioConGuia {
  /** `GUIA_REMISION_DESDE`. */
  obligatoriaDesde: string | undefined;
  /** Hoy en Lima, `AAAA-MM-DD`. */
  hoy: string;
  localOrigenId: string;
  localDestinoId: string;
  lineas: readonly LineaCantidad[];
  /** La guía viva de la transferencia o, si no hay, la última. */
  guia: {
    id: string;
    estado: EstadoGuia;
    fechaTraslado: string;
    lineas: readonly LineaCantidad[];
  } | null;
}

/** Con qué guía sale la transferencia; `null` si no la necesita (GR-36 a GR-38, GR-42, GR-43). */
export function validarEnvioConGuia(e: EnvioConGuia): { guiaId: string | null } {
  if (!guiaObligatoria(e.obligatoriaDesde, e.hoy) || e.localOrigenId === e.localDestinoId) {
    return { guiaId: null };
  }
  const { guia } = e;
  if (guia === null || !permiteEnviar(guia.estado)) {
    throw new ErrorDeNegocio(
      "GUIA_NO_ACEPTADA",
      "La mercadería no sale sin una guía de remisión aceptada por SUNAT.",
    );
  }
  if (guia.fechaTraslado !== e.hoy) {
    throw new ErrorDeNegocio(
      "GUIA_FUERA_DE_FECHA",
      `La guía declara el traslado para el ${guia.fechaTraslado}: solo se puede enviar ese día.`,
    );
  }
  const enGuia = unidadesPorSku(guia.lineas);
  const porEnviar = unidadesPorSku(e.lineas);
  if (
    enGuia.size !== porEnviar.size ||
    [...porEnviar].some(([skuId, cantidad]) => enGuia.get(skuId) !== cantidad)
  ) {
    throw new ErrorDeNegocio(
      "GUIA_LINEAS_DISTINTAS",
      "Los productos de la transferencia no son los que declara la guía.",
    );
  }
  return { guiaId: guia.id };
}

export interface GuiaQueAparta {
  transferenciaId: string;
  estadoTransferencia: EstadoTransferencia;
  almacenOrigenId: string;
  estado: EstadoGuia;
  lineas: readonly LineaCantidad[];
}

/**
 * Unidades apartadas por guías vivas de transferencias en borrador. Clave `almacenId:skuId`, como
 * `reservasActivasPorAlmacenSku`. `exceptoTransferenciaId`: la que se está enviando.
 */
export function apartadoPorGuias(
  guias: readonly GuiaQueAparta[],
  exceptoTransferenciaId?: string,
): Map<string, number> {
  const lineas = guias
    .filter(
      (g) =>
        g.estadoTransferencia === "borrador" &&
        esGuiaViva(g.estado) &&
        g.transferenciaId !== exceptoTransferenciaId,
    )
    .flatMap((g) => g.lineas.map((l) => ({ ...l, skuId: `${g.almacenOrigenId}:${l.skuId}` })));
  return unidadesPorSku(lineas);
}

export function disponibleConGuias(s: {
  existencia: number;
  /** Reservas activas de pedidos. */
  reservado: number;
  /** De `apartadoPorGuias`. */
  apartado: number;
}): number {
  return Math.max(0, s.existencia - s.reservado - s.apartado);
}

function estadoInvalido(mensaje: string): never {
  throw new ErrorDeNegocio("GUIA_ESTADO_INVALIDO", mensaje);
}

/**
 * Descartar solo si se confirma que la guía no existe en Nubefact (13.8, GR-35): una consulta
 * hecha ahora responde 24, o ningún intento pudo llegar y la rechazó con 20, 21 o 22, o con 23
 * porque el número ya era de otra guía (GR-53).
 */
export function validarDescarteGuia(d: {
  estado: EstadoGuia;
  ultimoFallo: FalloNubefact | null;
  /** Si algún intento de emisión pudo llegar (`pudoLlegar`). */
  algunIntentoPudoLlegar: boolean;
  /** El fallo de la consulta hecha en este momento, si se hizo. */
  consultaAhora: FalloNubefact | null;
}): void {
  if (d.estado !== "pendiente" && d.estado !== "enviado") {
    estadoInvalido("Solo se descarta una guía que SUNAT todavía no respondió.");
  }
  const codigo = (f: FalloNubefact | null) => (f?.tipo === "nubefact" ? f.codigo : null);
  const noExiste = codigo(d.consultaAhora) === 24;
  const nuncaEntro =
    !d.algunIntentoPudoLlegar && [20, 21, 22, 23].includes(codigo(d.ultimoFallo) ?? 0);
  if (!noExiste && !nuncaEntro) {
    throw new ErrorDeNegocio(
      "GUIA_SIN_CONFIRMAR",
      "No se puede descartar: la guía pudo haber llegado a SUNAT. Consúltala primero.",
    );
  }
}

/** Registrar aquí la baja que ya se hizo en SUNAT con clave SOL (13.9, GR-44 y GR-45). */
export function validarBajaGuia(b: {
  estado: EstadoGuia;
  estadoTransferencia: EstadoTransferencia;
  fechaEmision: string;
  fechaBaja: string;
  hoy: string;
  motivo: string;
}): { motivo: string } {
  if (b.estadoTransferencia !== "borrador") {
    throw new ErrorDeNegocio(
      "GUIA_YA_VIAJO",
      "La mercadería ya salió con esta guía: no se puede dar de baja.",
    );
  }
  if (!puedePasarA(b.estado, "de_baja")) {
    estadoInvalido("Solo se registra la baja de una guía aceptada por SUNAT.");
  }
  if (!esFechaValida(b.fechaBaja) || b.fechaBaja < b.fechaEmision || b.fechaBaja > b.hoy) {
    throw new ErrorDeNegocio(
      "GUIA_FECHA_INVALIDA",
      "La fecha de la baja va desde la emisión de la guía hasta hoy.",
    );
  }
  const motivo = limpiarTexto(b.motivo, 250);
  if (motivo === "") {
    throw new ErrorDeNegocio("GUIA_MOTIVO_REQUERIDO", "Escribe el motivo de la baja.");
  }
  return { motivo };
}

/**
 * Registrar una guía hecha en el portal de SUNAT (13.8, GR-46). `sustituyeA` es la guía del ERP
 * sin respuesta que pasa a `sustituida`. Los datos del traslado los valida `validarTraslado`.
 */
export function validarGuiaDeSunat(g: {
  serie: string;
  correlativo: number;
  /** La casilla «SUNAT la muestra aceptada». */
  confirmaAceptada: boolean;
  guias: readonly { id: string; estado: EstadoGuia }[];
}): { serie: string; correlativo: number; estado: "aceptado"; sustituyeA: string | null } {
  const serie = g.serie.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(serie) || !esCorrelativoValido(g.correlativo)) {
    throw new ErrorDeNegocio(
      "GUIA_NUMERO_INVALIDO",
      "Escribe la serie (4 caracteres) y el número como salen en SUNAT, por ejemplo EG07-25.",
    );
  }
  if (!g.confirmaAceptada) {
    throw new ErrorDeNegocio(
      "GUIA_SIN_CONFIRMAR",
      "Confirma que SUNAT muestra la guía como aceptada.",
    );
  }
  const viva = g.guias.find((x) => esGuiaViva(x.estado));
  if (viva && !puedePasarA(viva.estado, "sustituida")) {
    throw new ErrorDeNegocio(
      "GUIA_YA_EXISTE",
      "Esta transferencia ya tiene una guía aceptada. Dala de baja antes de registrar otra.",
    );
  }
  return { serie, correlativo: g.correlativo, estado: "aceptado", sustituyeA: viva?.id ?? null };
}
