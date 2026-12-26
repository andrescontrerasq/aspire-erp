// Envío de una guía de remisión a Nubefact (docs/modulos/facturacion.md, 13.8; entrega G3). Una
// sola función para «Emitir guía», «Consultar ahora» y el worker.
//
// A diferencia de los comprobantes, no se retiene una conexión durante la llamada: la guía se
// «toma» un momento (`tomada_hasta`), se llama fuera de la transacción y el resultado se aplica en
// otra. Las emisiones se cuentan antes de llamar (`emisiones_iniciadas`): si el proceso se cae a
// mitad, se sabe que una pudo haber llegado y un 23 posterior se trata como nuestro.
//
// El cuerpo lleva datos del conductor: nunca va a logs ni a la auditoría, y los mensajes de
// Nubefact se guardan con esos datos tapados.
import { obtenerDb } from "@aspire/db";
import {
  envioSunat,
  guiaRemision,
  guiaRemisionLinea,
  MENSAJE_ENVIO_SUNAT_MAX,
  transferencia,
} from "@aspire/db/schema";
import { and, asc, eq, isNull, lte, or } from "drizzle-orm";
import { diaEnLima } from "../acceso/vigencia";
import type { Ejecutor } from "../auditoria";
import { ErrorDeNegocio, esErrorDeNegocio, exigir } from "../errores";
import { actualizarDisponibilidadWeb } from "../inventario/disponibilidad-web";
import type { Tx } from "../inventario/servicio-kardex";
import { pausarColaEn } from "./detencion";
import {
  armarGuiaNubefact,
  type ConductorGuia,
  type GuiaNubefact,
  type TrasladoIngresado,
} from "./guia";
import { taparDatosConductor } from "./guia-conductor";
import { esGuiaViva, permiteEnviar, validarDescarteGuia, type EstadoGuia } from "./guia-envio";
import type { ProveedorGuias } from "./guia-proveedor";
import {
  guiaFueraDePlazo,
  pudoLlegar,
  resolverConsultaGuia,
  resolverEmisionGuia,
  type PasoGuia,
  type ResultadoGuia,
  type SiguientePasoGuia,
} from "./guia-respuesta";
import type { FalloNubefact } from "./respuesta";
import { codigoDeFallo, cortar } from "./servicio-envio";

export type FilaGuia = typeof guiaRemision.$inferSelect;
type Operacion = "emitir" | "consultar";

/** Cuánto queda tomada una guía mientras se llama. Mayor que cualquier tope de la llamada. */
export const TOMA_GUIA_MS = 2 * 60_000;

export interface OpcionesEnvioGuia {
  proveedor: ProveedorGuias;
  origen: "worker" | "manual";
  /** Obligatorio si es `manual`: quién lo pidió (ya autorizado con `guias.emitir`). */
  solicitadoPor?: string;
  timeoutMs?: number;
  /** Solo pruebas. */
  ahora?: Date;
}

export interface ResultadoEnvioGuia {
  guiaId: string;
  numero: string;
  estado: EstadoGuia;
  siguiente: SiguientePasoGuia | { tipo: "ocupado" };
  /** SUNAT aceptó una guía que ya se había sustituido: hay dos para la transferencia (GR-47). */
  dosGuias: boolean;
}

export const numeroGuia = (g: { serie: string; correlativo: number }) =>
  `${g.serie}-${String(g.correlativo)}`;

/** SUNAT aceptó una guía ya sustituida. */
export const hayDosGuias = (g: Pick<FilaGuia, "estadoSunat" | "aceptadaEn">) =>
  g.estadoSunat === "sustituida" && g.aceptadaEn !== null;

/** Los datos del conductor de la guía; `null` en transporte público. */
export function conductorDeGuia(g: FilaGuia): ConductorGuia | null {
  if (
    g.conductorTipoDocumento === null ||
    g.conductorNumeroDocumento === null ||
    g.conductorNombres === null ||
    g.conductorApellidos === null ||
    g.conductorLicencia === null
  ) {
    return null;
  }
  return {
    tipoDocumento: g.conductorTipoDocumento,
    numeroDocumento: g.conductorNumeroDocumento,
    nombres: g.conductorNombres,
    apellidos: g.conductorApellidos,
    licencia: g.conductorLicencia,
  };
}

/** Los datos del traslado como los escribió quien emitió. */
export function trasladoDeGuia(g: FilaGuia): TrasladoIngresado {
  return {
    forma:
      g.modalidad === "privado"
        ? "vehiculo_propio"
        : g.vehiculoM1L
          ? "taxi_moto"
          : "empresa_transporte",
    pesoBrutoKg: g.pesoBrutoKg,
    bultos: g.bultos,
    fechaTraslado: g.fechaTraslado,
    vehiculoM1L: g.vehiculoM1L,
    placa: g.placa,
    conductor: conductorDeGuia(g),
    transportista:
      g.transportistaRuc === null
        ? null
        : { ruc: g.transportistaRuc, razonSocial: g.transportistaRazonSocial ?? "" },
  };
}

/** Lo contrario de `codigoDeFallo`; `null` si no fue una respuesta del proveedor. */
function falloDeCodigo(codigo: string | null): FalloNubefact | null {
  if (codigo === "red" || codigo === "timeout" || codigo === "respuesta_invalida") {
    return { tipo: codigo };
  }
  const http = /^http_(\d{3})$/.exec(codigo ?? "");
  if (http) return { tipo: "http", estado: Number(http[1]) };
  return /^\d+$/.test(codigo ?? "") ? { tipo: "nubefact", codigo: Number(codigo) } : null;
}

interface Historial {
  ultimoSiguiente: string | null;
  ultimoFalloEmision: FalloNubefact | null;
  algunIntentoPudoLlegar: boolean;
  consultasHechas: number;
}

export async function leerHistorialGuia(tx: Ejecutor, g: FilaGuia): Promise<Historial> {
  const filas = await tx
    .select({
      operacion: envioSunat.operacion,
      exito: envioSunat.exito,
      codigo: envioSunat.codigoRespuesta,
      siguiente: envioSunat.siguiente,
      creadoEn: envioSunat.createdAt,
    })
    .from(envioSunat)
    .where(eq(envioSunat.guiaRemisionId, g.id))
    .orderBy(asc(envioSunat.createdAt), asc(envioSunat.id));
  const emisiones = filas.filter((f) => f.operacion === "emitir");
  const ultima = emisiones.at(-1);
  return {
    ultimoSiguiente: filas.at(-1)?.siguiente ?? null,
    ultimoFalloEmision: ultima && !ultima.exito ? falloDeCodigo(ultima.codigo) : null,
    algunIntentoPudoLlegar:
      g.emisionesIniciadas > emisiones.length ||
      emisiones.some((f) => {
        if (f.exito) return true;
        const fallo = falloDeCodigo(f.codigo);
        return fallo !== null && pudoLlegar({ ok: false, fallo, mensaje: "" });
      }),
    // Al sustituirla, el ritmo de consulta empieza de nuevo.
    consultasHechas: filas.filter(
      (f) =>
        f.operacion === "consultar" && (g.sustituidaEn === null || f.creadoEn >= g.sustituidaEn),
    ).length,
  };
}

/** El cuerpo de `generar_guia`, desde la copia guardada: un reintento declara siempre lo mismo. */
async function armarDesdeFila(tx: Ejecutor, g: FilaGuia): Promise<GuiaNubefact> {
  const lineas = await tx
    .select({
      codigo: guiaRemisionLinea.codigo,
      descripcion: guiaRemisionLinea.descripcion,
      cantidad: guiaRemisionLinea.cantidad,
    })
    .from(guiaRemisionLinea)
    .where(eq(guiaRemisionLinea.guiaRemisionId, g.id))
    .orderBy(asc(guiaRemisionLinea.codigo));
  const [t] = await tx
    .select({ numero: transferencia.numero })
    .from(transferencia)
    .where(eq(transferencia.id, g.transferenciaId));
  return armarGuiaNubefact({
    serie: g.serie,
    correlativo: g.correlativo,
    fechaEmision: g.fechaEmision,
    numeroTransferencia: exigir(t?.numero, "La guía no tiene transferencia."),
    empresa: {
      ruc: g.destinatarioRuc,
      razonSocial: g.destinatarioRazonSocial,
      direccionFiscal: g.destinatarioDireccion,
    },
    partida: {
      localId: g.partidaLocalId,
      direccion: g.partidaDireccion,
      ubigeo: g.partidaUbigeo,
      codigoEstablecimiento: g.partidaEstablecimiento,
    },
    llegada: {
      localId: g.llegadaLocalId,
      direccion: g.llegadaDireccion,
      ubigeo: g.llegadaUbigeo,
      codigoEstablecimiento: g.llegadaEstablecimiento,
    },
    traslado: trasladoDeGuia(g),
    lineas,
  });
}

/** Bloquea la guía sin estorbar a quien la referencia (`transferencia.guia_remision_id`). */
export async function bloquearGuia(tx: Ejecutor, guiaId: string): Promise<FilaGuia> {
  const [g] = await tx
    .select()
    .from(guiaRemision)
    .where(eq(guiaRemision.id, guiaId))
    .for("no key update");
  if (!g) throw new ErrorDeNegocio("GUIA_NO_EXISTE", "La guía no existe.");
  return g;
}

/** Las unidades de la guía vuelven a estar disponibles: la tienda web se entera (13.5). */
export async function avisarStockDeGuia(tx: Tx, guiaId: string, ahora: Date): Promise<void> {
  const lineas = await tx
    .select({ skuId: guiaRemisionLinea.skuId })
    .from(guiaRemisionLinea)
    .where(eq(guiaRemisionLinea.guiaRemisionId, guiaId));
  await actualizarDisponibilidadWeb(
    tx,
    lineas.map((l) => l.skuId),
    { ahora },
  );
}

interface Toma {
  guia: FilaGuia;
  /** Con el que se decidió qué llamar: puede cambiar mientras se espera la respuesta. */
  operacion: Operacion;
  cuerpo: GuiaNubefact | null;
}

function resultado(
  g: FilaGuia,
  siguiente: ResultadoEnvioGuia["siguiente"],
  dosGuias = hayDosGuias(g),
): ResultadoEnvioGuia {
  return { guiaId: g.id, numero: numeroGuia(g), estado: g.estadoSunat, siguiente, dosGuias };
}

async function registrar(
  tx: Ejecutor,
  g: FilaGuia,
  opciones: OpcionesEnvioGuia,
  datos: {
    operacion: Operacion;
    intento: number;
    exito: boolean;
    codigo: string | null;
    mensaje: string | null;
    duracionMs: number;
    siguiente: PasoGuia["siguiente"];
  },
): Promise<void> {
  // Se tapa antes de cortar: un corte partiría el dato.
  const mensaje =
    datos.mensaje === null ? null : taparDatosConductor(datos.mensaje, conductorDeGuia(g));
  await tx.insert(envioSunat).values({
    guiaRemisionId: g.id,
    operacion: datos.operacion,
    origen: opciones.origen,
    intento: datos.intento,
    exito: datos.exito,
    codigoRespuesta: cortar(datos.codigo, 100),
    mensaje: cortar(mensaje, MENSAJE_ENVIO_SUNAT_MAX),
    duracionMs: Math.max(0, Math.round(datos.duracionMs)),
    siguiente: datos.siguiente.tipo === "detenido" ? datos.siguiente.motivo : datos.siguiente.tipo,
    createdBy: opciones.origen === "manual" ? (opciones.solicitadoPor ?? null) : null,
  });
}

/** Guarda cambios de la guía y los refleja en `g`. */
async function guardar(
  tx: Ejecutor,
  g: FilaGuia,
  cambios: Partial<FilaGuia>,
  ahora: Date,
): Promise<void> {
  const conHora = { ...cambios, updatedAt: ahora };
  await tx.update(guiaRemision).set(conHora).where(eq(guiaRemision.id, g.id));
  Object.assign(g, conHora);
}

/** Se detiene sin llamar a Nubefact. Cuenta como una emisión que no pudo llegar. */
async function detenerSinLlamar(
  tx: Ejecutor,
  g: FilaGuia,
  opciones: OpcionesEnvioGuia,
  detalle: { codigo: string; mensaje: string; motivo: "corregir" | "fuera_de_plazo" },
  ahora: Date,
): Promise<ResultadoEnvioGuia> {
  const siguiente = { tipo: "detenido", motivo: detalle.motivo } as const;
  const intento = g.emisionesIniciadas + 1;
  await registrar(tx, g, opciones, {
    operacion: "emitir",
    intento,
    exito: false,
    codigo: detalle.codigo,
    mensaje: detalle.mensaje,
    duracionMs: 0,
    siguiente,
  });
  await guardar(tx, g, { emisionesIniciadas: intento, proximoIntentoEn: null }, ahora);
  return resultado(g, siguiente);
}

/**
 * Decide qué toca y toma la guía para esta llamada. Devuelve un resultado si no hay que llamar.
 * `soloConsultar`: para descartar, que nunca emite.
 */
async function tomar(
  tx: Ejecutor,
  guiaId: string,
  opciones: OpcionesEnvioGuia,
  ahora: Date,
  soloConsultar: boolean,
): Promise<Toma | ResultadoEnvioGuia> {
  const g = await bloquearGuia(tx, guiaId);
  if (g.tomadaHasta !== null && g.tomadaHasta > ahora) return resultado(g, { tipo: "ocupado" });
  const terminada =
    g.origen === "sol" || !["pendiente", "enviado", "sustituida"].includes(g.estadoSunat);
  const leToca = g.proximoIntentoEn !== null && g.proximoIntentoEn <= ahora;
  if (terminada || (opciones.origen === "worker" && !leToca)) {
    return resultado(g, { tipo: "nada" });
  }

  const historial = await leerHistorialGuia(tx, g);
  // «Consultar ahora» no vuelve a emitir algo que quizá ya llegó: primero pregunta.
  const emite =
    !soloConsultar &&
    g.estadoSunat === "pendiente" &&
    historial.ultimoSiguiente !== "consultar" &&
    !(opciones.origen === "manual" && historial.algunIntentoPudoLlegar);
  const tomadaHasta = new Date(ahora.getTime() + TOMA_GUIA_MS);
  if (!emite) {
    await guardar(tx, g, { tomadaHasta }, ahora);
    return { guia: g, operacion: "consultar", cuerpo: null };
  }
  if (guiaFueraDePlazo(g.fechaEmision, diaEnLima(ahora))) {
    return detenerSinLlamar(
      tx,
      g,
      opciones,
      {
        codigo: "fuera_de_plazo",
        mensaje: "Pasó más de 1 día desde la emisión: Nubefact ya no la recibe.",
        motivo: "fuera_de_plazo",
      },
      ahora,
    );
  }
  let cuerpo: GuiaNubefact;
  try {
    cuerpo = await armarDesdeFila(tx, g);
  } catch (error) {
    if (!esErrorDeNegocio(error)) throw error;
    return detenerSinLlamar(
      tx,
      g,
      opciones,
      { codigo: error.codigo, mensaje: error.message, motivo: "corregir" },
      ahora,
    );
  }
  await guardar(tx, g, { tomadaHasta, emisionesIniciadas: g.emisionesIniciadas + 1 }, ahora);
  return { guia: g, operacion: "emitir", cuerpo };
}

async function llamar(
  toma: Toma,
  opciones: OpcionesEnvioGuia,
): Promise<{ respuesta: ResultadoGuia; duracionMs: number }> {
  const inicio = performance.now();
  const llamada = opciones.timeoutMs === undefined ? undefined : { timeoutMs: opciones.timeoutMs };
  const respuesta =
    toma.cuerpo === null
      ? await opciones.proveedor.consultarGuia(
          {
            serie: toma.guia.serie,
            numero: toma.guia.correlativo,
            conductor: conductorDeGuia(toma.guia),
          },
          llamada,
        )
      : await opciones.proveedor.emitirGuia(toma.cuerpo, llamada);
  return { respuesta, duracionMs: performance.now() - inicio };
}

/** Aplica la respuesta sobre el estado que la guía tiene ahora, y guarda el intento. */
async function aplicar(
  tx: Tx,
  toma: Toma,
  opciones: OpcionesEnvioGuia,
  { respuesta, duracionMs }: { respuesta: ResultadoGuia; duracionMs: number },
  ahora: Date,
): Promise<{ guia: FilaGuia; paso: PasoGuia }> {
  const g = await bloquearGuia(tx, toma.guia.id);
  const emite = toma.operacion === "emitir";
  // Los intentos anteriores: este todavía no está en `envio_sunat`.
  const h = await leerHistorialGuia(
    tx,
    emite ? { ...g, emisionesIniciadas: g.emisionesIniciadas - 1 } : g,
  );
  const numero = { serie: g.serie, correlativo: g.correlativo };
  // Si mientras se emitía pasó a `sustituida`, la respuesta se lee como la de una consulta.
  const paso =
    emite && g.estadoSunat === "pendiente"
      ? resolverEmisionGuia(
          {
            ...numero,
            intento: g.emisionesIniciadas,
            algunIntentoPudoLlegar: h.algunIntentoPudoLlegar,
            consultasHechas: h.consultasHechas,
          },
          respuesta,
        )
      : resolverConsultaGuia(
          {
            ...numero,
            estado: g.estadoSunat,
            consultasHechas: h.consultasHechas + (emite ? 0 : 1),
            emisionesHechas: g.emisionesIniciadas,
          },
          respuesta,
        );
  const { siguiente, datos } = paso;
  const conductor = conductorDeGuia(g);
  const tapar = (texto: string | null) =>
    texto === null ? null : taparDatosConductor(texto, conductor);

  await registrar(tx, g, opciones, {
    operacion: toma.operacion,
    intento: emite ? g.emisionesIniciadas : h.consultasHechas + 1,
    exito: paso.fallo === null,
    codigo: paso.fallo ? codigoDeFallo(paso.fallo) : (datos?.codigoRespuesta ?? null),
    mensaje: respuesta.ok
      ? paso.fallo
        ? "La respuesta es de otra guía."
        : (datos?.descripcionRespuesta ?? null)
      : respuesta.mensaje,
    duracionMs,
    siguiente,
  });

  const estabaViva = esGuiaViva(g.estadoSunat);
  const porResponder = ["pendiente", "enviado", "sustituida"].includes(paso.estado);
  let proximoIntentoEn: Date | null = null;
  if (siguiente.tipo === "reintentar" || siguiente.tipo === "consultar") {
    proximoIntentoEn = new Date(ahora.getTime() + siguiente.esperaMs);
  } else if (siguiente.tipo === "detenido" && siguiente.motivo === "pausar_cola" && porResponder) {
    // Detenida por la cuenta: vuelve sola cuando el admin reanuda la cola, como los comprobantes.
    proximoIntentoEn = ahora;
  }
  await guardar(
    tx,
    g,
    {
      estadoSunat: paso.estado,
      tomadaHasta: null,
      proximoIntentoEn,
      ...(datos
        ? {
            codigoRespuesta: datos.codigoRespuesta,
            descripcionRespuesta: tapar(datos.descripcionRespuesta),
            qrCadena: g.qrCadena ?? datos.cadenaQr,
            enlacePdf: datos.enlaces.pdf ?? g.enlacePdf,
            enlaceXml: g.enlaceXml ?? datos.enlaces.xml,
            enlaceCdr: g.enlaceCdr ?? datos.enlaces.cdr,
          }
        : {}),
      ...(g.aceptadaEn === null && (paso.dosGuias || permiteEnviar(paso.estado))
        ? { aceptadaEn: ahora }
        : {}),
    },
    ahora,
  );
  if (siguiente.tipo === "detenido" && siguiente.motivo === "pausar_cola") {
    await pausarColaEn(tx, { guiaRemisionId: g.id, motivo: "pausar_cola" });
  }
  if (estabaViva && !esGuiaViva(paso.estado)) await avisarStockDeGuia(tx, g.id, ahora);
  return { guia: g, paso };
}

function exigirSolicitante(opciones: OpcionesEnvioGuia): void {
  if (opciones.origen === "manual" && !opciones.solicitadoPor) {
    throw new ErrorDeNegocio(
      "SOLICITANTE_REQUERIDO",
      "La consulta manual debe decir quién la pidió.",
    );
  }
}

/**
 * Hace lo que toque con la guía: emitir (`pendiente`) o consultar (`enviado` o `sustituida`). El
 * worker solo la procesa si ya le toca (`proximo_intento_en`). Un fallo del proveedor no lanza:
 * queda guardado y vuelve en `siguiente`. Un problema de la cuenta pausa la cola común.
 */
export async function procesarGuia(
  guiaId: string,
  opciones: OpcionesEnvioGuia,
): Promise<ResultadoEnvioGuia> {
  exigirSolicitante(opciones);
  const db = obtenerDb();
  const ahora = opciones.ahora ?? new Date();
  const toma = await db.transaction((tx) => tomar(tx, guiaId, opciones, ahora, false));
  if (!("operacion" in toma)) return toma;
  const r = await llamar(toma, opciones);
  const { guia, paso } = await db.transaction((tx) =>
    aplicar(tx, toma, opciones, r, opciones.ahora ?? new Date()),
  );
  return resultado(guia, paso.siguiente);
}

/**
 * Descarta la guía si se confirma que no existe en Nubefact (GR-35 y GR-53). Si algún intento pudo
 * llegar, consulta ahora; lo que responda queda guardado aunque el descarte se rechace. `alDescartar`
 * corre en la misma transacción.
 */
export async function procesarDescarte(
  guiaId: string,
  opciones: OpcionesEnvioGuia,
  alDescartar: (tx: Tx, guia: FilaGuia) => Promise<void>,
): Promise<void> {
  exigirSolicitante(opciones);
  const db = obtenerDb();
  const ahora = opciones.ahora ?? new Date();

  const descartar = async (tx: Tx, g: FilaGuia, consultaAhora: FalloNubefact | null) => {
    const h = await leerHistorialGuia(tx, g);
    validarDescarteGuia({
      estado: g.estadoSunat,
      ultimoFallo: h.ultimoFalloEmision,
      algunIntentoPudoLlegar: h.algunIntentoPudoLlegar,
      consultaAhora,
    });
    await guardar(
      tx,
      g,
      { estadoSunat: "descartada", proximoIntentoEn: null, tomadaHasta: null },
      ahora,
    );
    await alDescartar(tx, g);
    await avisarStockDeGuia(tx, g.id, ahora);
  };
  const sinConfirmar = (error: unknown): error is ErrorDeNegocio =>
    esErrorDeNegocio(error) && error.codigo === "GUIA_SIN_CONFIRMAR";

  const toma = await db.transaction(async (tx) => {
    const g = await bloquearGuia(tx, guiaId);
    if (g.tomadaHasta === null || g.tomadaHasta <= ahora) {
      try {
        await descartar(tx, g, null);
        return null;
      } catch (error) {
        // La validación va antes de cualquier cambio: se puede seguir en la misma transacción.
        if (!sinConfirmar(error)) throw error;
      }
    }
    return tomar(tx, guiaId, opciones, ahora, true);
  });
  if (toma === null) return;
  if (!("operacion" in toma)) {
    throw new ErrorDeNegocio(
      "GUIA_OCUPADA",
      "La guía se está consultando en este momento. Prueba en unos segundos.",
    );
  }
  const r = await llamar(toma, opciones);
  // El rechazo se lanza después de confirmar la transacción: la consulta no se pierde.
  const rechazo = await db.transaction(async (tx) => {
    const { guia, paso } = await aplicar(tx, toma, opciones, r, opciones.ahora ?? new Date());
    try {
      await descartar(tx, guia, paso.fallo);
      return null;
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      return error;
    }
  });
  if (rechazo) throw rechazo;
}

/** Las guías que le tocan al worker: ya es su hora y nadie las tiene tomadas. */
export async function listarGuiasPorProcesar(entrada: {
  ahora: Date;
  limite?: number;
}): Promise<{ guiaId: string }[]> {
  return obtenerDb()
    .select({ guiaId: guiaRemision.id })
    .from(guiaRemision)
    .where(
      and(
        lte(guiaRemision.proximoIntentoEn, entrada.ahora),
        or(isNull(guiaRemision.tomadaHasta), lte(guiaRemision.tomadaHasta, entrada.ahora)),
      ),
    )
    .orderBy(asc(guiaRemision.proximoIntentoEn))
    .limit(entrada.limite ?? 100);
}
