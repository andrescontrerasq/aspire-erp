// Lectura de las guías de remisión (docs/modulos/facturacion.md, 13.10 a 13.12). **Revisión
// manual:** quién ve los datos del conductor, y la recepción ciega.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  guiaRemision,
  guiaRemisionLinea,
  local,
  transferencia,
  transferenciaLinea,
  type ESTADOS_TRANSFERENCIA,
} from "@aspire/db/schema";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  autorizar,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { ErrorDeNegocio, esErrorDeNegocio, exigir } from "../errores";
import { motivoDetencionGuia, ultimoIntentoGuia } from "./detencion-guia";
import type { ModalidadTraslado, TransportistaGuia, TrasladoIngresado } from "./guia";
import { conductorParaVer, guiaParaRecibir, type ConductorVisible } from "./guia-conductor";
import { permiteEnviar, type EstadoGuia } from "./guia-envio";
import { guiaActiva, guiaParaEnviar } from "./guia-transferencia";
import {
  conductorDeGuia,
  hayDosGuias,
  numeroGuia,
  trasladoDeGuia,
  type FilaGuia,
} from "./servicio-envio-guia";
import {
  listarConductores,
  listarVehiculos,
  type ConductorTraslado,
  type VehiculoTraslado,
} from "./servicio-traslados";

type EstadoTransferencia = (typeof ESTADOS_TRANSFERENCIA)[number];
const RECIBIDA: readonly EstadoTransferencia[] = ["recibida", "recibida_con_diferencias"];

interface LugarGuia {
  direccion: string;
  ubigeo: string;
}

/** Lo que ve quien va a recibir, hasta confirmar (GR-51): sin líneas, conductor ni PDF. */
export interface GuiaDeRecepcion {
  vista: "recepcion";
  id: string;
  numero: string;
  estado: EstadoGuia;
  placa: string | null;
  bultos: number;
  qrCadena: string | null;
}

export interface GuiaCompleta extends Omit<GuiaDeRecepcion, "vista"> {
  vista: "completa";
  origen: FilaGuia["origen"];
  fechaEmision: string;
  fechaTraslado: string;
  modalidad: ModalidadTraslado;
  vehiculoM1L: boolean;
  pesoBrutoKg: string;
  partida: LugarGuia;
  llegada: LugarGuia;
  /** Sin `guias.ver_conductor`: el nombre y el documento tapado. */
  conductor: ConductorVisible | null;
  transportista: TransportistaGuia | null;
  descripcionRespuesta: string | null;
  /** Llevan los datos del conductor y abren sin clave: solo con `guias.ver_conductor`. */
  enlacePdf: string | null;
  enlaceXml: string | null;
  enlaceCdr: string | null;
  aceptadaEn: Date | null;
  /** Por qué el worker ya no la mueve; `null` si sigue sola o terminó. */
  detenida: string | null;
  dosGuias: boolean;
  viajoConSobrante: boolean;
  baja: { fecha: string; motivo: string } | null;
  evento: { numero: string; nota: string; en: Date } | null;
  lineas: { codigo: string; descripcion: string; cantidad: number }[];
}

export type GuiaVisible = GuiaDeRecepcion | GuiaCompleta;

export interface GuiasDeTransferencia {
  transferenciaId: string;
  /** Hoy hace falta una guía aceptada para enviar esta transferencia. */
  guiaObligatoria: boolean;
  /** Por qué no se puede enviar todavía, con la misma regla que «Enviar»; `null` si la guía no lo impide. */
  bloqueoEnvio: string | null;
  /** Permisos sobre el local de partida, sin mirar el estado de la guía. */
  puedeEmitir: boolean;
  puedeRegistrar: boolean;
  /** De la más nueva a la más antigua. */
  guias: GuiaVisible[];
}

interface Ruta {
  transferenciaId: string;
  estado: EstadoTransferencia;
  origenLocalId: string | null;
  destinoLocalId: string | null;
}

async function leerRuta(transferenciaId: string): Promise<Ruta | undefined> {
  const destino = alias(almacen, "destino");
  const [t] = await obtenerDb()
    .select({
      transferenciaId: transferencia.id,
      estado: transferencia.estado,
      origenLocalId: almacen.localId,
      destinoLocalId: destino.localId,
    })
    .from(transferencia)
    .innerJoin(almacen, eq(almacen.id, transferencia.almacenOrigenId))
    .innerJoin(destino, eq(destino.id, transferencia.almacenDestinoId))
    .where(eq(transferencia.id, transferenciaId));
  return t;
}

const enLocal = (localId: string | null | undefined) => (localId ? { localId } : {});

/** `guias.ver` por el local de partida o por el de llegada. */
function autorizarVer(actor: Actor, ruta: Ruta | undefined): void {
  const sale = ruta?.origenLocalId;
  const porPartida = typeof sale === "string" && actor.locales.includes(sale);
  autorizar(actor, "guias.ver", enLocal(porPartida ? sale : ruta?.destinoLocalId));
}

function puedeEnPartida(actor: Actor, accion: Accion, localPartida: string | null): boolean {
  const locales = localesPermitidos(actor, accion);
  return locales === "todos" || (localPartida !== null && locales.includes(localPartida));
}

/** Si «Enviar» pide guía hoy y qué falta. Una fecha mal configurada bloquea, no rompe la pantalla. */
async function envioConGuia(
  ruta: Ruta,
  ahora: Date,
): Promise<Pick<GuiasDeTransferencia, "guiaObligatoria" | "bloqueoEnvio">> {
  if (ruta.estado !== "borrador" || ruta.origenLocalId === ruta.destinoLocalId) {
    return { guiaObligatoria: false, bloqueoEnvio: null };
  }
  const db = obtenerDb();
  try {
    if (!guiaActiva(ahora)) return { guiaObligatoria: false, bloqueoEnvio: null };
    const lineas = await db
      .select({ skuId: transferenciaLinea.skuId, cantidad: transferenciaLinea.cantidadEnviada })
      .from(transferenciaLinea)
      .where(eq(transferenciaLinea.transferenciaId, ruta.transferenciaId));
    await guiaParaEnviar(
      db,
      {
        transferenciaId: ruta.transferenciaId,
        localOrigenId: ruta.origenLocalId,
        localDestinoId: ruta.destinoLocalId,
        lineas,
      },
      ahora,
    );
    return { guiaObligatoria: true, bloqueoEnvio: null };
  } catch (error) {
    if (!esErrorDeNegocio(error)) throw error;
    return { guiaObligatoria: true, bloqueoEnvio: error.message };
  }
}

export async function leerGuiasDeTransferencia(
  actor: Actor,
  transferenciaId: string,
  opciones: { ahora?: Date } = {},
): Promise<GuiasDeTransferencia> {
  const id = z.uuid().parse(transferenciaId);
  const ruta = await leerRuta(id);
  autorizarVer(actor, ruta);
  if (!ruta) throw new ErrorDeNegocio("TRANSFERENCIA_NO_EXISTE", "La transferencia no existe.");
  const db = obtenerDb();
  const filas = await db
    .select()
    .from(guiaRemision)
    .where(eq(guiaRemision.transferenciaId, id))
    .orderBy(desc(guiaRemision.createdAt), desc(guiaRemision.id));
  const completo = puedeEnPartida(actor, "guias.ver_conductor", ruta.origenLocalId);
  const base = {
    transferenciaId: id,
    ...(await envioConGuia(ruta, opciones.ahora ?? new Date())),
    puedeEmitir: puedeEnPartida(actor, "guias.emitir", ruta.origenLocalId),
    puedeRegistrar: puedeEnPartida(actor, "guias.registrar_sunat", ruta.origenLocalId),
  };
  // Quien solo la ve porque llega a su tienda no conoce el contenido hasta confirmar la recepción.
  if (!completo && !RECIBIDA.includes(ruta.estado)) {
    return { ...base, guias: filas.map(paraRecibir) };
  }
  const lineas =
    filas.length === 0
      ? []
      : await db
          .select({
            guiaId: guiaRemisionLinea.guiaRemisionId,
            codigo: guiaRemisionLinea.codigo,
            descripcion: guiaRemisionLinea.descripcion,
            cantidad: guiaRemisionLinea.cantidad,
          })
          .from(guiaRemisionLinea)
          .where(
            inArray(
              guiaRemisionLinea.guiaRemisionId,
              filas.map((g) => g.id),
            ),
          )
          .orderBy(asc(guiaRemisionLinea.codigo));
  const detenciones = await detencionesDe(id);
  const guias = filas.map((g) =>
    completa(
      g,
      completo,
      lineas.filter((l) => l.guiaId === g.id),
      detenciones.get(g.id) ?? null,
    ),
  );
  return { ...base, guias };
}

/** Por qué está detenida cada guía de la transferencia, por su id. */
async function detencionesDe(transferenciaId: string): Promise<Map<string, string | null>> {
  const filas = await obtenerDb()
    .select({ id: guiaRemision.id, motivo: motivoDetencionGuia })
    .from(guiaRemision)
    .leftJoinLateral(ultimoIntentoGuia, sql`true`)
    .where(eq(guiaRemision.transferenciaId, transferenciaId));
  return new Map(filas.map((f) => [f.id, f.motivo]));
}

function paraRecibir(g: FilaGuia): GuiaDeRecepcion {
  const { estado, placa, bultos, qrCadena } = guiaParaRecibir({ ...g, estado: g.estadoSunat });
  return { vista: "recepcion", id: g.id, numero: numeroGuia(g), estado, placa, bultos, qrCadena };
}

function completa(
  g: FilaGuia,
  completo: boolean,
  lineas: readonly { codigo: string; descripcion: string; cantidad: number }[],
  detenida: string | null,
): GuiaCompleta {
  const conductor = conductorDeGuia(g);
  return {
    ...paraRecibir(g),
    vista: "completa",
    origen: g.origen,
    fechaEmision: g.fechaEmision,
    fechaTraslado: g.fechaTraslado,
    modalidad: g.modalidad,
    vehiculoM1L: g.vehiculoM1L,
    pesoBrutoKg: g.pesoBrutoKg,
    partida: { direccion: g.partidaDireccion, ubigeo: g.partidaUbigeo },
    llegada: { direccion: g.llegadaDireccion, ubigeo: g.llegadaUbigeo },
    conductor: conductor && conductorParaVer(conductor, completo),
    transportista:
      g.transportistaRuc === null
        ? null
        : { ruc: g.transportistaRuc, razonSocial: g.transportistaRazonSocial ?? "" },
    descripcionRespuesta: g.descripcionRespuesta,
    enlacePdf: completo ? g.enlacePdf : null,
    enlaceXml: completo ? g.enlaceXml : null,
    enlaceCdr: completo ? g.enlaceCdr : null,
    aceptadaEn: g.aceptadaEn,
    detenida,
    dosGuias: hayDosGuias(g),
    viajoConSobrante: g.viajoConSobrante,
    baja:
      g.bajaFecha === null || g.bajaMotivo === null
        ? null
        : { fecha: g.bajaFecha, motivo: g.bajaMotivo },
    evento:
      g.eventoNumero === null || g.eventoNota === null || g.eventoEn === null
        ? null
        : { numero: g.eventoNumero, nota: g.eventoNota, en: g.eventoEn },
    lineas: lineas.map(({ codigo, descripcion, cantidad }) => ({ codigo, descripcion, cantidad })),
  };
}

export interface FormularioGuia {
  transferenciaId: string;
  numeroTransferencia: string;
  /** Hoy en Lima, `AAAA-MM-DD`. */
  hoy: string;
  partida: LugarGuia & { nombre: string };
  llegada: LugarGuia & { nombre: string };
  /** Solo los activos; vacías para quien registra sin poder emitir. */
  vehiculos: VehiculoTraslado[];
  conductores: ConductorTraslado[];
  /** Lo que se escribió en la guía anterior, para no repetirlo al corregir. */
  anterior: TrasladoIngresado | null;
}

/**
 * Lo que muestran «Emitir guía» y «Registrar guía hecha en SUNAT» (13.13, pantallas 1 y 2). Exige
 * una de las dos acciones en el local de partida. Trae al conductor de la guía anterior: quien
 * puede emitir o registrar tiene `guias.ver_conductor` en ese local.
 */
export async function leerFormularioGuia(
  actor: Actor,
  transferenciaId: string,
  opciones: { ahora?: Date } = {},
): Promise<FormularioGuia> {
  const id = z.uuid().parse(transferenciaId);
  const ruta = await leerRuta(id);
  const partidaId = ruta?.origenLocalId ?? null;
  if (!puedeEnPartida(actor, "guias.registrar_sunat", partidaId)) {
    autorizar(actor, "guias.emitir", enLocal(partidaId));
  }
  if (!ruta) throw new ErrorDeNegocio("TRANSFERENCIA_NO_EXISTE", "La transferencia no existe.");
  const db = obtenerDb();
  const [t] = await db
    .select({ numero: transferencia.numero })
    .from(transferencia)
    .where(eq(transferencia.id, id));
  const lugar = async (localId: string | null) => {
    const [l] = await db
      .select({ nombre: local.nombre, direccion: local.direccion, ubigeo: local.ubigeo })
      .from(local)
      .where(eq(local.id, exigir(localId, "El almacén no tiene local.")));
    const { nombre, direccion, ubigeo } = exigir(l, "No existe el local.");
    return { nombre, direccion: direccion ?? "", ubigeo: ubigeo ?? "" };
  };
  const [anterior] = await db
    .select()
    .from(guiaRemision)
    .where(eq(guiaRemision.transferenciaId, id))
    .orderBy(desc(guiaRemision.createdAt), desc(guiaRemision.id))
    .limit(1);
  const elige = puedeEnAlgunLocal(actor, "guias.emitir");
  const verConductor = puedeEnPartida(actor, "guias.ver_conductor", partidaId);
  const traslado = anterior ? trasladoDeGuia(anterior) : null;
  return {
    transferenciaId: id,
    numeroTransferencia: exigir(t, "La transferencia no existe.").numero,
    hoy: diaEnLima(opciones.ahora ?? new Date()),
    partida: await lugar(ruta.origenLocalId),
    llegada: await lugar(ruta.destinoLocalId),
    vehiculos: elige ? (await listarVehiculos(actor)).filter((v) => v.activo) : [],
    conductores: elige ? (await listarConductores(actor)).filter((c) => c.activo) : [],
    anterior: traslado && { ...traslado, conductor: verConductor ? traslado.conductor : null },
  };
}

export interface ConstanciaGuia {
  numero: string;
  ruc: string;
  razonSocial: string;
  partida: LugarGuia;
  llegada: LugarGuia;
  fechaTraslado: string;
  placa: string | null;
  bultos: number;
  qrCadena: string | null;
}

/**
 * Lo que se imprime para el conductor (13.13, pantalla 3): sin líneas, cantidades ni datos del
 * conductor. Solo de una guía aceptada.
 */
export async function leerConstanciaGuia(actor: Actor, guiaId: string): Promise<ConstanciaGuia> {
  const [g] = await obtenerDb()
    .select()
    .from(guiaRemision)
    .where(eq(guiaRemision.id, z.uuid().parse(guiaId)));
  autorizarVer(actor, g && (await leerRuta(g.transferenciaId)));
  if (!g) throw new ErrorDeNegocio("GUIA_NO_EXISTE", "La guía no existe.");
  if (!permiteEnviar(g.estadoSunat)) {
    throw new ErrorDeNegocio(
      "GUIA_NO_ACEPTADA",
      "La constancia se imprime cuando SUNAT acepta la guía.",
    );
  }
  return {
    numero: numeroGuia(g),
    ruc: g.destinatarioRuc,
    razonSocial: g.destinatarioRazonSocial,
    partida: { direccion: g.partidaDireccion, ubigeo: g.partidaUbigeo },
    llegada: { direccion: g.llegadaDireccion, ubigeo: g.llegadaUbigeo },
    fechaTraslado: g.fechaTraslado,
    placa: g.placa,
    bultos: g.bultos,
    qrCadena: g.qrCadena,
  };
}
