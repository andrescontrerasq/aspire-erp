// Servicios de las aprobaciones de un pedido por mensaje (docs/modulos/pedidos-mensaje.md,
// sección 15): pedirlas desde el pedido, responderlas de forma remota y leer su estado. El
// pedido no pasa a `esperando_pago` sin ellas (lo exige `enviarAPago`).
// Orden de los candados: pedido → aprobaciones.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  aprobacion,
  existencia,
  local,
  pedidoMensaje,
  pedidoMensajeLinea,
  producto,
  sku,
  usuario,
} from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ErrorNoAutorizado, localesPermitidos, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { aTexto, monto, multiplicar, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { porcentajeDescuento } from "../ventas/descuentos";
import { desglosarTotal } from "../ventas/montos";
import { leerPoliticaDescuento, requisitosDeLinea } from "../ventas/servicio-lineas";
import type { RequisitosLinea } from "../ventas/servicio-lineas";
import {
  aprobadorRequerido,
  localQueAprueba,
  validarAprobadorDePedido,
  venceEnSolicitudPedido,
} from "./aprobaciones";
import {
  aprobacionesDelPedido,
  coincideConLinea,
  estadoDeLaFila,
  type FilaAprobacionPedido,
} from "./aprobaciones-db";
import { autorizarSobrePedido } from "./acceso";
import { bloquearPedido } from "./servicio-pedidos";

type TipoAprobacionPedido = "descuento_sobre_tope" | "venta_bajo_costo";

/**
 * La tienda cuya encargada aprueba (`localQueAprueba`): `null` si el pedido sale del central.
 * Un origen sin local (no debería pasar) no lo aprueba ninguna encargada: `""`.
 */
async function localQueApruebaDe(
  db: Pick<ReturnType<typeof obtenerDb>, "select">,
  localOrigenId: string | null,
): Promise<string | null> {
  if (localOrigenId === null) return "";
  const [l] = await db.select({ tipo: local.tipo }).from(local).where(eq(local.id, localOrigenId));
  return l ? localQueAprueba({ localId: localOrigenId, tipoLocal: l.tipo }) : "";
}

type LineaGuardada = typeof pedidoMensajeLinea.$inferSelect;

function requisitosGuardados(
  l: LineaGuardada,
  politica: Awaited<ReturnType<typeof leerPoliticaDescuento>>,
  costoPromedio: string | null,
): RequisitosLinea {
  return requisitosDeLinea(
    {
      bruto: aTexto(sumar(monto(l.total), monto(l.descuento))),
      descuento: l.descuento,
      valorUnitario: l.valorUnitario,
    },
    // La aprobación del pedido es remota: la da una encargada (o el admin si es más alto).
    {
      politica,
      hayOtraEncargada: true,
      costoPromedio,
      // El descuento del cupón no pide aprobación de tope (cupones.md CU-66).
      cupon: l.cuponId ? { aprobadoBajoCosto: false } : null,
    },
  );
}

/** Quién debe aprobar la fila: la venta bajo costo, el admin; el descuento, según su tamaño. */
function aprobadorDeLaFila(
  f: FilaAprobacionPedido,
  linea: LineaGuardada,
  politica: Awaited<ReturnType<typeof leerPoliticaDescuento>>,
): "encargada" | "admin" {
  return (
    aprobadorRequerido({
      descuento:
        f.tipo === "descuento_sobre_tope"
          ? requisitosGuardados(linea, politica, null).descuento
          : "ninguna",
      bajoCosto: f.tipo === "venta_bajo_costo",
    }) ?? "encargada"
  );
}

function tiposDe(r: RequisitosLinea): TipoAprobacionPedido[] {
  const tipos: TipoAprobacionPedido[] = [];
  if (r.descuento !== "ninguna") tipos.push("descuento_sobre_tope");
  if (r.bajoCosto) tipos.push("venta_bajo_costo");
  return tipos;
}

function motivoDeLinea(l: LineaGuardada): string | null {
  if (!l.descuentoMotivo) return null;
  return l.descuentoMotivoTexto
    ? `${l.descuentoMotivo}: ${l.descuentoMotivoTexto}`
    : l.descuentoMotivo;
}

export interface SolicitudesPedidas {
  /** Solo las filas nuevas; vacío si todo lo necesario ya estaba pedido o aprobado. */
  aprobacionIds: string[];
}

/**
 * Pide la aprobación de lo que necesita cada línea del pedido (descuento sobre el tope, venta
 * bajo costo): una solicitud remota por cada cosa, que espera 3 horas. No duplica lo que ya
 * está pedido o aprobado para la línea tal como está. Lanza `CLIENTE_REQUERIDO`, `SIN_LINEAS`,
 * `TRANSICION_INVALIDA` y `APROBACION_INNECESARIA`.
 */
export async function pedirAprobacionesPedido(
  actor: Actor,
  pedidoId: string,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<SolicitudesPedidas> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizarSobrePedido(actor, "pedidos.crear", p, ahora);
    if (p.estado !== "nuevo") {
      throw new ErrorDeNegocio(
        "TRANSICION_INVALIDA",
        `Un pedido ${p.estado} ya no pide aprobaciones.`,
      );
    }
    if (!p.clienteId) {
      throw new ErrorDeNegocio(
        "CLIENTE_REQUERIDO",
        "Elige la cliente antes de pedir la aprobación: vale para esa cliente.",
      );
    }
    const lineas = await tx
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, pedidoId))
      .orderBy(pedidoMensajeLinea.createdAt, pedidoMensajeLinea.id);
    if (lineas.length === 0) throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");

    const costos = await tx
      .select({ skuId: existencia.skuId, costoPromedio: existencia.costoPromedio })
      .from(existencia)
      .where(
        and(
          eq(existencia.almacenId, p.almacenOrigenId),
          inArray(
            existencia.skuId,
            lineas.map((l) => l.skuId),
          ),
        ),
      );
    const costoDe = new Map(costos.map((c) => [c.skuId, c.costoPromedio]));
    const politica = await leerPoliticaDescuento(tx);
    const existentes = await aprobacionesDelPedido(tx, pedidoId);

    let necesitaAlgo = false;
    const nuevas: (typeof aprobacion.$inferInsert)[] = [];
    for (const l of lineas) {
      for (const tipo of tiposDe(requisitosGuardados(l, politica, costoDe.get(l.skuId) ?? null))) {
        necesitaAlgo = true;
        const yaEsta = existentes.some(
          (f) =>
            f.tipo === tipo &&
            ["aprobada", "pendiente"].includes(estadoDeLaFila(f, ahora)) &&
            coincideConLinea(f, l, p.clienteId, ahora),
        );
        if (yaEsta) continue;
        nuevas.push({
          tipo,
          estado: "pendiente",
          canal: "remota",
          pedidoId,
          solicitadoPor: actor.id,
          motivo: motivoDeLinea(l),
          skuId: l.skuId,
          cantidad: l.cantidad,
          precioUnitario: l.precioUnitario,
          totalLinea: l.total,
          clienteId: p.clienteId,
          venceEn: venceEnSolicitudPedido(ahora),
          fecha: ahora,
          createdAt: ahora,
          updatedAt: ahora,
        });
      }
    }
    if (!necesitaAlgo) {
      throw new ErrorDeNegocio(
        "APROBACION_INNECESARIA",
        "Este pedido no necesita aprobación de descuento ni de venta bajo costo.",
      );
    }
    if (nuevas.length === 0) return { aprobacionIds: [] };
    const filas = await tx.insert(aprobacion).values(nuevas).returning({ id: aprobacion.id });
    for (const f of filas) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: { canal: "remota", pedidoId },
        ip,
      });
    }
    return { aprobacionIds: filas.map((f) => f.id) };
  });
}

const esquemaIds = z.array(z.uuid()).min(1).max(100);
const esquemaRespuesta = z
  .object({
    aprobar: z.boolean(),
    /** Al rechazar, lo que lee quien armó el pedido. */
    motivo: z.string().trim().max(200).nullish(),
  })
  .refine((r) => r.aprobar || !!r.motivo, {
    message: "Escribe el motivo del rechazo.",
    path: ["motivo"],
  });

/**
 * Aprueba o rechaza solicitudes de un mismo pedido, todo o nada. Aprueba el admin (venta bajo
 * costo, descuento sobre el tope de encargada) o la encargada de la tienda del almacén de
 * salida, o de cualquier tienda si sale del central (descuento hasta su tope); nadie aprueba lo
 * que pidió. Lanza `SOLICITUD_NO_EXISTE`,
 * `SOLICITUD_VENCIDA`, `SOLICITUD_RESPONDIDA`, `AUTOAPROBACION` o `ErrorNoAutorizado`.
 */
export async function responderAprobacionPedido(
  actor: Actor,
  aprobacionIds: readonly string[],
  datos: z.input<typeof esquemaRespuesta>,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<void> {
  const ids = [...new Set(esquemaIds.parse(aprobacionIds))];
  const respuesta = esquemaRespuesta.parse(datos);
  const ahora = opciones.ahora ?? new Date();
  await obtenerDb().transaction(async (tx) => {
    const noExiste = () => new ErrorDeNegocio("SOLICITUD_NO_EXISTE", "Esa solicitud no existe.");
    // Primero el pedido (así se respeta el orden de los candados), luego las filas.
    const pedidos = await tx
      .selectDistinct({ pedidoId: aprobacion.pedidoId })
      .from(aprobacion)
      .where(inArray(aprobacion.id, ids));
    const [unico] = pedidos;
    if (pedidos.length !== 1 || !unico?.pedidoId) throw noExiste();
    const p = await bloquearPedido(tx, unico.pedidoId);
    const filas: FilaAprobacionPedido[] = await tx
      .select()
      .from(aprobacion)
      .where(and(inArray(aprobacion.id, ids), eq(aprobacion.pedidoId, p.id)))
      .orderBy(asc(aprobacion.id))
      .for("update");
    if (filas.length !== ids.length || filas.some((f) => f.canal !== "remota")) throw noExiste();

    const lineas = await tx
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, p.id));
    const politica = await leerPoliticaDescuento(tx);
    const localAprobador = await localQueApruebaDe(tx, p.localOrigenId);
    for (const f of filas) {
      const estado = estadoDeLaFila(f, ahora);
      if (estado === "vencida") {
        throw new ErrorDeNegocio(
          "SOLICITUD_VENCIDA",
          "La solicitud venció o el pedido cambió: pídela de nuevo.",
        );
      }
      if (estado !== "pendiente") {
        throw new ErrorDeNegocio("SOLICITUD_RESPONDIDA", "Esa solicitud ya fue respondida.");
      }
      const linea = lineas.find((l) => coincideConLinea(f, l, p.clienteId, ahora));
      if (!linea) {
        throw new ErrorDeNegocio(
          "SOLICITUD_VENCIDA",
          "La solicitud venció o el pedido cambió: pídela de nuevo.",
        );
      }
      const requerido = aprobadorDeLaFila(f, linea, politica);
      validarAprobadorDePedido({
        requerido,
        aprobador: actor,
        solicitanteId: f.solicitadoPor,
        localId: localAprobador,
        ahora,
      });
    }

    await tx
      .update(aprobacion)
      .set({
        estado: respuesta.aprobar ? "aprobada" : "rechazada",
        aprobadoPor: actor.id,
        respondidaEn: ahora,
        // Al rechazar, el motivo es el del rechazo (lo lee quien armó el pedido).
        ...(respuesta.aprobar ? {} : { motivo: respuesta.motivo ?? null }),
        updatedAt: ahora,
      })
      .where(
        inArray(
          aprobacion.id,
          filas.map((f) => f.id),
        ),
      );
    for (const f of filas) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: respuesta.aprobar ? "aprobar" : "rechazar",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: {
          tipo: f.tipo,
          canal: "remota",
          pedidoId: p.id,
          motivo: respuesta.motivo ?? null,
        },
        ip,
      });
    }
  });
}

export interface AprobacionDelPedido {
  id: string;
  tipo: TipoAprobacionPedido;
  skuId: string;
  /** Pendiente, aprobada, rechazada o vencida (una pendiente que pasó su plazo ya es vencida). */
  estado: "pendiente" | "aprobada" | "rechazada" | "vencida";
  /** La aprobación sirve para la línea tal como está hoy. */
  vale: boolean;
  cantidad: number;
  totalLinea: string;
  motivo: string | null;
  solicitadoPorNombre: string;
  aprobadoPorNombre: string | null;
  venceEn: Date | null;
  respondidaEn: Date | null;
  fecha: Date;
}

/** Las solicitudes de un pedido y si siguen valiendo; para el detalle (entrega 3). */
export async function listarAprobacionesPedido(
  actor: Actor,
  pedidoId: string,
): Promise<AprobacionDelPedido[]> {
  const ahora = new Date();
  const db = obtenerDb();
  const [p] = await db
    .select({
      atendidoPor: pedidoMensaje.atendidoPor,
      clienteId: pedidoMensaje.clienteId,
      localRecojoId: pedidoMensaje.localRecojoId,
      localOrigenId: almacen.localId,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.id, pedidoId));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_ENCONTRADO", "No se encontró el pedido.");
  autorizarSobrePedido(actor, "pedidos.ver", p, ahora);
  const filas = await db
    .select()
    .from(aprobacion)
    .where(eq(aprobacion.pedidoId, pedidoId))
    .orderBy(asc(aprobacion.fecha), asc(aprobacion.id));
  const idsUsuarios = [
    ...new Set(
      filas.flatMap((f) => (f.aprobadoPor ? [f.solicitadoPor, f.aprobadoPor] : [f.solicitadoPor])),
    ),
  ];
  const nombres = new Map(
    idsUsuarios.length === 0
      ? []
      : (
          await db
            .select({ id: usuario.id, nombre: usuario.name })
            .from(usuario)
            .where(inArray(usuario.id, idsUsuarios))
        ).map((u) => [u.id, u.nombre]),
  );
  const lineas = await db
    .select()
    .from(pedidoMensajeLinea)
    .where(eq(pedidoMensajeLinea.pedidoId, pedidoId));
  return filas.flatMap((fila) => {
    if (!fila.skuId || fila.cantidad === null || fila.totalLinea === null) return [];
    if (fila.tipo !== "descuento_sobre_tope" && fila.tipo !== "venta_bajo_costo") return [];
    const estado = estadoDeLaFila(fila, ahora);
    return [
      {
        id: fila.id,
        tipo: fila.tipo,
        skuId: fila.skuId,
        estado,
        vale:
          estado === "aprobada" &&
          lineas.some((l) => coincideConLinea(fila, l, p.clienteId, ahora)),
        cantidad: fila.cantidad,
        totalLinea: fila.totalLinea,
        motivo: fila.motivo,
        solicitadoPorNombre: nombres.get(fila.solicitadoPor) ?? "",
        aprobadoPorNombre: fila.aprobadoPor ? (nombres.get(fila.aprobadoPor) ?? null) : null,
        venceEn: fila.venceEn,
        respondidaEn: fila.respondidaEn,
        fecha: fila.fecha,
      },
    ];
  });
}

/** Una línea de una solicitud de pedido en «Por aprobar». Los costos solo los ve quien tiene `costos.ver`. */
export interface LineaPorAprobarPedido {
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidad: number;
  /** Por unidad, antes del descuento, con IGV. */
  precioUnitario: string;
  /** Lo que vale la línea con descuento e IGV. */
  totalLinea: string;
  descuento: string;
  /** Porcentaje real del descuento sobre el bruto, con 2 decimales. */
  porcentajeDescuento: string;
  tipos: TipoAprobacionPedido[];
  motivo: string | null;
  /** Sin IGV; `null` si no ve costos o el SKU no tiene costo. */
  costoUnitario: string | null;
  /** Base de la línea − costo total; `null` si no ve costos o no hay costo. */
  margen: string | null;
}

/** Las solicitudes pendientes de un pedido, que se responden juntas. */
export interface SolicitudPedidoPorAprobar {
  /** Todas las filas de `aprobacion` de la solicitud. */
  ids: string[];
  pedidoId: string;
  numero: string;
  canal: "whatsapp" | "instagram" | "facebook" | "telefono";
  /** Quien recibe el pedido; sin teléfono ni dirección (solo lo necesario para decidir). */
  clienta: string;
  /** Tienda del almacén de salida del pedido. */
  local: string;
  solicitante: string;
  fecha: Date;
  venceEn: Date;
  lineas: LineaPorAprobarPedido[];
  total: string;
}

/**
 * «Por aprobar» para los pedidos por mensaje: lo que `actor` puede aprobar ahora. El admin ve
 * todo; la encargada, lo de su tienda o del central que no pasa de su tope y que no pidió ella. Si una fila de
 * un pedido no le toca, no ve el pedido (se responde todo o nada). Los costos y márgenes solo
 * llegan a quien tiene `costos.ver`.
 */
export async function listarPorAprobarPedidos(actor: Actor): Promise<SolicitudPedidoPorAprobar[]> {
  const ahora = new Date();
  const alcance = localesPermitidos(actor, "ventas.aprobar", ahora);
  if (alcance !== "todos" && alcance.length === 0) {
    throw new ErrorNoAutorizado("ventas.aprobar", "rol");
  }
  const verCostos = (() => {
    const l = localesPermitidos(actor, "costos.ver", ahora);
    return l === "todos" || l.length > 0;
  })();
  const db = obtenerDb();
  const filas = await db
    .select({
      fila: aprobacion,
      numero: pedidoMensaje.numero,
      canal: pedidoMensaje.canal,
      clienta: pedidoMensaje.nombre,
      clienteId: pedidoMensaje.clienteId,
      estadoPedido: pedidoMensaje.estado,
      almacenId: pedidoMensaje.almacenOrigenId,
      localId: almacen.localId,
      tipoLocal: local.tipo,
      local: local.nombre,
      solicitante: usuario.name,
    })
    .from(aprobacion)
    .innerJoin(pedidoMensaje, eq(pedidoMensaje.id, aprobacion.pedidoId))
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .innerJoin(local, eq(local.id, almacen.localId))
    .innerJoin(usuario, eq(usuario.id, aprobacion.solicitadoPor))
    .where(
      and(
        eq(aprobacion.estado, "pendiente"),
        eq(aprobacion.canal, "remota"),
        eq(pedidoMensaje.estado, "nuevo"),
      ),
    )
    .orderBy(asc(aprobacion.fecha), asc(aprobacion.id));
  const vigentes = filas.filter((f) => estadoDeLaFila(f.fila, ahora) === "pendiente");
  if (vigentes.length === 0) return [];

  const pedidoIds = [
    ...new Set(vigentes.flatMap((f) => (f.fila.pedidoId ? [f.fila.pedidoId] : []))),
  ];
  const lineas = await db
    .select({
      linea: pedidoMensajeLinea,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
    })
    .from(pedidoMensajeLinea)
    .innerJoin(sku, eq(sku.id, pedidoMensajeLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(inArray(pedidoMensajeLinea.pedidoId, pedidoIds));
  const costos = verCostos
    ? await db
        .select({
          almacenId: existencia.almacenId,
          skuId: existencia.skuId,
          costoPromedio: existencia.costoPromedio,
        })
        .from(existencia)
        .where(
          and(
            inArray(existencia.skuId, [...new Set(lineas.map((l) => l.linea.skuId))]),
            inArray(existencia.almacenId, [...new Set(vigentes.map((f) => f.almacenId))]),
          ),
        )
    : [];
  const costoDe = new Map(costos.map((c) => [`${c.almacenId}|${c.skuId}`, c.costoPromedio]));
  const politica = await leerPoliticaDescuento(db);

  const solicitudes = new Map<string, SolicitudPedidoPorAprobar>();
  const excluidos = new Set<string>();
  for (const f of vigentes) {
    const pedidoId = f.fila.pedidoId;
    if (!pedidoId || excluidos.has(pedidoId)) continue;
    const delPedido = lineas.filter((l) => l.linea.pedidoId === pedidoId);
    const dato = delPedido.find((l) => coincideConLinea(f.fila, l.linea, f.clienteId, ahora));
    // Una solicitud de lo que ya no es el pedido no se muestra (editar la vence al guardar).
    if (!dato || !f.fila.venceEn) continue;
    try {
      validarAprobadorDePedido({
        requerido: aprobadorDeLaFila(f.fila, dato.linea, politica),
        aprobador: actor,
        solicitanteId: f.fila.solicitadoPor,
        localId:
          f.localId === null ? "" : localQueAprueba({ localId: f.localId, tipoLocal: f.tipoLocal }),
        ahora,
      });
    } catch {
      // Una fila que no le toca esconde el pedido entero: se responde todo o nada.
      excluidos.add(pedidoId);
      solicitudes.delete(pedidoId);
      continue;
    }
    let s = solicitudes.get(pedidoId);
    if (!s) {
      s = {
        ids: [],
        pedidoId,
        numero: f.numero,
        canal: f.canal,
        clienta: f.clienta,
        local: f.local,
        solicitante: f.solicitante,
        fecha: f.fila.fecha,
        venceEn: f.fila.venceEn,
        lineas: [],
        total: "0.00",
      };
      solicitudes.set(pedidoId, s);
    }
    s.ids.push(f.fila.id);
    const tipo = f.fila.tipo as TipoAprobacionPedido;
    const existente = s.lineas.find((l) => l.skuId === dato.linea.skuId);
    if (existente) {
      if (!existente.tipos.includes(tipo)) existente.tipos.push(tipo);
      continue;
    }
    const l = dato.linea;
    const cantidad = monto(String(l.cantidad));
    const costoUnitario = costoDe.get(`${f.almacenId}|${l.skuId}`) ?? null;
    const { base } = desglosarTotal(monto(l.total), l.afectacionIgv);
    s.lineas.push({
      skuId: l.skuId,
      codigoSku: dato.codigoSku,
      producto: dato.producto,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      totalLinea: l.total,
      descuento: l.descuento,
      porcentajeDescuento: porcentajeDescuento(
        aTexto(sumar(monto(l.total), monto(l.descuento))),
        l.descuento,
      ),
      tipos: [tipo],
      motivo: f.fila.motivo,
      costoUnitario,
      margen:
        costoUnitario === null
          ? null
          : aTexto(restar(base, multiplicar(monto(costoUnitario), cantidad))),
    });
    s.total = aTexto(sumar(monto(s.total), monto(l.total)));
  }
  return [...solicitudes.values()].filter((s) => s.ids.length > 0);
}

export interface AprobacionFaltante {
  skuId: string;
  tipo: TipoAprobacionPedido;
  /** `sin_pedir`: nadie la pidió para la línea como está; `pendiente`: ya se pidió y espera. */
  estado: "sin_pedir" | "pendiente";
}

/**
 * Lo que le falta al pedido para poder enviarse a pago: cada descuento sobre el tope o venta
 * bajo costo de sus líneas que no tiene una aprobación vigente (sección 15). Para el detalle.
 */
export async function aprobacionesFaltantes(
  actor: Actor,
  pedidoId: string,
): Promise<AprobacionFaltante[]> {
  const ahora = new Date();
  const db = obtenerDb();
  const [p] = await db
    .select({
      atendidoPor: pedidoMensaje.atendidoPor,
      clienteId: pedidoMensaje.clienteId,
      almacenId: pedidoMensaje.almacenOrigenId,
      localRecojoId: pedidoMensaje.localRecojoId,
      localOrigenId: almacen.localId,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.id, pedidoId));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_ENCONTRADO", "No se encontró el pedido.");
  autorizarSobrePedido(actor, "pedidos.ver", p, ahora);
  const lineas = await db
    .select()
    .from(pedidoMensajeLinea)
    .where(eq(pedidoMensajeLinea.pedidoId, pedidoId));
  if (lineas.length === 0) return [];
  const costos = await db
    .select({ skuId: existencia.skuId, costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(
      and(
        eq(existencia.almacenId, p.almacenId),
        inArray(
          existencia.skuId,
          lineas.map((l) => l.skuId),
        ),
      ),
    );
  const costoDe = new Map(costos.map((c) => [c.skuId, c.costoPromedio]));
  const politica = await leerPoliticaDescuento(db);
  const filas = await db.select().from(aprobacion).where(eq(aprobacion.pedidoId, pedidoId));
  const faltan: AprobacionFaltante[] = [];
  for (const l of lineas) {
    for (const tipo of tiposDe(requisitosGuardados(l, politica, costoDe.get(l.skuId) ?? null))) {
      const delTipo = filas.filter(
        (f) => f.tipo === tipo && coincideConLinea(f, l, p.clienteId, ahora),
      );
      if (delTipo.some((f) => estadoDeLaFila(f, ahora) === "aprobada")) continue;
      faltan.push({
        skuId: l.skuId,
        tipo,
        estado: delTipo.some((f) => estadoDeLaFila(f, ahora) === "pendiente")
          ? "pendiente"
          : "sin_pedir",
      });
    }
  }
  return faltan;
}
