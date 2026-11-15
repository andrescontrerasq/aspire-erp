// Aprobaciones del POS (docs/modulos/pos.md, secciones 5 y 7): descuento sobre el tope y venta
// bajo costo. Con PIN en la caja nace `aprobada`; la remota nace `pendiente`, la responde el
// admin desde «Por aprobar» y vence a los 10 minutos. Las dos guardan la línea tal como se pidió
// (SKU, cantidad, precio, total y cliente): la venta solo la usa si la línea sigue igual.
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
} from "@aspire/db/schema";
import { and, asc, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { obtenerActor } from "../acceso/servicio";
import { verificarPinAprobador } from "../acceso/servicio-pin";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { exigirCajaDelEquipo, type CajaDelEquipo } from "../caja/servicio-equipos";
import { aTexto, dividir, monto, multiplicar, restar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  aprobacionVale,
  estadoSolicitud,
  validarAprobadorBajoCosto,
  venceEnSolicitud,
  type EstadoSolicitud,
} from "./aprobaciones";
import { validarAprobadorDescuento } from "./descuentos";
import { desglosarTotal } from "./montos";
import {
  esquemaMontoVenta,
  esquemaMotivoDescuento,
  hayOtraEncargada,
  leerClienteParaVenta,
  leerPoliticaDescuento,
  leerPreciosVigentes,
  leerSkusParaVenta,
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

interface LineaAnalizada {
  linea: LineaPreparada;
  requisitos: RequisitosLinea;
  clienteIdAprobacion: string | null;
}

/** Recalcula en el servidor la línea pedida y lo que necesita (descuento, bajo costo). */
async function analizarLinea(
  db: Ejecutor,
  equipo: CajaDelEquipo,
  solicitanteId: string,
  pedida: z.output<typeof esquemaLineaAAprobar>,
  ahora: Date,
): Promise<LineaAnalizada> {
  const cliente = await leerClienteParaVenta(db, pedida.clienteId);
  const skus = await leerSkusParaVenta(db, [pedida.skuId]);
  const precios = await leerPreciosVigentes(db, [pedida.skuId], cliente.listaPrecioId);
  const linea = prepararLineaConTotal({
    skuId: pedida.skuId,
    cantidad: pedida.cantidad,
    total: pedida.total,
    motivo: pedida.motivo ?? null,
    motivoTexto: pedida.motivoTexto ?? null,
    skus,
    precios,
    listaClienteId: cliente.listaPrecioId,
    fecha: ahora,
  });
  const [stock] = await db
    .select({ costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.almacenId, equipo.almacenId), eq(existencia.skuId, pedida.skuId)));
  const requisitos = requisitosDeLinea(linea, {
    politica: await leerPoliticaDescuento(db),
    hayOtraEncargada: await hayOtraEncargada(db, equipo.localId, solicitanteId, ahora),
    costoPromedio: stock?.costoPromedio ?? null,
  });
  return { linea, requisitos, clienteIdAprobacion: cliente.idAprobacion };
}

function filaDeAprobacion(
  tipo: TipoAprobacionLinea,
  analizada: LineaAnalizada,
  comun: { cajaId: string; solicitadoPor: string; motivo: string | null },
) {
  return {
    tipo,
    cajaId: comun.cajaId,
    solicitadoPor: comun.solicitadoPor,
    motivo: comun.motivo,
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

/** Lo que la caja necesita saber de lo que pidió. */
export interface AprobacionesDeLinea {
  aprobacionIds: string[];
  requisitos: RequisitosLinea;
}

const esquemaConPin = z.object({
  aprobadorId: z.uuid(),
  pin: z.string().max(20),
  linea: esquemaLineaAAprobar,
});

/**
 * Aprobación con PIN en la caja: quien aprueba escribe su PIN sin cerrar la sesión de quien
 * vende. Crea una fila `aprobada` por cada cosa que la línea necesita (descuento, bajo costo);
 * quien aprueba debe poder aprobarlas todas. El PIN se verifica en su propia transacción.
 */
export async function aprobarConPin(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
  datos: z.input<typeof esquemaConPin>,
  ip: string | null,
): Promise<AprobacionesDeLinea> {
  const entrada = esquemaConPin.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId, ahora });
  const analizada = await analizarLinea(db, equipo, solicitante.id, entrada.linea, ahora);
  const { requisitos } = analizada;
  if (requisitos.descuento === "ninguna" && !requisitos.bajoCosto) {
    throw new ErrorDeNegocio("APROBACION_INNECESARIA", "Esta línea no necesita aprobación.");
  }

  // Primero se revisa que pueda aprobar (sin gastar intentos del PIN); luego el PIN.
  const candidato = await obtenerActor(entrada.aprobadorId);
  if (!candidato) throw new ErrorDeNegocio("APROBADOR_NO_EXISTE", "Ese usuario no existe.");
  const validar = (aprobador: Actor) => {
    const comun = { aprobador, solicitanteId: solicitante.id, localId: equipo.localId, ahora };
    if (requisitos.descuento !== "ninguna") {
      validarAprobadorDescuento({ ...comun, requerida: requisitos.descuento });
    }
    if (requisitos.bajoCosto) validarAprobadorBajoCosto(comun);
  };
  validar(candidato);
  const aprobador = await verificarPinAprobador({
    aprobadorId: candidato.id,
    pin: entrada.pin,
    ip,
    ahora,
  });
  validar(aprobador);

  return db.transaction(async (tx) => {
    const comun = {
      cajaId: equipo.cajaId,
      solicitadoPor: solicitante.id,
      motivo: motivoDeDescuento(analizada.linea),
    };
    const tipos: TipoAprobacionLinea[] = [];
    if (requisitos.descuento !== "ninguna") tipos.push("descuento_sobre_tope");
    if (requisitos.bajoCosto) tipos.push("venta_bajo_costo");
    const filas = await tx
      .insert(aprobacion)
      .values(
        tipos.map((tipo) => ({
          ...filaDeAprobacion(tipo, analizada, comun),
          estado: "aprobada" as const,
          canal: "pin" as const,
          aprobadoPor: aprobador.id,
          respondidaEn: ahora,
          fecha: ahora,
        })),
      )
      .returning({ id: aprobacion.id, tipo: aprobacion.tipo });
    for (const f of filas) {
      await registrarAuditoria(tx, {
        usuarioId: aprobador.id,
        accion: "aprobar",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: {
          tipo: f.tipo,
          canal: "pin",
          solicitadoPor: solicitante.id,
          cajaId: equipo.cajaId,
        },
        ip,
      });
    }
    return { aprobacionIds: filas.map((f) => f.id), requisitos };
  });
}

/**
 * Solicitud remota al admin (desde su celular, en «Por aprobar»): venta bajo costo o descuento
 * que solo puede aprobar el admin. Lo que aprueba una encargada se hace con su PIN.
 */
export async function solicitarAprobacion(
  solicitante: Actor,
  tokenEquipo: string | null | undefined,
  datos: LineaAAprobar,
  ip: string | null,
): Promise<AprobacionesDeLinea> {
  const pedida = esquemaLineaAAprobar.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(solicitante, "ventas.vender", { localId: equipo.localId, ahora });
  const analizada = await analizarLinea(db, equipo, solicitante.id, pedida, ahora);
  const { requisitos } = analizada;
  if (requisitos.descuento === "ninguna" && !requisitos.bajoCosto) {
    throw new ErrorDeNegocio("APROBACION_INNECESARIA", "Esta línea no necesita aprobación.");
  }
  if (requisitos.descuento === "encargada") {
    throw new ErrorDeNegocio(
      "APROBACION_CON_PIN",
      "Este descuento lo aprueba una encargada de la tienda con su PIN.",
    );
  }

  return db.transaction(async (tx) => {
    const comun = {
      cajaId: equipo.cajaId,
      solicitadoPor: solicitante.id,
      motivo: motivoDeDescuento(analizada.linea),
    };
    const tipos: TipoAprobacionLinea[] = [];
    if (requisitos.descuento === "admin") tipos.push("descuento_sobre_tope");
    if (requisitos.bajoCosto) tipos.push("venta_bajo_costo");
    const filas = await tx
      .insert(aprobacion)
      .values(
        tipos.map((tipo) => ({
          ...filaDeAprobacion(tipo, analizada, comun),
          estado: "pendiente" as const,
          canal: "remota" as const,
          venceEn: venceEnSolicitud(ahora),
          fecha: ahora,
        })),
      )
      .returning({ id: aprobacion.id, tipo: aprobacion.tipo });
    for (const f of filas) {
      await registrarAuditoria(tx, {
        usuarioId: solicitante.id,
        accion: "crear",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: { tipo: f.tipo, canal: "remota", cajaId: equipo.cajaId },
        ip,
      });
    }
    return { aprobacionIds: filas.map((f) => f.id), requisitos };
  });
}

/** Pasa a `vencida` las solicitudes remotas cuyo plazo ya pasó. */
async function marcarVencidas(db: Ejecutor, ahora: Date): Promise<void> {
  await db
    .update(aprobacion)
    .set({ estado: "vencida", updatedAt: ahora })
    .where(and(eq(aprobacion.estado, "pendiente"), lte(aprobacion.venceEn, ahora)));
}

const esquemaIds = z.array(z.uuid()).min(1).max(20);

export interface EstadoAprobacion {
  id: string;
  tipo: string;
  estado: EstadoSolicitud;
  /** Motivo del rechazo, si lo hubo. */
  motivo: string | null;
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

export interface SolicitudPorAprobar {
  id: string;
  tipo: string;
  fecha: Date;
  venceEn: Date;
  local: string;
  caja: string;
  solicitante: string;
  codigoSku: string;
  producto: string;
  cantidad: number;
  /** Con IGV. */
  precioUnitario: string;
  totalLinea: string;
  /** Sin IGV. */
  valorUnitario: string;
  /** Sin IGV; `null` si el SKU no tiene costo en la tienda. */
  costoUnitario: string | null;
  /** Base de la línea − costo total; `null` sin costo. */
  margen: string | null;
  motivo: string | null;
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
    .orderBy(asc(aprobacion.fecha));

  const resultado: SolicitudPorAprobar[] = [];
  for (const f of filas) {
    if (!f.venceEn || !f.skuId || !f.cantidad || !f.precioUnitario || !f.totalLinea) continue;
    // El costo en el almacén de la tienda de la caja.
    const [costo] = await db
      .select({ costoPromedio: existencia.costoPromedio })
      .from(existencia)
      .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
      .where(
        and(
          eq(existencia.skuId, f.skuId),
          eq(almacen.localId, f.localId),
          eq(almacen.tipo, "normal"),
        ),
      );
    const { base, baseExacta } = desglosarTotal(monto(f.totalLinea), f.afectacionIgv);
    const valorUnitario = aTexto(dividir(baseExacta, monto(String(f.cantidad))), 6);
    const costoUnitario = costo?.costoPromedio ?? null;
    resultado.push({
      id: f.id,
      tipo: f.tipo,
      fecha: f.fecha,
      venceEn: f.venceEn,
      local: f.local,
      caja: f.caja,
      solicitante: f.solicitante,
      codigoSku: f.codigoSku,
      producto: f.producto,
      cantidad: f.cantidad,
      precioUnitario: f.precioUnitario,
      totalLinea: f.totalLinea,
      valorUnitario,
      costoUnitario,
      margen:
        costoUnitario === null
          ? null
          : aTexto(restar(base, multiplicar(monto(costoUnitario), monto(String(f.cantidad))))),
      motivo: f.motivo,
    });
  }
  return resultado;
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

/** El admin aprueba o rechaza (con motivo) una solicitud remota que sigue pendiente. */
export async function responderAprobacion(
  actor: Actor,
  aprobacionId: string,
  datos: z.input<typeof esquemaRespuesta>,
  ip: string | null,
): Promise<void> {
  const id = z.uuid().parse(aprobacionId);
  const respuesta = esquemaRespuesta.parse(datos);
  const ahora = new Date();
  await obtenerDb().transaction(async (tx) => {
    // Drizzle califica `FOR UPDATE OF` con el esquema y PostgreSQL no lo acepta: primero se
    // bloquea la fila y luego se lee la tienda de la caja.
    const [fila] = await tx
      .select({
        tipo: aprobacion.tipo,
        estado: aprobacion.estado,
        canal: aprobacion.canal,
        venceEn: aprobacion.venceEn,
        solicitadoPor: aprobacion.solicitadoPor,
        motivo: aprobacion.motivo,
        cajaId: aprobacion.cajaId,
      })
      .from(aprobacion)
      .where(eq(aprobacion.id, id))
      .for("update");
    if (!fila || fila.canal !== "remota" || !fila.venceEn || !fila.cajaId) {
      throw new ErrorDeNegocio("SOLICITUD_NO_EXISTE", "Esa solicitud no existe.");
    }
    const [cajaFila] = await tx
      .select({ localId: caja.localId })
      .from(caja)
      .where(eq(caja.id, fila.cajaId));
    if (!cajaFila) throw new Error("La solicitud apunta a una caja inexistente.");
    const estado = estadoSolicitud({ estado: fila.estado, venceEn: fila.venceEn }, ahora);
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
      solicitanteId: fila.solicitadoPor,
      localId: cajaFila.localId,
      ahora,
    };
    if (fila.tipo === "venta_bajo_costo") validarAprobadorBajoCosto(comun);
    else validarAprobadorDescuento({ ...comun, requerida: "admin" });

    await tx
      .update(aprobacion)
      .set({
        estado: respuesta.aprobar ? "aprobada" : "rechazada",
        aprobadoPor: actor.id,
        respondidaEn: ahora,
        // Al rechazar, el motivo es el del rechazo (lo ve la caja).
        motivo: respuesta.aprobar ? fila.motivo : (respuesta.motivo ?? null),
        updatedAt: ahora,
      })
      .where(eq(aprobacion.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: respuesta.aprobar ? "aprobar" : "rechazar",
      entidad: "aprobacion",
      entidadId: id,
      despues: { tipo: fila.tipo, canal: "remota", motivo: respuesta.motivo ?? null },
      ip,
    });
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
