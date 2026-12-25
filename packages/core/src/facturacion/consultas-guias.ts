// Lectura de las guías de remisión (docs/modulos/facturacion.md, 13.10 a 13.12). **Revisión
// manual:** quién ve los datos del conductor, y la recepción ciega.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  guiaRemision,
  guiaRemisionLinea,
  transferencia,
  type ESTADOS_TRANSFERENCIA,
} from "@aspire/db/schema";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { ErrorDeNegocio } from "../errores";
import type { ModalidadTraslado, TransportistaGuia } from "./guia";
import { conductorParaVer, guiaParaRecibir, type ConductorVisible } from "./guia-conductor";
import { permiteEnviar, type EstadoGuia } from "./guia-envio";
import { guiaActiva } from "./guia-transferencia";
import {
  conductorDeGuia,
  hayDosGuias,
  leerHistorialGuia,
  numeroGuia,
  type FilaGuia,
} from "./servicio-envio-guia";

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

function veConductor(actor: Actor, localPartida: string | null): boolean {
  const locales = localesPermitidos(actor, "guias.ver_conductor");
  return locales === "todos" || (localPartida !== null && locales.includes(localPartida));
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
  const completo = veConductor(actor, ruta.origenLocalId);
  const base = {
    transferenciaId: id,
    guiaObligatoria:
      ruta.estado === "borrador" &&
      ruta.origenLocalId !== ruta.destinoLocalId &&
      guiaActiva(opciones.ahora ?? new Date()),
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
  const guias = await Promise.all(
    filas.map(async (g) =>
      completa(
        g,
        completo,
        lineas.filter((l) => l.guiaId === g.id),
        await detencionDe(g),
      ),
    ),
  );
  return { ...base, guias };
}

/** El motivo del último intento, si la guía sigue sin terminar y ya no le toca a nadie. */
async function detencionDe(g: FilaGuia): Promise<string | null> {
  const sinTerminar = ["pendiente", "enviado", "sustituida"].includes(g.estadoSunat);
  if (!sinTerminar || g.proximoIntentoEn !== null || hayDosGuias(g)) return null;
  const { ultimoSiguiente } = await leerHistorialGuia(obtenerDb(), g);
  return ultimoSiguiente === "nada" ? null : ultimoSiguiente;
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
