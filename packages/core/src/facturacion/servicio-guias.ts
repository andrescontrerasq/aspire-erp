// Acciones sobre la guía de remisión de una transferencia (docs/modulos/facturacion.md, 13.4 a 13.9
// y 13.11; entrega G3). **Revisión manual:** permisos, stock, comprobantes y datos personales.
//
// Orden de bloqueo, el mismo que al enviar: transferencia, existencias, serie o guía. La auditoría
// nunca lleva datos del conductor ni textos libres que puedan nombrarlo.
import { obtenerDb } from "@aspire/db";
import {
  color,
  empresa,
  guiaRemision,
  guiaRemisionLinea,
  local,
  marca,
  producto,
  serie,
  sku,
  talla,
} from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Accion, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { actualizarDisponibilidadWeb } from "../inventario/disponibilidad-web";
import { bloquearExistencias, clave, type Tx } from "../inventario/servicio-kardex";
import { leerAlmacen, leerTransferencia } from "../inventario/servicio-transferencias";
import type { Faltante } from "../inventario/errores";
import { validarAccionTransferencia } from "../inventario/transferencias";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import { limpiarTexto } from "./comun";
import { colaPausadaEn } from "./detencion";
import { esFechaValida } from "./documento";
import {
  armarGuiaNubefact,
  descripcionLineaGuia,
  validarTraslado,
  type GuiaParaEmitir,
  type TrasladoIngresado,
} from "./guia";
import { puedePasarA, validarBajaGuia, validarEmisionGuia, validarGuiaDeSunat } from "./guia-envio";
import type { ProveedorGuias } from "./guia-proveedor";
import { guiaActiva, leerEstadosDeGuias } from "./guia-transferencia";
import {
  bloquearGuia,
  leerHistorialGuia,
  numeroGuia,
  procesarDescarte,
  procesarGuia,
  type ResultadoEnvioGuia,
} from "./servicio-envio-guia";
import { conductorFrecuente } from "./servicio-traslados";

interface Opciones {
  ip: string | null;
  /** Solo pruebas. */
  ahora?: Date;
}
interface OpcionesConProveedor extends Opciones {
  proveedor: ProveedorGuias;
  timeoutMs?: number;
}

const texto = (maximo: number) => z.string().max(maximo);

export const esquemaTraslado = z.object({
  forma: z.enum(["vehiculo_propio", "empresa_transporte", "taxi_moto"]),
  pesoBrutoKg: texto(20),
  bultos: z.number(),
  fechaTraslado: texto(10),
  vehiculoM1L: z.boolean(),
  placa: texto(20).nullable(),
  conductor: z
    .object({
      tipoDocumento: z.enum(["1", "4", "7"]),
      numeroDocumento: texto(30),
      nombres: texto(300),
      apellidos: texto(300),
      licencia: texto(30),
    })
    .nullable(),
  transportista: z.object({ ruc: texto(20), razonSocial: texto(300) }).nullable(),
}) satisfies z.ZodType<TrasladoIngresado>;

export const esquemaEmitirGuia = z.object({
  transferenciaId: z.uuid(),
  traslado: esquemaTraslado,
  /** Conductor de la lista: sus datos los pone el servidor, sin mostrarlos a quien emite. */
  conductorId: z.uuid().nullable().optional(),
});
export type DatosEmitirGuia = z.input<typeof esquemaEmitirGuia>;

export const esquemaGuiaDeSunat = z.object({
  transferenciaId: z.uuid(),
  serie: texto(10),
  correlativo: z.number(),
  fechaEmision: texto(10),
  confirmaAceptada: z.boolean(),
  traslado: esquemaTraslado,
  conductorId: z.uuid().nullable().optional(),
});
export type DatosGuiaDeSunat = z.input<typeof esquemaGuiaDeSunat>;

export const esquemaBajaGuia = z.object({ guiaId: z.uuid(), fecha: texto(10), motivo: texto(500) });
export type DatosBajaGuia = z.input<typeof esquemaBajaGuia>;

export const esquemaEventoGuia = z.object({
  guiaId: z.uuid(),
  numero: texto(20),
  nota: texto(500),
});
export type DatosEventoGuia = z.input<typeof esquemaEventoGuia>;

function exigirActiva(ahora: Date): void {
  if (guiaActiva(ahora)) return;
  throw new ErrorDeNegocio(
    "GUIA_NO_ACTIVA",
    "La guía de remisión todavía no está activa en el ERP: la transferencia se envía sin ella.",
  );
}

/** El local de partida de la guía, para verificar el permiso antes de tocar nada. */
async function autorizarGuia(actor: Actor, accion: Accion, guiaId: string): Promise<string> {
  const id = z.uuid().parse(guiaId);
  const [g] = await obtenerDb()
    .select({ localId: guiaRemision.partidaLocalId, transferenciaId: guiaRemision.transferenciaId })
    .from(guiaRemision)
    .where(eq(guiaRemision.id, id));
  // Primero el permiso: a quien no lo tiene en ningún local no se le dice si la guía existe.
  autorizar(actor, accion, g ? { localId: g.localId } : {});
  if (!g) throw new ErrorDeNegocio("GUIA_NO_EXISTE", "La guía no existe.");
  return g.transferenciaId;
}

/** La transferencia en borrador con todo lo que declara la guía. */
async function leerParaGuia(tx: Tx, actor: Actor, accion: Accion, transferenciaId: string) {
  const { t, lineas } = await leerTransferencia(tx, transferenciaId);
  const origen = await leerAlmacen(tx, t.almacenOrigenId);
  const destino = await leerAlmacen(tx, t.almacenDestinoId);
  autorizar(actor, accion, origen.localId === null ? {} : { localId: origen.localId });
  validarAccionTransferencia(t.estado, "enviar");

  const datosLocal = async (localId: string | null) => {
    const [l] = await tx
      .select({
        localId: local.id,
        direccion: local.direccion,
        ubigeo: local.ubigeo,
        codigoEstablecimiento: local.codigoEstablecimientoSunat,
      })
      .from(local)
      .where(eq(local.id, exigir(localId, "El almacén no tiene local.")));
    const fila = exigir(l, "No existe el local.");
    return {
      ...fila,
      direccion: fila.direccion ?? "",
      ubigeo: fila.ubigeo ?? "",
      codigoEstablecimiento: fila.codigoEstablecimiento ?? "",
    };
  };
  const [e] = await tx
    .select({
      ruc: empresa.ruc,
      razonSocial: empresa.razonSocial,
      direccionFiscal: empresa.direccionFiscal,
    })
    .from(empresa);
  if (!e) {
    throw new ErrorDeNegocio("SIN_EMPRESA", "Faltan los datos de la empresa en Maestros.");
  }

  const productos = await tx
    .select({
      skuId: sku.id,
      codigo: sku.codigoSku,
      producto: producto.nombre,
      marca: marca.nombre,
      talla: talla.nombre,
      color: color.nombre,
      controlaSerie: producto.controlaSerie,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(marca, eq(marca.id, producto.marcaId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(
      inArray(
        sku.id,
        lineas.map((l) => l.skuId),
      ),
    );
  const porSku = new Map(productos.map((p) => [p.skuId, p]));
  return {
    t,
    almacenId: origen.id,
    partida: await datosLocal(origen.localId),
    llegada: await datosLocal(destino.localId),
    empresa: e,
    lineas: lineas.map((l) => {
      const p = exigir(porSku.get(l.skuId), "Una línea no tiene producto.");
      return {
        skuId: l.skuId,
        cantidad: l.cantidadEnviada,
        codigo: p.codigo,
        descripcion: descripcionLineaGuia(p),
        controlaSerie: p.controlaSerie,
      };
    }),
  };
}
type ParaGuia = Awaited<ReturnType<typeof leerParaGuia>>;

/** Bloquea el stock del origen y devuelve lo disponible por SKU, sin lo reservado ni apartado. */
async function disponibleEnOrigen(tx: Tx, d: ParaGuia, ahora: Date): Promise<Map<string, number>> {
  const skuIds = d.lineas.map((l) => l.skuId);
  const existencias = await bloquearExistencias(
    tx,
    skuIds.map((skuId) => ({ almacenId: d.almacenId, skuId })),
  );
  const apartado = await reservasActivasPorAlmacenSku(tx, skuIds, ahora);
  return new Map(
    skuIds.map((skuId) => [
      skuId,
      Math.max(
        0,
        (existencias.get(clave(d.almacenId, skuId))?.cantidad ?? 0) -
          (apartado.get(`${d.almacenId}:${skuId}`) ?? 0),
      ),
    ]),
  );
}

async function conConductor(
  tx: Tx,
  datos: { traslado: TrasladoIngresado; conductorId?: string | null | undefined },
): Promise<TrasladoIngresado> {
  if (!datos.conductorId) return datos.traslado;
  return { ...datos.traslado, conductor: await conductorFrecuente(tx, datos.conductorId) };
}

/** Guarda la copia inmutable de lo que se declara, y sus líneas. */
async function guardarGuia(
  tx: Tx,
  d: ParaGuia,
  guia: {
    actorId: string;
    origen: "erp" | "sol";
    serieId: string | null;
    serie: string;
    correlativo: number;
    fechaEmision: string;
    traslado: TrasladoIngresado;
  },
  ahora: Date,
): Promise<string> {
  const paraEmitir: GuiaParaEmitir = {
    // Una guía de SUNAT lleva la serie de SUNAT: el formato `T` solo se exige a las del ERP.
    serie: guia.origen === "erp" ? guia.serie : "T001",
    correlativo: guia.correlativo,
    fechaEmision: guia.fechaEmision,
    numeroTransferencia: d.t.numero,
    empresa: d.empresa,
    partida: d.partida,
    llegada: d.llegada,
    traslado: guia.traslado,
    lineas: d.lineas,
  };
  // Valida todo lo que se va a declarar; lo guardado es lo que va en el cuerpo.
  const cuerpo = armarGuiaNubefact(paraEmitir);
  const t = validarTraslado(guia.traslado, {
    fechaEmision: guia.fechaEmision,
    rucEmpresa: d.empresa.ruc,
  });
  const [creada] = await tx
    .insert(guiaRemision)
    .values({
      transferenciaId: d.t.id,
      origen: guia.origen,
      serieId: guia.serieId,
      serie: guia.serie,
      correlativo: guia.correlativo,
      fechaEmision: guia.fechaEmision,
      fechaTraslado: t.fechaTraslado,
      modalidad: t.modalidad,
      vehiculoM1L: t.vehiculoM1L,
      pesoBrutoKg: t.pesoBrutoKg,
      bultos: t.bultos,
      partidaLocalId: d.partida.localId,
      partidaDireccion: cuerpo.punto_de_partida_direccion,
      partidaUbigeo: d.partida.ubigeo,
      partidaEstablecimiento: d.partida.codigoEstablecimiento,
      llegadaLocalId: d.llegada.localId,
      llegadaDireccion: cuerpo.punto_de_llegada_direccion,
      llegadaUbigeo: d.llegada.ubigeo,
      llegadaEstablecimiento: d.llegada.codigoEstablecimiento,
      destinatarioRuc: d.empresa.ruc,
      destinatarioRazonSocial: d.empresa.razonSocial,
      destinatarioDireccion: d.empresa.direccionFiscal,
      placa: t.placa,
      conductorTipoDocumento: t.conductor?.tipoDocumento ?? null,
      conductorNumeroDocumento: t.conductor?.numeroDocumento ?? null,
      conductorNombres: t.conductor?.nombres ?? null,
      conductorApellidos: t.conductor?.apellidos ?? null,
      conductorLicencia: t.conductor?.licencia ?? null,
      transportistaRuc: t.transportista?.ruc ?? null,
      transportistaRazonSocial: t.transportista?.razonSocial ?? null,
      ...(guia.origen === "erp"
        ? { estadoSunat: "pendiente" as const, proximoIntentoEn: ahora }
        : { estadoSunat: "aceptado" as const, aceptadaEn: ahora }),
      createdBy: guia.actorId,
    })
    .returning({ id: guiaRemision.id });
  const { id } = exigir(creada, "No se pudo guardar la guía.");
  await tx.insert(guiaRemisionLinea).values(
    d.lineas.map((l) => ({
      guiaRemisionId: id,
      skuId: l.skuId,
      codigo: l.codigo,
      descripcion: l.descripcion,
      cantidad: l.cantidad,
    })),
  );
  return id;
}

/** La tienda web se entera de lo que la guía apartó. */
const avisarWeb = (tx: Tx, d: ParaGuia, ahora: Date) =>
  actualizarDisponibilidadWeb(
    tx,
    d.lineas.map((l) => l.skuId),
    { ahora },
  );

/**
 * Toma el correlativo, guarda la guía `pendiente` y hace el primer intento con Nubefact (GR-16 a
 * GR-22). Si la llamada falla, la guía queda guardada y el worker sigue. La mercadería no sale
 * hasta que SUNAT la acepte. Autoriza `guias.emitir` en el local de partida.
 */
export async function emitirGuia(
  actor: Actor,
  entrada: DatosEmitirGuia,
  opciones: OpcionesConProveedor,
): Promise<ResultadoEnvioGuia> {
  const datos = esquemaEmitirGuia.parse(entrada);
  const ahora = opciones.ahora ?? new Date();
  const guiaId = await obtenerDb().transaction(async (tx) => {
    const d = await leerParaGuia(tx, actor, "guias.emitir", datos.transferenciaId);
    exigirActiva(ahora);
    if (d.partida.localId === d.llegada.localId) {
      throw new ErrorDeNegocio(
        "GUIA_MISMO_LOCAL",
        "Entre almacenes del mismo local no hace falta guía: puedes enviar.",
      );
    }
    const disponible = await disponibleEnOrigen(tx, d, ahora);
    const elegida = validarEmisionGuia({
      almacenOrigenId: d.almacenId,
      guias: await leerEstadosDeGuias(tx, d.t.id),
      seriesActivas: await tx
        .select({ id: serie.id, serie: serie.serie })
        .from(serie)
        .where(
          and(
            eq(serie.localId, d.partida.localId),
            eq(serie.tipoDocumento, "09"),
            eq(serie.activo, true),
            isNull(serie.cajaId),
          ),
        )
        .orderBy(asc(serie.serie))
        .for("update"),
      colaPausada: await colaPausadaEn(tx),
      lineas: d.lineas,
      disponible,
    });
    const [numero] = await tx
      .update(serie)
      .set({ ultimoCorrelativo: sql`${serie.ultimoCorrelativo} + 1`, updatedAt: ahora })
      .where(eq(serie.id, elegida.id))
      .returning({ correlativo: serie.ultimoCorrelativo });
    const { correlativo } = exigir(numero, "No se pudo tomar el correlativo.");
    const id = await guardarGuia(
      tx,
      d,
      {
        actorId: actor.id,
        origen: "erp",
        serieId: elegida.id,
        serie: elegida.serie,
        correlativo,
        fechaEmision: diaEnLima(ahora),
        traslado: await conConductor(tx, datos),
      },
      ahora,
    );
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "guia_remision",
      entidadId: id,
      despues: {
        numero: numeroGuia({ serie: elegida.serie, correlativo }),
        transferencia: d.t.numero,
        origen: "erp",
      },
      ip: opciones.ip,
    });
    await avisarWeb(tx, d, ahora);
    return id;
  });
  return procesarGuia(guiaId, { ...llamada(opciones), solicitadoPor: actor.id });
}

const llamada = (o: OpcionesConProveedor) => ({
  proveedor: o.proveedor,
  origen: "manual" as const,
  ...(o.timeoutMs === undefined ? {} : { timeoutMs: o.timeoutMs }),
  ...(o.ahora === undefined ? {} : { ahora: o.ahora }),
});

/**
 * «Consultar ahora»: pregunta por la guía o, si ningún intento pudo llegar, la vuelve a enviar.
 * También mueve una detenida.
 */
export async function consultarGuiaAhora(
  actor: Actor,
  guiaId: string,
  opciones: OpcionesConProveedor,
): Promise<ResultadoEnvioGuia> {
  await autorizarGuia(actor, "guias.emitir", guiaId);
  return procesarGuia(guiaId, { ...llamada(opciones), solicitadoPor: actor.id });
}

/** Descarta una guía que se confirma que no existe en Nubefact y libera sus unidades (13.8). */
export async function descartarGuia(
  actor: Actor,
  guiaId: string,
  opciones: OpcionesConProveedor,
): Promise<void> {
  await autorizarGuia(actor, "guias.emitir", guiaId);
  await procesarDescarte(guiaId, { ...llamada(opciones), solicitadoPor: actor.id }, (tx, g) =>
    registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "guia_remision",
      entidadId: g.id,
      antes: { estado: "pendiente" },
      despues: { estado: "descartada", numero: numeroGuia(g) },
      ip: opciones.ip,
    }),
  );
}

/**
 * Registra una guía hecha en el portal de SUNAT (13.8, GR-46). Si había una del ERP sin respuesta,
 * pasa a `sustituida`: no se emite más, pero se sigue consultando si alguna vez pudo llegar.
 *
 * Se registra aunque el stock libre no alcance, porque ya existe en SUNAT (GR-54): `faltantes` dice
 * qué falta, para avisarlo, y «Enviar» sigue exigiendo las unidades.
 */
export async function registrarGuiaDeSunat(
  actor: Actor,
  entrada: DatosGuiaDeSunat,
  opciones: Opciones,
): Promise<{ guiaId: string; numero: string; faltantes: Faltante[] }> {
  const datos = esquemaGuiaDeSunat.parse(entrada);
  const ahora = opciones.ahora ?? new Date();
  try {
    return await obtenerDb().transaction(async (tx) => {
      const d = await leerParaGuia(tx, actor, "guias.registrar_sunat", datos.transferenciaId);
      exigirActiva(ahora);
      if (!esFechaValida(datos.fechaEmision) || datos.fechaEmision > diaEnLima(ahora)) {
        throw new ErrorDeNegocio(
          "GUIA_FECHA_INVALIDA",
          "La fecha de emisión es la que muestra SUNAT y no puede ser futura.",
        );
      }
      const disponible = await disponibleEnOrigen(tx, d, ahora);
      const g = validarGuiaDeSunat({ ...datos, guias: await leerEstadosDeGuias(tx, d.t.id) });
      const [nuestra] = await tx
        .select({ id: serie.id })
        .from(serie)
        .where(and(eq(serie.serie, g.serie), eq(serie.tipoDocumento, "09")));
      if (nuestra) {
        throw new ErrorDeNegocio(
          "GUIA_NUMERO_INVALIDO",
          `La serie ${g.serie} es del ERP: escribe la que puso SUNAT, por ejemplo EG07.`,
        );
      }
      if (g.sustituyeA !== null) {
        const anterior = await bloquearGuia(tx, g.sustituyeA);
        // Mientras se esperaba el candado pudo responder SUNAT.
        if (!puedePasarA(anterior.estadoSunat, "sustituida")) {
          throw new ErrorDeNegocio(
            "GUIA_YA_EXISTE",
            "SUNAT acaba de responder por la guía anterior. Revísala antes de registrar otra.",
          );
        }
        // Si ningún intento pudo llegar no hay nada que consultar: ese número no es nuestro.
        const { algunIntentoPudoLlegar } = await leerHistorialGuia(tx, anterior);
        await tx
          .update(guiaRemision)
          .set({
            estadoSunat: "sustituida",
            sustituidaEn: ahora,
            proximoIntentoEn: algunIntentoPudoLlegar ? ahora : null,
            updatedAt: ahora,
          })
          .where(eq(guiaRemision.id, anterior.id));
        await registrarAuditoria(tx, {
          usuarioId: actor.id,
          accion: "modificar",
          entidad: "guia_remision",
          entidadId: anterior.id,
          antes: { estado: anterior.estadoSunat },
          despues: { estado: "sustituida", numero: numeroGuia(anterior), por: numeroGuia(g) },
          ip: opciones.ip,
        });
      }
      // Si sustituye a otra, sus unidades ya estaban apartadas para esta transferencia.
      const faltantes =
        g.sustituyeA !== null
          ? []
          : d.lineas
              .map((l) => ({
                skuId: l.skuId,
                disponible: disponible.get(l.skuId) ?? 0,
                solicitado: l.cantidad,
              }))
              .filter((f) => f.solicitado > f.disponible);
      const guiaId = await guardarGuia(
        tx,
        d,
        {
          actorId: actor.id,
          origen: "sol",
          serieId: null,
          serie: g.serie,
          correlativo: g.correlativo,
          fechaEmision: datos.fechaEmision,
          traslado: await conConductor(tx, datos),
        },
        ahora,
      );
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "guia_remision",
        entidadId: guiaId,
        despues: { numero: numeroGuia(g), transferencia: d.t.numero, origen: "sol" },
        ip: opciones.ip,
      });
      await avisarWeb(tx, d, ahora);
      return { guiaId, numero: numeroGuia(g), faltantes };
    });
  } catch (error) {
    if (!esUnicoDuplicado(error, "guia_remision_numero")) throw error;
    throw new ErrorDeNegocio("GUIA_NUMERO_REPETIDO", "Esa guía ya está registrada en el ERP.");
  }
}

/** Registra la baja que ya se hizo en SUNAT con clave SOL y libera las unidades (13.9). */
export async function registrarBajaGuia(
  actor: Actor,
  entrada: DatosBajaGuia,
  opciones: Opciones,
): Promise<void> {
  const datos = esquemaBajaGuia.parse(entrada);
  const ahora = opciones.ahora ?? new Date();
  const transferenciaId = await autorizarGuia(actor, "guias.registrar_sunat", datos.guiaId);
  await obtenerDb().transaction(async (tx) => {
    const { t, lineas } = await leerTransferencia(tx, transferenciaId);
    const g = await bloquearGuia(tx, datos.guiaId);
    const { motivo } = validarBajaGuia({
      estado: g.estadoSunat,
      estadoTransferencia: t.estado,
      fechaEmision: g.fechaEmision,
      fechaBaja: datos.fecha,
      hoy: diaEnLima(ahora),
      motivo: datos.motivo,
    });
    await tx
      .update(guiaRemision)
      .set({
        estadoSunat: "de_baja",
        bajaFecha: datos.fecha,
        bajaMotivo: motivo,
        bajaPor: actor.id,
        bajaEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(guiaRemision.id, g.id));
    // El motivo es texto libre y puede nombrar al conductor: queda en la guía, no en la auditoría.
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "guia_remision",
      entidadId: g.id,
      antes: { estado: g.estadoSunat },
      despues: { estado: "de_baja", numero: numeroGuia(g), fecha: datos.fecha },
      ip: opciones.ip,
    });
    await actualizarDisponibilidadWeb(
      tx,
      lineas.map((l) => l.skuId),
      { ahora },
    );
  });
}

/** Anota la guía por evento hecha en SUNAT con la mercadería en camino (13.9). */
export async function registrarEventoGuia(
  actor: Actor,
  entrada: DatosEventoGuia,
  opciones: Opciones,
): Promise<void> {
  const datos = esquemaEventoGuia.parse(entrada);
  const ahora = opciones.ahora ?? new Date();
  const transferenciaId = await autorizarGuia(actor, "guias.registrar_sunat", datos.guiaId);
  const numero = limpiarTexto(datos.numero, 20).toUpperCase();
  const nota = limpiarTexto(datos.nota, 500);
  if (numero === "" || nota === "") {
    throw new ErrorDeNegocio(
      "GUIA_EVENTO_INCOMPLETO",
      "Escribe el número de la guía por evento y qué pasó.",
    );
  }
  await obtenerDb().transaction(async (tx) => {
    const { t } = await leerTransferencia(tx, transferenciaId);
    if (t.guiaRemisionId !== datos.guiaId) {
      throw new ErrorDeNegocio(
        "GUIA_SIN_VIAJAR",
        "La mercadería no salió con esta guía: la guía por evento es solo para lo que ya viaja.",
      );
    }
    const g = await bloquearGuia(tx, datos.guiaId);
    await tx
      .update(guiaRemision)
      .set({
        eventoNumero: numero,
        eventoNota: nota,
        eventoPor: actor.id,
        eventoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(guiaRemision.id, g.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "guia_remision",
      entidadId: g.id,
      antes: { evento: g.eventoNumero },
      despues: { evento: numero, numero: numeroGuia(g) },
      ip: opciones.ip,
    });
  });
}
