// Aprobaciones del POS (docs/modulos/pos.md, secciones 5 y 7): descuento sobre el tope y venta
// bajo costo. Con PIN en la caja nace `aprobada`; la remota nace `pendiente`, la responde el
// admin desde «Por aprobar» y vence a los 10 minutos. Las dos guardan la línea tal como se pidió
// (SKU, cantidad, precio, total y cliente): la venta solo la usa si la línea sigue igual.
// Se piden varias líneas a la vez (punto 32 de la revisión): un solo PIN, todo o nada. Las filas
// de una solicitud remota comparten caja, solicitante y fecha: así se agrupan en «Por aprobar»
// (punto 33).
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  aprobacion,
  caja,
  existencia,
  local,
  producto,
  sku,
  usuario,
  usuarioLocal,
} from "@aspire/db/schema";
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { obtenerActor } from "../acceso/servicio";
import { verificarPinAprobador } from "../acceso/servicio-pin";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { exigirCajaDelEquipo, type CajaDelEquipo } from "../caja/servicio-equipos";
import { aTexto, dividir, monto, multiplicar, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  aprobacionVale,
  estadoSolicitud,
  validarAprobadorBajoCosto,
  venceEnSolicitud,
  type EstadoSolicitud,
} from "./aprobaciones";
import { porcentajeDescuento, validarAprobadorDescuento } from "./descuentos";
import { desglosarTotal } from "./montos";
import {
  esquemaMontoVenta,
  esquemaMotivoDescuento,
  hayOtraEncargada,
  leerClienteParaVenta,
  leerPoliticaDescuento,
  leerPreciosVigentes,
  leerSkusParaVenta,
  leerTarifaBolsas,
  LIMITE_LINEAS_VENTA,
  prepararLineaConTotal,
  requisitosDeLinea,
  type LineaPreparada,
  type RequisitosLinea,
} from "./servicio-lineas";

export type TipoAprobacionLinea = "descuento_sobre_tope" | "venta_bajo_costo";

export const esquemaLineaAAprobar = z
  .object({
    skuId: z.uuid(),
    cantidad: z.number().int().positive().max(9999),
    /** Total final de la línea, con descuento e IGV. */
    total: esquemaMontoVenta,
    /** `null` = VARIOS. */
    clienteId: z.uuid().nullable(),
  })
  .extend(esquemaMotivoDescuento.shape);
export type LineaAAprobar = z.input<typeof esquemaLineaAAprobar>;

const esquemaLineasAAprobar = z
  .array(esquemaLineaAAprobar)
  .min(1, "Elige qué líneas aprobar.")
  .max(LIMITE_LINEAS_VENTA);

interface LineaAnalizada {
  linea: LineaPreparada;
  requisitos: RequisitosLinea;
  clienteIdAprobacion: string | null;
}

/**
 * Recalcula en el servidor las líneas pedidas y lo que necesita cada una (descuento, bajo
 * costo). Todas son del mismo carrito: mismo cliente y sin SKUs repetidos.
 */
async function analizarLineas(
  db: Ejecutor,
  equipo: CajaDelEquipo,
  solicitanteId: string,
  pedidas: readonly z.output<typeof esquemaLineaAAprobar>[],
  ahora: Date,
): Promise<LineaAnalizada[]> {
  const [primera] = pedidas;
  if (!primera) throw new Error("Sin líneas que analizar.");
  if (pedidas.some((p) => p.clienteId !== primera.clienteId)) {
    throw new ErrorDeNegocio("CLIENTE_DISTINTO", "Las líneas deben ser de la misma venta.");
  }
  const skuIds = pedidas.map((p) => p.skuId);
  if (new Set(skuIds).size !== skuIds.length) {
    throw new ErrorDeNegocio("LINEA_REPETIDA", "Un producto se repite en las líneas pedidas.");
  }
  const cliente = await leerClienteParaVenta(db, primera.clienteId);
  const [skus, precios, costos, politica, otraEncargada] = await Promise.all([
    leerSkusParaVenta(db, skuIds),
    leerPreciosVigentes(db, skuIds, cliente.listaPrecioId),
    db
      .select({ skuId: existencia.skuId, costoPromedio: existencia.costoPromedio })
      .from(existencia)
      .where(and(eq(existencia.almacenId, equipo.almacenId), inArray(existencia.skuId, skuIds))),
    leerPoliticaDescuento(db),
    hayOtraEncargada(db, equipo.localId, solicitanteId, ahora),
  ]);
  const tarifaIcbper = await leerTarifaBolsas(db, skus, ahora);
  const costoDe = new Map(costos.map((c) => [c.skuId, c.costoPromedio]));
  return pedidas.map((pedida) => {
    const linea = prepararLineaConTotal({
      skuId: pedida.skuId,
      cantidad: pedida.cantidad,
      total: pedida.total,
      motivo: pedida.motivo ?? null,
      motivoTexto: pedida.motivoTexto ?? null,
      skus,
      precios,
      listaClienteId: cliente.listaPrecioId,
      tarifaIcbper,
      fecha: ahora,
    });
    const requisitos = requisitosDeLinea(linea, {
      politica,
      hayOtraEncargada: otraEncargada,
      costoPromedio: costoDe.get(pedida.skuId) ?? null,
    });
    return { linea, requisitos, clienteIdAprobacion: cliente.idAprobacion };
  });
}

function necesitaAlgo(r: RequisitosLinea): boolean {
  return r.descuento !== "ninguna" || r.bajoCosto;
}

/** Las líneas que necesitan aprobación; si ninguna, `APROBACION_INNECESARIA`. */
function soloLasQueNecesitan(analizadas: readonly LineaAnalizada[]): LineaAnalizada[] {
  const necesitan = analizadas.filter((a) => necesitaAlgo(a.requisitos));
  if (necesitan.length === 0) {
    throw new ErrorDeNegocio("APROBACION_INNECESARIA", "Estas líneas no necesitan aprobación.");
  }
  return necesitan;
}

function tiposDe(r: RequisitosLinea): TipoAprobacionLinea[] {
  const tipos: TipoAprobacionLinea[] = [];
  if (r.descuento !== "ninguna") tipos.push("descuento_sobre_tope");
  if (r.bajoCosto) tipos.push("venta_bajo_costo");
  return tipos;
}

function filaDeAprobacion(
  tipo: TipoAprobacionLinea,
  analizada: LineaAnalizada,
  comun: { cajaId: string; solicitadoPor: string },
) {
  return {
    tipo,
    cajaId: comun.cajaId,
    solicitadoPor: comun.solicitadoPor,
    motivo: motivoDeDescuento(analizada.linea),
    skuId: analizada.linea.skuId,
    cantidad: analizada.linea.cantidad,
    precioUnitario: analizada.linea.precioUnitario,
    totalLinea: analizada.linea.total,
    clienteId: analizada.clienteIdAprobacion,
  };
}

function motivoDeDescuento(linea: LineaPreparada): string | null {
  if (!linea.motivo) return null;
  return linea.motivoTexto ? `${linea.motivo}: ${linea.motivoTexto}` : linea.motivo;
}

/** Lo que la caja necesita saber de lo que pidió, por línea. */
export interface AprobacionesDeLinea {
  skuId: string;
  /** El total de la línea que se aprobó (o pidió): la aprobación vale solo con ese total. */
  total: string;
  aprobacionIds: string[];
  requisitos: RequisitosLinea;
}

export interface AprobacionesPedidas {
  /** Solo las líneas que necesitaban aprobación. */
  lineas: AprobacionesDeLinea[];
  /** Todas las filas creadas. */
  aprobacionIds: string[];
}

/** Inserta una fila por cada cosa que necesita cada línea y devuelve sus ids por línea. */
async function insertarAprobaciones(
  tx: Ejecutor,
  analizadas: readonly LineaAnalizada[],
  tiposDeLinea: (r: RequisitosLinea) => TipoAprobacionLinea[],
  valores: (tipo: TipoAprobacionLinea, a: LineaAnalizada) => typeof aprobacion.$inferInsert,
): Promise<AprobacionesPedidas> {
  const pares = analizadas.flatMap((a) => tiposDeLinea(a.requisitos).map((tipo) => ({ a, tipo })));
  const filas = await tx
    .insert(aprobacion)
    .values(pares.map(({ a, tipo }) => valores(tipo, a)))
    .returning({ id: aprobacion.id, tipo: aprobacion.tipo, skuId: aprobacion.skuId });
  const lineas = analizadas.map((a) => ({
    skuId: a.linea.skuId,
    total: a.linea.total,
    aprobacionIds: filas.filter((f) => f.skuId === a.linea.skuId).map((f) => f.id),
    requisitos: a.requisitos,
  }));
  return { lineas, aprobacionIds: filas.map((f) => f.id) };
}

const esquemaConPin = z.object({
  aprobadorId: z.uuid(),
  pin: z.string().max(20),
  lineas: esquemaLineasAAprobar,
});

/**
 * Aprobación con PIN en la caja: quien aprueba escribe su PIN sin cerrar la sesión de quien
 * vende. Crea una fila `aprobada` por cada cosa que cada línea necesita (descuento, bajo costo);
 * quien aprueba debe poder aprobarlas todas. El PIN se verifica una vez, en su propia
 * transacción; las líneas que no necesitan nada se ignoran.
 */
export async function aprobarConPin(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
  datos: z.input<typeof esquemaConPin>,
  ip: string | null,
): Promise<AprobacionesPedidas> {
  const entrada = esquemaConPin.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId, ahora });
  const analizadas = soloLasQueNecesitan(
    await analizarLineas(db, equipo, solicitante.id, entrada.lineas, ahora),
  );

  // Primero se revisa que pueda aprobar (sin gastar intentos del PIN); luego el PIN.
  const candidato = await obtenerActor(entrada.aprobadorId);
  if (!candidato) throw new ErrorDeNegocio("APROBADOR_NO_EXISTE", "Ese usuario no existe.");
  const requiereDescuento = analizadas.some((a) => a.requisitos.descuento === "admin")
    ? ("admin" as const)
    : analizadas.some((a) => a.requisitos.descuento === "encargada")
      ? ("encargada" as const)
      : null;
  const requiereBajoCosto = analizadas.some((a) => a.requisitos.bajoCosto);
  const validar = (aprobador: Actor) => {
    const comun = { aprobador, solicitanteId: solicitante.id, localId: equipo.localId, ahora };
    if (requiereDescuento) validarAprobadorDescuento({ ...comun, requerida: requiereDescuento });
    if (requiereBajoCosto) validarAprobadorBajoCosto(comun);
  };
  validar(candidato);
  const aprobador = await verificarPinAprobador({
    aprobadorId: candidato.id,
    solicitanteId: solicitante.id,
    ambito: { cajaId: equipo.cajaId, localId: equipo.localId },
    pin: entrada.pin,
    ip,
    ahora,
  });
  validar(aprobador);

  return db.transaction(async (tx) => {
    const comun = { cajaId: equipo.cajaId, solicitadoPor: solicitante.id };
    const resultado = await insertarAprobaciones(tx, analizadas, tiposDe, (tipo, a) => ({
      ...filaDeAprobacion(tipo, a, comun),
      estado: "aprobada" as const,
      canal: "pin" as const,
      aprobadoPor: aprobador.id,
      respondidaEn: ahora,
      fecha: ahora,
    }));
    for (const id of resultado.aprobacionIds) {
      await registrarAuditoria(tx, {
        usuarioId: aprobador.id,
        accion: "aprobar",
        entidad: "aprobacion",
        entidadId: id,
        despues: { canal: "pin", solicitadoPor: solicitante.id, cajaId: equipo.cajaId },
        ip,
      });
    }
    return resultado;
  });
}

/**
 * Solicitud remota al admin (desde su celular, en «Por aprobar»): sirve cuando alguna línea
 * necesita al admin (venta bajo costo, o descuento sobre el 15 % o sin otra encargada). Si se
 * pide, el admin aprueba todo lo que esas líneas necesitan, también un descuento que hubiera
 * podido aprobar una encargada. Lo que solo necesita a una encargada se hace con su PIN.
 */
export async function solicitarAprobacion(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
  datos: readonly LineaAAprobar[],
  ip: string | null,
): Promise<AprobacionesPedidas> {
  const pedidas = esquemaLineasAAprobar.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId, ahora });
  const analizadas = soloLasQueNecesitan(
    await analizarLineas(db, equipo, solicitante.id, pedidas, ahora),
  );
  const necesitaAdmin = analizadas.some(
    (a) => a.requisitos.bajoCosto || a.requisitos.descuento === "admin",
  );
  if (!necesitaAdmin) {
    throw new ErrorDeNegocio(
      "APROBACION_CON_PIN",
      "Este descuento lo aprueba una encargada de la tienda con su PIN.",
    );
  }

  return db.transaction(async (tx) => {
    const comun = { cajaId: equipo.cajaId, solicitadoPor: solicitante.id };
    const venceEn = venceEnSolicitud(ahora);
    const resultado = await insertarAprobaciones(tx, analizadas, tiposDe, (tipo, a) => ({
      ...filaDeAprobacion(tipo, a, comun),
      estado: "pendiente" as const,
      canal: "remota" as const,
      venceEn,
      // La misma fecha en todas las filas: así se agrupan en «Por aprobar».
      fecha: ahora,
    }));
    for (const id of resultado.aprobacionIds) {
      await registrarAuditoria(tx, {
        usuarioId: solicitante.id,
        accion: "crear",
        entidad: "aprobacion",
        entidadId: id,
        despues: { canal: "remota", cajaId: equipo.cajaId },
        ip,
      });
    }
    return resultado;
  });
}

export interface Aprobador {
  id: string;
  nombre: string;
  rol: "admin" | "encargada";
}

/**
 * Quiénes pueden aprobar con su PIN en la caja del equipo (punto 34): las encargadas de la
 * tienda y los admins, activos, vigentes y con PIN, sin quien vende. Solo nombres: si alguien
 * no alcanza para lo pedido (una encargada para un descuento del admin), lo dice al aprobar.
 */
export async function listarAprobadores(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
): Promise<Aprobador[]> {
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId, ahora });
  const deLaTienda = db
    .select({ id: usuarioLocal.usuarioId })
    .from(usuarioLocal)
    .where(eq(usuarioLocal.localId, equipo.localId));
  const filas = await db
    .select({ id: usuario.id, nombre: usuario.name, rol: usuario.rol })
    .from(usuario)
    .where(
      and(
        eq(usuario.activo, true),
        isNotNull(usuario.pinAprobacionHash),
        ne(usuario.id, solicitante.id),
        or(isNull(usuario.vigenteHasta), gte(usuario.vigenteHasta, diaEnLima(ahora))),
        or(
          eq(usuario.rol, "admin"),
          and(eq(usuario.rol, "encargada"), inArray(usuario.id, deLaTienda)),
        ),
      ),
    )
    .orderBy(asc(usuario.name));
  // Primero las encargadas de la tienda: son las que aprueban en el día a día.
  return filas
    .map((f) => ({ id: f.id, nombre: f.nombre, rol: f.rol as Aprobador["rol"] }))
    .sort((a, b) => (a.rol === b.rol ? 0 : a.rol === "encargada" ? -1 : 1));
}

/** Pasa a `vencida` las solicitudes remotas cuyo plazo ya pasó. */
async function marcarVencidas(db: Ejecutor, ahora: Date): Promise<void> {
  await db
    .update(aprobacion)
    .set({ estado: "vencida", updatedAt: ahora })
    .where(and(eq(aprobacion.estado, "pendiente"), lte(aprobacion.venceEn, ahora)));
}

/** Hasta dos filas por línea (descuento y bajo costo). */
const esquemaIds = z
  .array(z.uuid())
  .min(1)
  .max(2 * LIMITE_LINEAS_VENTA);

export interface EstadoAprobacion {
  id: string;
  tipo: string;
  estado: EstadoSolicitud;
  /** Motivo del rechazo, si lo hubo. */
  motivo: string | null;
  /** Hasta cuándo espera la solicitud remota. */
  venceEn: Date | null;
}

/** La caja consulta cada pocos segundos el estado de lo que pidió. */
export async function consultarSolicitudes(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
  ids: readonly string[],
): Promise<EstadoAprobacion[]> {
  const lista = esquemaIds.parse(ids);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId, ahora });
  await marcarVencidas(db, ahora);
  const filas = await db
    .select({
      id: aprobacion.id,
      tipo: aprobacion.tipo,
      estado: aprobacion.estado,
      venceEn: aprobacion.venceEn,
      motivo: aprobacion.motivo,
    })
    .from(aprobacion)
    .where(
      and(
        inArray(aprobacion.id, lista),
        eq(aprobacion.cajaId, equipo.cajaId),
        eq(aprobacion.solicitadoPor, solicitante.id),
      ),
    );
  return filas.map((f) => ({
    id: f.id,
    tipo: f.tipo,
    estado: f.venceEn ? estadoSolicitud({ estado: f.estado, venceEn: f.venceEn }, ahora) : f.estado,
    motivo: f.estado === "rechazada" ? f.motivo : null,
    venceEn: f.venceEn,
  }));
}

/** Al cancelar la venta (o cambiar la línea), las solicitudes sin respuesta quedan vencidas. */
export async function cancelarSolicitudes(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
  ids: readonly string[],
): Promise<void> {
  const lista = esquemaIds.parse(ids);
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId });
  await db
    .update(aprobacion)
    .set({ estado: "vencida", updatedAt: new Date() })
    .where(
      and(
        inArray(aprobacion.id, lista),
        eq(aprobacion.cajaId, equipo.cajaId),
        eq(aprobacion.solicitadoPor, solicitante.id),
        eq(aprobacion.estado, "pendiente"),
      ),
    );
}

/** Una línea de una solicitud en «Por aprobar» (con costo: lo ve el admin). */
export interface LineaPorAprobarVista {
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidad: number;
  /** Por unidad, antes del descuento, con IGV. */
  precioUnitario: string;
  /** Lo que pide la caja para la línea, con descuento e IGV. */
  totalLinea: string;
  descuento: string;
  /** Porcentaje real del descuento sobre el bruto, con 2 decimales. */
  porcentajeDescuento: string;
  /** Sin IGV. */
  valorUnitario: string;
  /** Sin IGV; `null` si el SKU no tiene costo en la tienda. */
  costoUnitario: string | null;
  /** Base de la línea − costo total; `null` sin costo. */
  margen: string | null;
  /** Qué se pide para esta línea: descuento, bajo costo o los dos. */
  tipos: TipoAprobacionLinea[];
  motivo: string | null;
}

/** Una solicitud de la caja: las filas que se pidieron juntas (punto 33). */
export interface SolicitudPorAprobar {
  /** Todas las filas de `aprobacion` de la solicitud (se responden juntas). */
  ids: string[];
  fecha: Date;
  venceEn: Date;
  local: string;
  caja: string;
  solicitante: string;
  lineas: LineaPorAprobarVista[];
  /** Suma de las líneas pedidas. */
  total: string;
}

/** «Por aprobar» (admin, usable en celular): las solicitudes remotas que esperan respuesta. */
export async function listarPorAprobar(actor: Actor): Promise<SolicitudPorAprobar[]> {
  autorizar(actor, "ventas.aprobar_bajo_costo");
  autorizar(actor, "costos.ver");
  const ahora = new Date();
  const db = obtenerDb();
  await marcarVencidas(db, ahora);
  const filas = await db
    .select({
      id: aprobacion.id,
      tipo: aprobacion.tipo,
      fecha: aprobacion.fecha,
      venceEn: aprobacion.venceEn,
      cajaId: aprobacion.cajaId,
      solicitadoPor: aprobacion.solicitadoPor,
      local: local.nombre,
      localId: local.id,
      caja: caja.nombre,
      solicitante: usuario.name,
      skuId: aprobacion.skuId,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      afectacionIgv: producto.afectacionIgv,
      cantidad: aprobacion.cantidad,
      precioUnitario: aprobacion.precioUnitario,
      totalLinea: aprobacion.totalLinea,
      motivo: aprobacion.motivo,
    })
    .from(aprobacion)
    .innerJoin(caja, eq(caja.id, aprobacion.cajaId))
    .innerJoin(local, eq(local.id, caja.localId))
    .innerJoin(usuario, eq(usuario.id, aprobacion.solicitadoPor))
    .innerJoin(sku, eq(sku.id, aprobacion.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(
      and(
        eq(aprobacion.estado, "pendiente"),
        eq(aprobacion.canal, "remota"),
        gt(aprobacion.venceEn, ahora),
      ),
    )
    .orderBy(asc(aprobacion.fecha), asc(aprobacion.id));
  if (filas.length === 0) return [];

  // El costo en el almacén normal de la tienda de cada caja, en una sola consulta.
  const costos = await db
    .select({
      skuId: existencia.skuId,
      localId: almacen.localId,
      costoPromedio: existencia.costoPromedio,
    })
    .from(existencia)
    .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
    .where(
      and(
        inArray(existencia.skuId, [...new Set(filas.flatMap((f) => (f.skuId ? [f.skuId] : [])))]),
        inArray(almacen.localId, [...new Set(filas.map((f) => f.localId))]),
        eq(almacen.tipo, "normal"),
      ),
    );
  const costoDe = new Map(costos.map((c) => [`${c.localId}|${c.skuId}`, c.costoPromedio]));

  const solicitudes = new Map<string, SolicitudPorAprobar>();
  for (const f of filas) {
    if (!f.venceEn || !f.skuId || !f.cantidad || !f.precioUnitario || !f.totalLinea) continue;
    const clave = `${f.cajaId ?? ""}|${f.solicitadoPor}|${f.fecha.toISOString()}`;
    let solicitud = solicitudes.get(clave);
    if (!solicitud) {
      solicitud = {
        ids: [],
        fecha: f.fecha,
        venceEn: f.venceEn,
        local: f.local,
        caja: f.caja,
        solicitante: f.solicitante,
        lineas: [],
        total: "0.00",
      };
      solicitudes.set(clave, solicitud);
    }
    solicitud.ids.push(f.id);
    const tipo = f.tipo as TipoAprobacionLinea;
    const existente = solicitud.lineas.find((l) => l.skuId === f.skuId);
    if (existente) {
      // La misma línea pide descuento y bajo costo: dos filas, una sola línea en pantalla.
      if (!existente.tipos.includes(tipo)) existente.tipos.push(tipo);
      continue;
    }
    const cantidad = monto(String(f.cantidad));
    const bruto = aTexto(multiplicar(monto(f.precioUnitario), cantidad));
    const descuento = aTexto(restar(monto(bruto), monto(f.totalLinea)));
    const { base, baseExacta } = desglosarTotal(monto(f.totalLinea), f.afectacionIgv);
    const costoUnitario = costoDe.get(`${f.localId}|${f.skuId}`) ?? null;
    solicitud.lineas.push({
      skuId: f.skuId,
      codigoSku: f.codigoSku,
      producto: f.producto,
      cantidad: f.cantidad,
      precioUnitario: f.precioUnitario,
      totalLinea: f.totalLinea,
      descuento,
      porcentajeDescuento: porcentajeDescuento(bruto, descuento),
      valorUnitario: aTexto(dividir(baseExacta, cantidad), 6),
      costoUnitario,
      margen:
        costoUnitario === null
          ? null
          : aTexto(restar(base, multiplicar(monto(costoUnitario), cantidad))),
      tipos: [tipo],
      motivo: f.motivo,
    });
    solicitud.total = aTexto(sumar(monto(solicitud.total), monto(f.totalLinea)));
  }
  return [...solicitudes.values()];
}

const esquemaRespuesta = z
  .object({
    aprobar: z.boolean(),
    motivo: z.string().trim().max(300).nullish(),
  })
  .refine((r) => r.aprobar || !!r.motivo, {
    message: "Escribe el motivo del rechazo.",
    path: ["motivo"],
  });

/**
 * El admin aprueba o rechaza (con motivo) una solicitud remota que sigue pendiente: todas sus
 * filas a la vez (punto 33). Si alguna ya venció o se respondió, no cambia ninguna.
 */
export async function responderAprobacion(
  actor: Actor,
  aprobacionIds: readonly string[],
  datos: z.input<typeof esquemaRespuesta>,
  ip: string | null,
): Promise<void> {
  const ids = esquemaIds.parse(aprobacionIds);
  const respuesta = esquemaRespuesta.parse(datos);
  const ahora = new Date();
  await obtenerDb().transaction(async (tx) => {
    // Drizzle califica `FOR UPDATE OF` con el esquema y PostgreSQL no lo acepta: primero se
    // bloquean las filas (siempre en el mismo orden) y luego se lee la tienda de la caja.
    const filas = await tx
      .select({
        id: aprobacion.id,
        tipo: aprobacion.tipo,
        estado: aprobacion.estado,
        canal: aprobacion.canal,
        venceEn: aprobacion.venceEn,
        solicitadoPor: aprobacion.solicitadoPor,
        motivo: aprobacion.motivo,
        cajaId: aprobacion.cajaId,
      })
      .from(aprobacion)
      .where(inArray(aprobacion.id, ids))
      .orderBy(asc(aprobacion.id))
      .for("update");
    const [primera] = filas;
    if (
      !primera ||
      filas.length !== new Set(ids).size ||
      filas.some(
        (f) =>
          f.canal !== "remota" ||
          !f.venceEn ||
          !f.cajaId ||
          f.cajaId !== primera.cajaId ||
          f.solicitadoPor !== primera.solicitadoPor,
      )
    ) {
      throw new ErrorDeNegocio("SOLICITUD_NO_EXISTE", "Esa solicitud no existe.");
    }
    const [cajaFila] = await tx
      .select({ localId: caja.localId })
      .from(caja)
      .where(eq(caja.id, primera.cajaId ?? ""));
    if (!cajaFila) throw new Error("La solicitud apunta a una caja inexistente.");
    for (const f of filas) {
      const estado = estadoSolicitud({ estado: f.estado, venceEn: f.venceEn ?? ahora }, ahora);
      if (estado === "vencida") {
        throw new ErrorDeNegocio(
          "SOLICITUD_VENCIDA",
          "La solicitud venció: la caja debe pedirla de nuevo.",
        );
      }
      if (estado !== "pendiente") {
        throw new ErrorDeNegocio("SOLICITUD_RESPONDIDA", "Esa solicitud ya fue respondida.");
      }
      const comun = {
        aprobador: actor,
        solicitanteId: f.solicitadoPor,
        localId: cajaFila.localId,
        ahora,
      };
      if (f.tipo === "venta_bajo_costo") validarAprobadorBajoCosto(comun);
      else validarAprobadorDescuento({ ...comun, requerida: "admin" });
    }

    for (const f of filas) {
      await tx
        .update(aprobacion)
        .set({
          estado: respuesta.aprobar ? "aprobada" : "rechazada",
          aprobadoPor: actor.id,
          respondidaEn: ahora,
          // Al rechazar, el motivo es el del rechazo (lo ve la caja).
          motivo: respuesta.aprobar ? f.motivo : (respuesta.motivo ?? null),
          updatedAt: ahora,
        })
        .where(eq(aprobacion.id, f.id));
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: respuesta.aprobar ? "aprobar" : "rechazar",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: { tipo: f.tipo, canal: "remota", motivo: respuesta.motivo ?? null },
        ip,
      });
    }
  });
}

/** Una aprobación lista para usarse en la venta, bloqueada hasta el fin de la transacción. */
export interface AprobacionUsable {
  id: string;
  tipo: string;
  aprobadoPor: string;
  rolAprobador: string;
  skuId: string;
  cantidad: number;
  totalLinea: string;
  clienteId: string | null;
}

/**
 * Lee y bloquea las aprobaciones que manda la caja: deben ser de esta caja, pedidas por quien
 * cobra, aprobadas y sin usar en otra venta. Las que no cumplen se ignoran (la venta pedirá
 * la aprobación que falte).
 */
export async function leerAprobacionesUsables(
  db: Ejecutor,
  datos: { ids: readonly string[]; cajaId: string; solicitanteId: string },
): Promise<AprobacionUsable[]> {
  if (datos.ids.length === 0) return [];
  const filas = await db
    .select({
      id: aprobacion.id,
      tipo: aprobacion.tipo,
      aprobadoPor: aprobacion.aprobadoPor,
      skuId: aprobacion.skuId,
      cantidad: aprobacion.cantidad,
      totalLinea: aprobacion.totalLinea,
      clienteId: aprobacion.clienteId,
    })
    .from(aprobacion)
    .where(
      and(
        inArray(aprobacion.id, [...datos.ids]),
        eq(aprobacion.cajaId, datos.cajaId),
        eq(aprobacion.solicitadoPor, datos.solicitanteId),
        eq(aprobacion.estado, "aprobada"),
        isNull(aprobacion.ventaId),
      ),
    )
    .orderBy(asc(aprobacion.id))
    .for("update");
  const aprobadores = filas.flatMap((f) => (f.aprobadoPor ? [f.aprobadoPor] : []));
  const roles = new Map(
    aprobadores.length === 0
      ? []
      : (
          await db
            .select({ id: usuario.id, rol: usuario.rol })
            .from(usuario)
            .where(inArray(usuario.id, aprobadores))
        ).map((u) => [u.id, u.rol]),
  );
  return filas.flatMap((f) =>
    f.aprobadoPor && f.skuId && f.cantidad && f.totalLinea
      ? [
          {
            id: f.id,
            tipo: f.tipo,
            aprobadoPor: f.aprobadoPor,
            rolAprobador: roles.get(f.aprobadoPor) ?? "",
            skuId: f.skuId,
            cantidad: f.cantidad,
            totalLinea: f.totalLinea,
            clienteId: f.clienteId,
          },
        ]
      : [],
  );
}

/**
 * La aprobación que sirve para lo que la línea necesita ahora, o `undefined`. Además de que la
 * línea siga igual, quien aprobó debe alcanzar: un descuento que hoy pide admin no lo cubre
 * una encargada.
 */
export function buscarAprobacion(
  usables: readonly AprobacionUsable[],
  tipo: TipoAprobacionLinea,
  linea: { skuId: string; cantidad: number; total: string; clienteId: string | null },
  requiereAdmin: boolean,
  ahora: Date,
): AprobacionUsable | undefined {
  return usables.find(
    (a) =>
      a.tipo === tipo &&
      (!requiereAdmin || a.rolAprobador === "admin") &&
      aprobacionVale(
        {
          estado: "aprobada",
          venceEn: ahora,
          linea: {
            skuId: a.skuId,
            cantidad: a.cantidad,
            total: a.totalLinea,
            clienteId: a.clienteId,
          },
        },
        linea,
        ahora,
      ),
  );
}
