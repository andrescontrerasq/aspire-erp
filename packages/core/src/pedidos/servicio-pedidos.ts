// Servicios de los pedidos por mensaje, entrega B2a (docs/modulos/pedidos-mensaje.md, secciones
// 4, 5, 8 y 10): armar el pedido, reservar el stock, cancelar y vencer. El pago, la venta y el
// comprobante son la B2b.
// Orden de los candados: pedido → cupón → existencias (en el orden de ADR 0010).
import { seriesPorAsignarDeVenta, type SeriePorAsignar } from "../series/servicio";
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  cliente,
  comprobante,
  empresa,
  local,
  pedidoMensaje,
  pedidoMensajeEstado,
  pedidoMensajeLinea,
  pedidoMensajePago,
  reservaStock,
  sku,
  usuario,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { aTexto, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { ErrorDeSkus, StockInsuficiente, type Faltante } from "../inventario/errores";
import { bloquearExistencias, clave } from "../inventario/servicio-kardex";
import {
  esquemaDescuento,
  esquemaMontoVenta,
  esquemaMotivoDescuento,
  leerClienteParaVenta,
  leerPoliticaDescuento,
  leerPreciosVigentes,
  leerSkusParaVenta,
  LIMITE_LINEAS_VENTA,
  prepararLineas,
  requisitosDeLinea,
} from "../ventas/servicio-lineas";
import type { MotivoDescuentoLinea } from "../ventas/motivos-descuento";
import { desglosarTotal } from "../ventas/montos";
import { liberarUsoDePedido, leerCupon, registrarUsoCupon } from "../cupones/servicio";
import { liberarCanjesDelPedido } from "../puntos/servicio";
import {
  canjeDelEnvioAPago,
  canjeReservadoDelPedido,
  canjeVigenteDelPedido,
  lineasConCanje,
  revisarCanjeAlEditarPedido,
  soltarCodigosSinConfirmar,
} from "../puntos/servicio-pedido";
import { prepararCanjeDeVenta } from "../puntos/servicio-venta";
import {
  aplicarCuponALineas,
  documentoDeCupon,
  revalidarCuponGuardado,
  sinCupon,
  type LineaConCupon,
} from "../ventas/servicio-cupon-venta";
import type { Tx } from "../catalogo/productos";
import {
  validarDisponibilidad,
  validarEntrega,
  validarLineasPedido,
  validarTransicionPedido,
  venceEnReserva,
  totalesPedido,
  type EstadoPedido,
} from "./reglas";
import {
  aprobacionesDelPedido,
  coincideConLinea,
  estadoDeLaFila,
  vencerSolicitudesObsoletas,
  vencerSolicitudesPendientes,
} from "./aprobaciones-db";
import { reservasActivasPorAlmacenSku } from "./reservas";
import { textoMensajePago } from "./texto-pago";

// --- Entrada -----------------------------------------------------------------------------

const esquemaLinea = z
  .object({
    skuId: z.uuid(),
    cantidad: z.number().int().positive().max(9999),
    descuento: esquemaDescuento.nullish(),
  })
  .extend(esquemaMotivoDescuento.shape);

export const esquemaPedido = z.object({
  canal: z.enum(["whatsapp", "instagram", "telefono"]),
  /** Obligatorio para enviar a pago; puede faltar mientras se arma. */
  clienteId: z.uuid().nullable(),
  tipoComprobante: z.enum(["01", "03"]),
  entrega: z.enum(["despacho", "recojo"]),
  localRecojoId: z.uuid().nullable(),
  almacenOrigenId: z.uuid(),
  nombre: z.string().trim().max(120),
  telefono: z.string().trim().max(30),
  direccion: z.string().trim().max(200).nullable(),
  distrito: z.string().trim().max(80).nullable(),
  /** Con IGV incluido; 0 en un recojo. */
  costoEnvio: esquemaMontoVenta,
  lineas: z.array(esquemaLinea).max(LIMITE_LINEAS_VENTA),
  /** El código del cupón (uno por pedido, cupones.md CU-55); no distingue mayúsculas. */
  cupon: z.string().trim().min(1).max(60).nullish(),
});
export type DatosPedido = z.input<typeof esquemaPedido>;

// --- Permisos ----------------------------------------------------------------------------

export interface DatosDeAcceso {
  atendidoPor: string;
  /** Local del almacén de origen. */
  localOrigenId: string | null;
  localRecojoId: string | null;
}

/**
 * Autoriza una acción sobre un pedido. La `ventas_online` solo toca los suyos; la encargada, los
 * de su tienda (origen o recojo). Lanza `ErrorNoAutorizado`.
 */
export function autorizarSobrePedido(
  actor: Actor,
  accion: Accion,
  p: DatosDeAcceso,
  ahora: Date,
): void {
  if (actor.rol === "ventas_online" && p.atendidoPor !== actor.id) {
    throw new ErrorNoAutorizado(accion, "rol");
  }
  const locales = localesPermitidos(actor, accion, ahora);
  if (locales === "todos") {
    // Valida también que el usuario esté activo y vigente.
    autorizar(actor, accion, { ahora });
    return;
  }
  const propio = [p.localOrigenId, p.localRecojoId].find((id) => id && locales.includes(id));
  autorizar(actor, accion, { localId: propio ?? p.localOrigenId ?? "", ahora });
}

// --- Lecturas auxiliares -----------------------------------------------------------------

async function leerAlmacenDeOrigen(tx: Tx, almacenId: string) {
  const [fila] = await tx
    .select({
      id: almacen.id,
      localId: almacen.localId,
      tipo: almacen.tipo,
      activo: almacen.activo,
      localActivo: local.activo,
    })
    .from(almacen)
    .leftJoin(local, eq(local.id, almacen.localId))
    .where(eq(almacen.id, almacenId));
  if (!fila || !fila.activo || fila.tipo !== "normal" || !fila.localId) {
    throw new ErrorDeNegocio("ALMACEN_INVALIDO", "El almacén de origen no existe o no sirve.");
  }
  if (!fila.localActivo) throw errorLocalDesactivado();
  return { id: fila.id, localId: fila.localId };
}

const errorLocalDesactivado = () =>
  new ErrorDeNegocio("LOCAL_DESACTIVADO", "El local de origen está desactivado: elige otro.");

/** Sección 16: un local desactivado no toma ventas nuevas por chat. */
export async function localDeOrigenActivo(tx: Tx, almacenId: string): Promise<boolean> {
  const [fila] = await tx
    .select({ activo: local.activo })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(eq(almacen.id, almacenId));
  return fila?.activo === true;
}

export async function exigirLocalDeOrigenActivo(tx: Tx, almacenId: string): Promise<void> {
  if (!(await localDeOrigenActivo(tx, almacenId))) throw errorLocalDesactivado();
}

/** Bloquea el pedido (primer candado de todo servicio que lo cambia). */
export async function bloquearPedido(tx: Tx, pedidoId: string) {
  // Se bloquea solo el pedido: Drizzle escribe `FOR UPDATE OF` con el esquema y PostgreSQL no lo acepta.
  await tx
    .select({ id: pedidoMensaje.id })
    .from(pedidoMensaje)
    .where(eq(pedidoMensaje.id, pedidoId))
    .for("update");
  const [fila] = await tx
    .select({
      id: pedidoMensaje.id,
      numero: pedidoMensaje.numero,
      estado: pedidoMensaje.estado,
      atendidoPor: pedidoMensaje.atendidoPor,
      clienteId: pedidoMensaje.clienteId,
      entrega: pedidoMensaje.entrega,
      almacenOrigenId: pedidoMensaje.almacenOrigenId,
      localRecojoId: pedidoMensaje.localRecojoId,
      costoEnvio: pedidoMensaje.costoEnvio,
      cuponId: pedidoMensaje.cuponId,
      descuentoEnvio: pedidoMensaje.descuentoEnvio,
      canal: pedidoMensaje.canal,
      ventaId: pedidoMensaje.ventaId,
      tipoComprobante: pedidoMensaje.tipoComprobante,
      createdBy: pedidoMensaje.createdBy,
      createdAt: pedidoMensaje.createdAt,
      venceEn: pedidoMensaje.venceEn,
      enviadoAPagoEn: pedidoMensaje.enviadoAPagoEn,
      localOrigenId: almacen.localId,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.id, pedidoId));
  if (!fila) throw new ErrorDeNegocio("PEDIDO_NO_ENCONTRADO", "No se encontró el pedido.");
  return fila;
}

/**
 * Totales del pedido desde lo guardado: productos más el envío (con IGV incluido). Con un cupón de
 * envío gratis, el envío lleva todo su costo de descuento y queda en S/ 0.00 (cupones.md CU-11).
 */
export function totalesGuardados(
  lineas: readonly { total: string; baseImponible: string; igv: string }[],
  costoEnvio: string,
  descuentoEnvio = "0",
) {
  const totalEnvio = restar(monto(costoEnvio), monto(descuentoEnvio));
  const envio = desglosarTotal(totalEnvio, "10");
  const suma = (valores: string[]) => sumar(monto("0"), ...valores.map((v) => monto(v)));
  return {
    productos: aTexto(suma(lineas.map((l) => l.total))),
    envio: aTexto(totalEnvio),
    /** El costo de envío digitado, antes del cupón. */
    envioBruto: aTexto(monto(costoEnvio)),
    descuentoEnvio: aTexto(monto(descuentoEnvio)),
    baseImponible: aTexto(sumar(suma(lineas.map((l) => l.baseImponible)), envio.base)),
    igv: aTexto(sumar(suma(lineas.map((l) => l.igv)), envio.igv)),
    total: aTexto(sumar(suma(lineas.map((l) => l.total)), totalEnvio)),
  };
}

export async function registrarEstado(
  tx: Tx,
  pedidoId: string,
  estado: EstadoPedido,
  usuarioId: string | null,
  ahora: Date,
): Promise<void> {
  await tx.insert(pedidoMensajeEstado).values({ pedidoId, estado, usuarioId, createdAt: ahora });
}

// --- Armar el pedido ---------------------------------------------------------------------

/** Valida la entrada, calcula las líneas y revisa el almacén y el cliente. Escribe nada. */
async function prepararPedido(
  tx: Tx,
  actor: Actor,
  entrada: z.output<typeof esquemaPedido>,
  ahora: Date,
) {
  validarLineasPedido(entrada.lineas);
  validarEntrega({
    nombre: entrada.nombre,
    telefono: entrada.telefono,
    entrega: entrada.entrega,
    direccion: entrada.direccion,
    distrito: entrada.distrito,
    localRecojoId: entrada.localRecojoId,
    costoEnvio: entrada.costoEnvio,
  });
  const origen = await leerAlmacenDeOrigen(tx, entrada.almacenOrigenId);
  if (entrada.entrega === "recojo" && entrada.localRecojoId !== origen.localId) {
    throw new ErrorDeNegocio(
      "ENTREGA_INCOMPLETA",
      "En un recojo, el stock sale del almacén de la tienda donde la cliente lo recoge.",
    );
  }
  autorizarSobrePedido(
    actor,
    "pedidos.crear",
    {
      atendidoPor: actor.id,
      localOrigenId: origen.localId,
      localRecojoId: entrada.localRecojoId,
    },
    ahora,
  );
  const comprador = entrada.clienteId ? await leerClienteParaVenta(tx, entrada.clienteId) : null;
  const skuIds = entrada.lineas.map((l) => l.skuId);
  const skus = await leerSkusParaVenta(tx, skuIds);
  const precios = await leerPreciosVigentes(tx, skuIds, comprador?.listaPrecioId ?? null);
  const preparadas = prepararLineas({
    pedidas: entrada.lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: l.cantidad,
      descuento: l.descuento ?? null,
      motivo: l.motivo ?? null,
      motivoTexto: l.motivoTexto ?? null,
    })),
    skus,
    precios,
    listaClienteId: comprador?.listaPrecioId ?? null,
    descuentoTotal: null,
    tarifaIcbper: null,
    fecha: ahora,
  });
  // El cupón se valida con su candado; el uso no se registra hasta enviar a pago (CU-68).
  const conCupon = entrada.cupon
    ? await aplicarCuponALineas(tx, preparadas, {
        codigo: entrada.cupon,
        canal: "chat",
        documento: documentoDeCupon(comprador?.datos ?? null),
        ahora,
        almacenId: origen.id,
        envio: { entrega: entrada.entrega, costo: entrada.costoEnvio },
      })
    : null;
  const lineas = conCupon?.lineas ?? sinCupon(preparadas);
  // Valida el costo de envío y deja los totales a mano.
  const totales = totalesPedido(lineas, entrada.costoEnvio, {
    envioGratis: conCupon?.envio != null,
  });
  return {
    lineas,
    totales,
    cuponId: conCupon?.cupon?.id ?? null,
    descuentoEnvio: conCupon?.envio?.descuento ?? "0",
    origen,
  };
}

function filasDeLineas(pedidoId: string, lineas: readonly LineaConCupon[], ahora: Date) {
  return lineas.map((l) => ({
    pedidoId,
    skuId: l.skuId,
    cantidad: l.cantidad,
    precioLista: l.precioLista,
    origenPrecio: l.origenPrecio,
    precioUnitario: l.precioUnitario,
    descuento: l.descuento,
    descuentoMotivo: l.motivo,
    descuentoMotivoTexto: l.motivoTexto,
    cuponId: l.cuponId,
    afectacionIgv: l.afectacionIgv,
    valorUnitario: l.valorUnitario,
    baseImponible: l.baseImponible,
    igv: l.igv,
    total: l.total,
    createdAt: ahora,
  }));
}

/** Arma un pedido `nuevo` (sin reserva). Devuelve su id. */
export async function crearPedido(
  actor: Actor,
  datos: DatosPedido,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<string> {
  const entrada = esquemaPedido.parse(datos);
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const { lineas, totales, cuponId, descuentoEnvio } = await prepararPedido(
      tx,
      actor,
      entrada,
      ahora,
    );
    const [creado] = await tx
      .insert(pedidoMensaje)
      .values({
        canal: entrada.canal,
        clienteId: entrada.clienteId,
        tipoComprobante: entrada.tipoComprobante,
        entrega: entrada.entrega,
        localRecojoId: entrada.localRecojoId,
        almacenOrigenId: entrada.almacenOrigenId,
        nombre: entrada.nombre,
        telefono: entrada.telefono,
        direccion: entrada.entrega === "despacho" ? entrada.direccion : null,
        distrito: entrada.entrega === "despacho" ? entrada.distrito : null,
        costoEnvio: entrada.costoEnvio,
        cuponId,
        descuentoEnvio,
        atendidoPor: actor.id,
        createdBy: actor.id,
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning({ id: pedidoMensaje.id, numero: pedidoMensaje.numero });
    if (!creado) throw new Error("No se creó el pedido.");
    await tx.insert(pedidoMensajeLinea).values(filasDeLineas(creado.id, lineas, ahora));
    await registrarEstado(tx, creado.id, "nuevo", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "pedido_mensaje",
      entidadId: creado.id,
      despues: { numero: creado.numero, canal: entrada.canal, total: totales.total },
      ip,
    });
    return creado.id;
  });
}

/**
 * Cambia un pedido mientras está `nuevo`: reemplaza sus datos y sus líneas. Devuelve
 * `canjeLiberado` si el canje de puntos ya no cabía y se liberó (puntos.md, PP-8).
 */
export async function editarPedido(
  actor: Actor,
  pedidoId: string,
  datos: DatosPedido,
  ip: string | null,
): Promise<{ canjeLiberado: boolean }> {
  const entrada = esquemaPedido.parse(datos);
  const ahora = new Date();
  return obtenerDb().transaction(async (tx) => {
    const actual = await bloquearPedido(tx, pedidoId);
    autorizarSobrePedido(actor, "pedidos.crear", actual, ahora);
    if (actual.estado !== "nuevo") {
      throw new ErrorDeNegocio(
        "PEDIDO_NO_EDITABLE",
        "Solo se edita un pedido nuevo: cancela este y crea otro.",
      );
    }
    const { lineas, totales, cuponId, descuentoEnvio } = await prepararPedido(
      tx,
      actor,
      entrada,
      ahora,
    );
    await tx
      .update(pedidoMensaje)
      .set({
        canal: entrada.canal,
        clienteId: entrada.clienteId,
        tipoComprobante: entrada.tipoComprobante,
        entrega: entrada.entrega,
        localRecojoId: entrada.localRecojoId,
        almacenOrigenId: entrada.almacenOrigenId,
        nombre: entrada.nombre,
        telefono: entrada.telefono,
        direccion: entrada.entrega === "despacho" ? entrada.direccion : null,
        distrito: entrada.entrega === "despacho" ? entrada.distrito : null,
        costoEnvio: entrada.costoEnvio,
        cuponId,
        descuentoEnvio,
        updatedAt: ahora,
      })
      .where(eq(pedidoMensaje.id, pedidoId));
    await tx.delete(pedidoMensajeLinea).where(eq(pedidoMensajeLinea.pedidoId, pedidoId));
    await tx.insert(pedidoMensajeLinea).values(filasDeLineas(pedidoId, lineas, ahora));
    // Las solicitudes de lo que ya no existe en el pedido no se pueden aprobar (sección 15).
    await vencerSolicitudesObsoletas(tx, pedidoId, lineas, entrada.clienteId, ahora);
    // PP-8: el canje sigue si es el mismo cliente y cabe en el tope de los productos nuevos.
    const canjeLiberado = await revisarCanjeAlEditarPedido(tx, {
      pedidoMensajeId: pedidoId,
      clienteId: entrada.clienteId,
      productos: lineas.map((l) => l.total),
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      despues: { total: totales.total, ...(canjeLiberado ? { canjeLiberado } : {}) },
      ip,
    });
    return { canjeLiberado };
  });
}

// --- Enviar a pago: reserva de stock -----------------------------------------------------

export interface PedidoEnviadoAPago {
  venceEn: Date;
  total: string;
  /** El mensaje para copiar y pegar en el chat. */
  texto: string;
}

/**
 * Reserva el stock de todas las líneas (todo o nada) por 3 horas y pasa el pedido a
 * `esperando_pago`. No toca el kardex ni la existencia. Lanza `StockInsuficiente`,
 * `CLIENTE_REQUERIDO`, `REQUIERE_APROBACION_DESCUENTO`, `REQUIERE_APROBACION_BAJO_COSTO`,
 * `SIN_CUENTA_DE_PAGO` y `TRANSICION_INVALIDA`.
 */
export async function enviarAPago(
  actor: Actor,
  pedidoId: string,
  ip: string | null,
  opciones: {
    ahora?: Date;
    /** Solo pruebas: las cuentas de pago en vez de las de Empresa (sin tocar el dato compartido). */
    cuentasDePago?: { yape: string | null; plin: string | null };
  } = {},
): Promise<PedidoEnviadoAPago> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizarSobrePedido(actor, "pedidos.crear", p, ahora);
    validarTransicionPedido(p.estado, "esperando_pago");
    if (p.estado !== "nuevo") {
      // Un pedido vencido se reabre con el pago tardío (B2b), no se reenvía.
      throw new ErrorDeNegocio("TRANSICION_INVALIDA", `Un pedido ${p.estado} no se envía a pago.`);
    }
    await exigirLocalDeOrigenActivo(tx, p.almacenOrigenId);
    if (!p.clienteId) {
      throw new ErrorDeNegocio("CLIENTE_REQUERIDO", "Elige la cliente antes de enviar a pago.");
    }
    const lineas = await tx
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, pedidoId))
      .orderBy(pedidoMensajeLinea.createdAt, pedidoMensajeLinea.id);
    if (lineas.length === 0) throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");

    // El canje de puntos reservado se valida con los productos del pedido (regla 18) y entra en el
    // total que paga la cliente. Un código pedido y no confirmado se suelta (PP-7).
    await soltarCodigosSinConfirmar(tx, pedidoId, ahora);
    const canjeId = await canjeReservadoDelPedido(tx, pedidoId);
    const canje = canjeId
      ? await prepararCanjeDeVenta(tx, {
          canjeId,
          clienteId: p.clienteId,
          destino: { tipo: "pedido_mensaje", id: pedidoId },
          productos: lineas.map((l) => l.total),
          ahora,
        })
      : null;
    const totales = totalesGuardados(lineasConCanje(lineas, canje), p.costoEnvio, p.descuentoEnvio);

    // El cupón se vuelve a validar (vigencia, usos y montos) antes de reservar su uso (CU-68).
    const cuponDelPedido = p.cuponId
      ? await revalidarCuponDelPedido(tx, p, lineas, ahora, {
          mensaje: "El descuento del cupón cambió: guarda el pedido de nuevo para recalcularlo.",
        })
      : null;

    // Antes de apartar nada: la cuenta donde pagará la cliente.
    const [cuentasEmpresa] = await tx
      .select({ yape: empresa.yapeNumero, plin: empresa.plinNumero })
      .from(empresa);
    const cuentas = opciones.cuentasDePago ?? cuentasEmpresa;
    const venceEn = venceEnReserva(ahora);
    const texto = textoMensajePago({
      numero: p.numero,
      total: totales.total,
      venceEn,
      yape: cuentas?.yape ?? null,
      plin: cuentas?.plin ?? null,
      entrega: p.entrega,
    });

    // Candado de cada existencia y disponible = existencia − reservas activas.
    const existencias = await bloquearExistencias(
      tx,
      lineas.map((l) => ({ almacenId: p.almacenOrigenId, skuId: l.skuId })),
    );
    const apartado = await reservasActivasPorAlmacenSku(
      tx,
      lineas.map((l) => l.skuId),
      ahora,
    );
    const conDisponible = lineas.map((l) => {
      const e = existencias.get(clave(p.almacenOrigenId, l.skuId));
      const reservado = apartado.get(`${p.almacenOrigenId}:${l.skuId}`) ?? 0;
      return {
        skuId: l.skuId,
        cantidad: l.cantidad,
        disponible: Math.max(0, (e?.cantidad ?? 0) - reservado),
      };
    });
    try {
      validarDisponibilidad(conDisponible);
    } catch {
      const faltantes: Faltante[] = conDisponible
        .filter((l) => l.cantidad > l.disponible)
        .map((l) => ({ skuId: l.skuId, disponible: l.disponible, solicitado: l.cantidad }));
      throw new StockInsuficiente(p.almacenOrigenId, faltantes);
    }

    await exigirAprobaciones(tx, p, lineas, existencias, ahora, cuponDelPedido);

    await tx.insert(reservaStock).values(
      lineas.map((l) => ({
        origen: "pedido_mensaje" as const,
        origenId: pedidoId,
        skuId: l.skuId,
        almacenId: p.almacenOrigenId,
        cantidad: l.cantidad,
        venceEn,
        createdAt: ahora,
        updatedAt: ahora,
      })),
    );
    await tx
      .update(pedidoMensaje)
      .set({ estado: "esperando_pago", enviadoAPagoEn: ahora, venceEn, updatedAt: ahora })
      .where(eq(pedidoMensaje.id, pedidoId));
    if (cuponDelPedido) await reservarUsoDelPedido(tx, p, cuponDelPedido, venceEn, actor.id, ahora);
    await registrarEstado(tx, pedidoId, "esperando_pago", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "reservar",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      despues: {
        total: totales.total,
        venceEn: venceEn.toISOString(),
        ...(canje ? { canjePuntos: canje.puntos } : {}),
      },
      ip,
    });
    return { venceEn, total: totales.total, texto };
  });
}

export interface CuponDelPedido {
  id: string;
  aprobadoBajoCosto: boolean;
  aprobadoBajoCostoPor: string | null;
  descuentoTotal: string;
  documento: ReturnType<typeof documentoDeCupon>;
  clienteId: string | null;
}

/**
 * Vuelve a validar el cupón guardado en el pedido, con su candado, y comprueba que da los mismos
 * montos que se guardaron. Al reabrir, el uso viejo del pedido no cuenta contra los límites.
 */
export async function revalidarCuponDelPedido(
  tx: Tx,
  p: Awaited<ReturnType<typeof bloquearPedido>>,
  lineas: readonly (typeof pedidoMensajeLinea.$inferSelect)[],
  ahora: Date,
  opciones: { mensaje: string; reabrir?: boolean },
): Promise<CuponDelPedido> {
  const guardado = await leerCupon(tx, exigirValor(p.cuponId));
  const comprador = await leerClienteParaVenta(tx, exigirValor(p.clienteId));
  const documento = documentoDeCupon(comprador.datos);
  const validado = await revalidarCuponGuardado(
    tx,
    {
      cuponId: guardado.id,
      codigo: guardado.codigo,
      descuentoEnvio: p.descuentoEnvio,
      lineas: lineas.map((l) => ({
        skuId: l.skuId,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
        afectacionIgv: l.afectacionIgv,
        motivo: l.descuentoMotivo,
        cuponId: l.cuponId,
        total: l.total,
      })),
    },
    {
      codigo: guardado.codigo,
      canal: "chat",
      documento,
      ahora,
      almacenId: p.almacenOrigenId,
      envio: { entrega: p.entrega, costo: p.costoEnvio },
      ...(opciones.reabrir ? { excluirPedidoMensajeId: p.id } : {}),
    },
    opciones.mensaje,
  );
  if (!validado.resultado.aplicado) throw new Error("inalcanzable: revalidado sin aplicar");
  return {
    id: guardado.id,
    aprobadoBajoCosto: validado.cupon.aprobadoBajoCosto,
    aprobadoBajoCostoPor: validado.aprobadoBajoCostoPor,
    descuentoTotal: validado.resultado.descuentoTotal,
    documento,
    clienteId: comprador.idAprobacion,
  };
}

function exigirValor(valor: string | null): string {
  if (valor === null) throw new Error("Falta un dato del pedido con cupón.");
  return valor;
}

/** El uso del cupón queda reservado con el vencimiento de la reserva del pedido (CU-68). */
export async function reservarUsoDelPedido(
  tx: Tx,
  p: { id: string },
  c: CuponDelPedido,
  venceEn: Date,
  actorId: string,
  ahora: Date,
): Promise<void> {
  await registrarUsoCupon(tx, {
    cuponId: c.id,
    canal: "chat",
    documento: c.documento,
    clienteId: c.clienteId,
    pedidoMensajeId: p.id,
    estado: "reservado",
    venceEn,
    descuentoTotal: c.descuentoTotal,
    actorId,
    ahora,
  });
}

/**
 * Un descuento sobre el tope o una venta bajo costo necesitan su aprobación antes de enviar a
 * pago (sección 9). Se buscan las aprobadas del pedido que valen para la línea tal como está
 * (mismo SKU, cantidad, total y clienta): editar la línea invalida su aprobación (sección 15).
 */
async function exigirAprobaciones(
  tx: Tx,
  p: Awaited<ReturnType<typeof bloquearPedido>>,
  lineas: readonly (typeof pedidoMensajeLinea.$inferSelect)[],
  existencias: Awaited<ReturnType<typeof bloquearExistencias>>,
  ahora: Date,
  cupon: CuponDelPedido | null,
): Promise<void> {
  const politica = await leerPoliticaDescuento(tx);
  const filas = await aprobacionesDelPedido(tx, p.id);
  const hay = (
    l: (typeof lineas)[number],
    tipo: "descuento_sobre_tope" | "venta_bajo_costo",
    estado: "aprobada" | "pendiente",
  ) =>
    filas.some(
      (f) =>
        f.tipo === tipo &&
        estadoDeLaFila(f, ahora) === estado &&
        coincideConLinea(f, l, p.clienteId, ahora),
    );
  for (const l of lineas) {
    const bruto = aTexto(sumar(monto(l.total), monto(l.descuento)));
    const requisitos = requisitosDeLinea(
      { bruto, descuento: l.descuento, valorUnitario: l.valorUnitario },
      {
        politica,
        // La aprobación del pedido es remota: la da una encargada (o el admin si es más alto).
        hayOtraEncargada: true,
        costoPromedio: existencias.get(clave(p.almacenOrigenId, l.skuId))?.costoPromedio ?? null,
        cupon: l.cuponId && cupon ? cupon : null,
      },
    );
    if (requisitos.descuento !== "ninguna" && !hay(l, "descuento_sobre_tope", "aprobada")) {
      throw new ErrorDeSkus(
        "REQUIERE_APROBACION_DESCUENTO",
        hay(l, "descuento_sobre_tope", "pendiente")
          ? "El descuento ya se pidió: falta que lo apruebe quien corresponde."
          : requisitos.descuento === "admin"
            ? "El descuento requiere aprobación del admin."
            : "El descuento requiere aprobación de una encargada.",
        [l.skuId],
      );
    }
    if (requisitos.bajoCosto && !hay(l, "venta_bajo_costo", "aprobada")) {
      throw new ErrorDeSkus(
        "REQUIERE_APROBACION_BAJO_COSTO",
        hay(l, "venta_bajo_costo", "pendiente")
          ? "La venta bajo costo ya se pidió: falta que la apruebe el admin."
          : "Vender bajo el costo requiere aprobación del admin.",
        [l.skuId],
      );
    }
  }
}

// --- Cancelar y vencer -------------------------------------------------------------------

/** Cancela con motivo y libera la reserva. Los propios con `pedidos.crear`; los demás, con `pedidos.cancelar`. */
export async function cancelarPedido(
  actor: Actor,
  pedidoId: string,
  motivo: string,
  ip: string | null,
): Promise<void> {
  const ahora = new Date();
  const texto = motivo.trim();
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    const propio = p.atendidoPor === actor.id;
    autorizarSobrePedido(actor, propio ? "pedidos.crear" : "pedidos.cancelar", p, ahora);
    if (texto === "") {
      throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Escribe el motivo de la cancelación.");
    }
    validarTransicionPedido(p.estado, "cancelado");
    await tx
      .update(reservaStock)
      .set({ estado: "liberada", updatedAt: ahora })
      .where(
        and(
          eq(reservaStock.origen, "pedido_mensaje"),
          eq(reservaStock.origenId, pedidoId),
          eq(reservaStock.estado, "activa"),
        ),
      );
    await vencerSolicitudesPendientes(tx, pedidoId, ahora);
    // El uso reservado del cupón vuelve (CU-46). Un pedido pagado se cancela con nota de crédito.
    await liberarUsoDePedido(tx, pedidoId, ahora);
    await liberarCanjesDelPedido(tx, { pedidoMensajeId: pedidoId }, ahora);
    await tx
      .update(pedidoMensaje)
      .set({ estado: "cancelado", motivoCancelacion: texto, updatedAt: ahora })
      .where(eq(pedidoMensaje.id, pedidoId));
    await registrarEstado(tx, pedidoId, "cancelado", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cancelar",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      antes: { estado: p.estado },
      despues: { motivo: texto },
      ip,
    });
  });
}

/**
 * Marca como vencidos los pedidos `esperando_pago` cuya hora llegó y libera sus reservas. Lo
 * llama la tarea del worker cada minuto (C2); idempotente. El stock ya estaba libre desde la hora
 * del vencimiento (se evalúa por la hora, no por esta tarea).
 */
export async function vencerReservas(
  opciones: {
    ahora?: Date;
    /** Limita la tarea a estos pedidos (pruebas). */
    soloPedidos?: readonly string[];
  } = {},
): Promise<{ pedidos: number }> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const vencidos = await tx
      .select({ id: pedidoMensaje.id })
      .from(pedidoMensaje)
      .where(
        and(
          eq(pedidoMensaje.estado, "esperando_pago"),
          lte(pedidoMensaje.venceEn, ahora),
          opciones.soloPedidos ? inArray(pedidoMensaje.id, [...opciones.soloPedidos]) : undefined,
        ),
      )
      .for("update", { skipLocked: true });
    const ids = vencidos.map((v) => v.id);
    if (ids.length === 0) return { pedidos: 0 };
    await tx
      .update(reservaStock)
      .set({ estado: "vencida", updatedAt: ahora })
      .where(
        and(
          eq(reservaStock.origen, "pedido_mensaje"),
          inArray(reservaStock.origenId, ids),
          eq(reservaStock.estado, "activa"),
        ),
      );
    await tx
      .update(pedidoMensaje)
      .set({ estado: "vencido", updatedAt: ahora })
      .where(inArray(pedidoMensaje.id, ids));
    for (const id of ids) {
      await liberarUsoDePedido(tx, id, ahora);
      await liberarCanjesDelPedido(tx, { pedidoMensajeId: id }, ahora);
    }
    await tx.insert(pedidoMensajeEstado).values(
      ids.map((id) => ({
        pedidoId: id,
        estado: "vencido" as const,
        usuarioId: null,
        createdAt: ahora,
      })),
    );
    return { pedidos: ids.length };
  });
}

// --- Lecturas ----------------------------------------------------------------------------

export const esquemaFiltrosPedidos = z.object({
  estado: z
    .enum(["nuevo", "esperando_pago", "pagado", "despachado", "vencido", "cancelado"])
    .optional(),
  canal: z.enum(["whatsapp", "instagram", "telefono"]).optional(),
  atendidoPor: z.uuid().optional(),
});
export type FiltrosPedidos = z.input<typeof esquemaFiltrosPedidos>;

export interface PedidoDeLaBandeja {
  id: string;
  numero: string;
  canal: "whatsapp" | "instagram" | "telefono";
  estado: EstadoPedido;
  nombre: string;
  entrega: "despacho" | "recojo";
  atendidoPor: string;
  atendidoPorNombre: string;
  venceEn: Date | null;
  createdAt: Date;
  total: string;
}

/** La bandeja, filtrada en el servidor según el rol (sección 10). */
export async function listarPedidos(
  actor: Actor,
  filtros: FiltrosPedidos,
): Promise<PedidoDeLaBandeja[]> {
  const f = esquemaFiltrosPedidos.parse(filtros);
  const ahora = new Date();
  const locales = localesPermitidos(actor, "pedidos.ver", ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("pedidos.ver", "rol");
  }
  const condiciones = [];
  if (f.estado) condiciones.push(eq(pedidoMensaje.estado, f.estado));
  if (f.canal) condiciones.push(eq(pedidoMensaje.canal, f.canal));
  if (f.atendidoPor) condiciones.push(eq(pedidoMensaje.atendidoPor, f.atendidoPor));
  if (actor.rol === "ventas_online") condiciones.push(eq(pedidoMensaje.atendidoPor, actor.id));
  if (locales !== "todos") {
    condiciones.push(
      or(
        inArray(almacen.localId, [...locales]),
        inArray(pedidoMensaje.localRecojoId, [...locales]),
      ),
    );
  }
  const filas = await obtenerDb()
    .select({
      id: pedidoMensaje.id,
      numero: pedidoMensaje.numero,
      canal: pedidoMensaje.canal,
      estado: pedidoMensaje.estado,
      nombre: pedidoMensaje.nombre,
      entrega: pedidoMensaje.entrega,
      atendidoPor: pedidoMensaje.atendidoPor,
      atendidoPorNombre: usuario.name,
      venceEn: pedidoMensaje.venceEn,
      createdAt: pedidoMensaje.createdAt,
      total: sql<string>`(
        select coalesce(sum(l.total), 0) from erp.pedido_mensaje_linea l where l.pedido_id = ${pedidoMensaje.id}
      ) + ${pedidoMensaje.costoEnvio} - ${pedidoMensaje.descuentoEnvio}`,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .innerJoin(usuario, eq(usuario.id, pedidoMensaje.atendidoPor))
    .where(and(...condiciones))
    .orderBy(desc(pedidoMensaje.createdAt))
    .limit(200);
  return filas.map((r) => ({ ...r, total: aTexto(monto(String(r.total))) }));
}

export interface DetallePedido {
  id: string;
  /** Pagado y sin salir: las unidades con serie que hay que escanear al despachar (garantias.md 4.4). */
  seriesPorAsignar: SeriePorAsignar[];
  numero: string;
  canal: "whatsapp" | "instagram" | "telefono";
  estado: EstadoPedido;
  tipoComprobante: "01" | "03";
  entrega: "despacho" | "recojo";
  almacenOrigenId: string;
  almacenOrigenNombre: string;
  localRecojoId: string | null;
  localRecojoNombre: string | null;
  cliente: { id: string; nombre: string; numeroDocumento: string } | null;
  nombre: string;
  telefono: string;
  direccion: string | null;
  distrito: string | null;
  costoEnvio: string;
  /** El cupón del pedido (sus líneas llevan el motivo `cupon`; el envío gratis, `descuentoEnvio`). */
  cupon: { codigo: string } | null;
  atendidoPor: string;
  atendidoPorNombre: string;
  venceEn: Date | null;
  motivoCancelacion: string | null;
  lineas: {
    skuId: string;
    codigoSku: string;
    descripcion: string;
    cantidad: number;
    precioUnitario: string;
    descuento: string;
    descuentoMotivo: MotivoDescuentoLinea | null;
    descuentoMotivoTexto: string | null;
    total: string;
  }[];
  /** El canje de puntos reservado o aplicado; los totales ya lo restan (las líneas, no). */
  canjePuntos: { puntos: number; monto: string } | null;
  totales: ReturnType<typeof totalesGuardados>;
  /** El pago confirmado (Yape o Plin), si ya se confirmó. */
  pago: {
    medio: "yape" | "plin";
    numeroOperacion: string;
    monto: string;
    pagadoEn: Date;
    confirmadoPorNombre: string | null;
    confirmadoEn: Date;
  } | null;
  /** El comprobante de la venta (con su estado ante SUNAT) y las notas de crédito que lo corrigen. */
  comprobante: {
    id: string;
    numero: string;
    tipo: "01" | "03";
    estadoSunat: "pendiente" | "enviado" | "aceptado" | "observado" | "rechazado" | "de_baja";
    porDarDeBaja: boolean;
    notasDeCredito: {
      id: string;
      numero: string;
      estadoSunat: "pendiente" | "enviado" | "aceptado" | "observado" | "rechazado" | "de_baja";
      porDarDeBaja: boolean;
    }[];
  } | null;
  /** Cuándo y quién lo despachó (o entregó el recojo), y el courier y la guía de un despacho. */
  despacho: {
    courier: string | null;
    guia: string | null;
    despachadoPorNombre: string | null;
    despachadoEn: Date;
  } | null;
  historial: {
    estado: EstadoPedido;
    usuarioId: string | null;
    /** Nulo cuando lo hizo el sistema (la tarea que vence las reservas). */
    usuarioNombre: string | null;
    fecha: Date;
  }[];
}

/** Un pedido con sus líneas y su historial. Los datos de entrega son personales (Ley 29733). */
export async function obtenerPedido(actor: Actor, pedidoId: string): Promise<DetallePedido> {
  const db = obtenerDb();
  const ahora = new Date();
  const [p] = await db
    .select({ pedido: pedidoMensaje, localOrigenId: almacen.localId })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.id, pedidoId));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_ENCONTRADO", "No se encontró el pedido.");
  autorizarSobrePedido(
    actor,
    "pedidos.ver",
    {
      atendidoPor: p.pedido.atendidoPor,
      localOrigenId: p.localOrigenId,
      localRecojoId: p.pedido.localRecojoId,
    },
    ahora,
  );
  const lineas = await db
    .select()
    .from(pedidoMensajeLinea)
    .where(eq(pedidoMensajeLinea.pedidoId, pedidoId))
    .orderBy(pedidoMensajeLinea.createdAt, pedidoMensajeLinea.id);
  const historial = await db
    .select()
    .from(pedidoMensajeEstado)
    .where(eq(pedidoMensajeEstado.pedidoId, pedidoId))
    // Por id (UUID v7, en orden de inserción): la hora puede ser la de una prueba o un reloj atrasado.
    .orderBy(pedidoMensajeEstado.id);
  const comprador = p.pedido.clienteId
    ? ((
        await db
          .select({
            id: cliente.id,
            nombre: cliente.nombre,
            numeroDocumento: cliente.numeroDocumento,
          })
          .from(cliente)
          .where(eq(cliente.id, p.pedido.clienteId))
      )[0] ?? null)
    : null;
  const e = p.pedido;
  const skus = await leerSkusParaVenta(
    db,
    lineas.map((l) => l.skuId),
  );
  const codigos = new Map(
    (
      await db
        .select({ id: sku.id, codigo: sku.codigoSku })
        .from(sku)
        .where(
          inArray(
            sku.id,
            lineas.map((l) => l.skuId),
          ),
        )
    ).map((c) => [c.id, c.codigo]),
  );
  const [pagoFila] = await db
    .select()
    .from(pedidoMensajePago)
    .where(eq(pedidoMensajePago.pedidoId, pedidoId));
  const [original] = e.ventaId
    ? await db.select().from(comprobante).where(eq(comprobante.ventaId, e.ventaId))
    : [];
  const notas = original
    ? await db
        .select()
        .from(comprobante)
        .where(
          and(
            eq(comprobante.tipoDocumento, "07"),
            eq(comprobante.comprobanteReferenciaId, original.id),
          ),
        )
        .orderBy(comprobante.correlativo)
    : [];
  const usuarioIds = [
    ...new Set([
      e.atendidoPor,
      ...historial.flatMap((h) => h.usuarioId ?? []),
      ...(pagoFila?.confirmadoPor ? [pagoFila.confirmadoPor] : []),
      ...(e.despachadoPor ? [e.despachadoPor] : []),
    ]),
  ];
  const nombres = new Map(
    (
      await db
        .select({ id: usuario.id, nombre: usuario.name })
        .from(usuario)
        .where(inArray(usuario.id, usuarioIds))
    ).map((u) => [u.id, u.nombre]),
  );
  // El canje de puntos del pedido (reservado o ya aplicado) entra en sus totales (7.1c-3). Un
  // pedido vencido muestra el que tenía al enviarse a pago: es lo que pagará la cliente (PP-7).
  const canje =
    e.estado === "vencido"
      ? await canjeDelEnvioAPago(db, e.id, e.enviadoAPagoEn)
      : await canjeVigenteDelPedido(db, e.id);
  const [origen] = await db
    .select({ nombre: almacen.nombre })
    .from(almacen)
    .where(eq(almacen.id, e.almacenOrigenId));
  const [recojo] = e.localRecojoId
    ? await db.select({ nombre: local.nombre }).from(local).where(eq(local.id, e.localRecojoId))
    : [];
  return {
    seriesPorAsignar: await seriesPorAsignarDeVenta(db, e.ventaId),
    id: e.id,
    numero: e.numero,
    canal: e.canal,
    estado: e.estado,
    tipoComprobante: e.tipoComprobante,
    entrega: e.entrega,
    almacenOrigenId: e.almacenOrigenId,
    almacenOrigenNombre: origen?.nombre ?? "",
    localRecojoId: e.localRecojoId,
    localRecojoNombre: recojo?.nombre ?? null,
    cliente: comprador,
    nombre: e.nombre,
    telefono: e.telefono,
    direccion: e.direccion,
    distrito: e.distrito,
    costoEnvio: e.costoEnvio,
    cupon: e.cuponId ? { codigo: (await leerCupon(db, e.cuponId)).codigo } : null,
    atendidoPor: e.atendidoPor,
    atendidoPorNombre: nombres.get(e.atendidoPor) ?? "",
    venceEn: e.venceEn,
    motivoCancelacion: e.motivoCancelacion,
    lineas: lineas.map((l) => ({
      skuId: l.skuId,
      codigoSku: codigos.get(l.skuId) ?? l.skuId,
      descripcion: skus.get(l.skuId)?.descripcion ?? l.skuId,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      descuento: l.descuento,
      descuentoMotivo: l.descuentoMotivo,
      descuentoMotivoTexto: l.descuentoMotivoTexto,
      total: l.total,
    })),
    canjePuntos: canje ? { puntos: canje.puntos, monto: canje.monto } : null,
    totales: totalesGuardados(lineasConCanje(lineas, canje), e.costoEnvio, e.descuentoEnvio),
    pago: pagoFila
      ? {
          medio: pagoFila.medio,
          numeroOperacion: pagoFila.numeroOperacion,
          monto: pagoFila.monto,
          pagadoEn: pagoFila.pagadoEn,
          confirmadoPorNombre: pagoFila.confirmadoPor
            ? (nombres.get(pagoFila.confirmadoPor) ?? null)
            : null,
          confirmadoEn: pagoFila.confirmadoEn,
        }
      : null,
    comprobante: original
      ? {
          id: original.id,
          numero: `${original.serie}-${String(original.correlativo)}`,
          tipo: original.tipoDocumento as "01" | "03",
          estadoSunat: original.estadoSunat,
          porDarDeBaja: original.porDarDeBaja,
          notasDeCredito: notas.map((n) => ({
            id: n.id,
            numero: `${n.serie}-${String(n.correlativo)}`,
            estadoSunat: n.estadoSunat,
            porDarDeBaja: n.porDarDeBaja,
          })),
        }
      : null,
    despacho: e.despachadoEn
      ? {
          courier: e.courier,
          guia: e.guiaCourier,
          despachadoPorNombre: e.despachadoPor ? (nombres.get(e.despachadoPor) ?? null) : null,
          despachadoEn: e.despachadoEn,
        }
      : null,
    historial: historial.map((h) => ({
      estado: h.estado,
      usuarioId: h.usuarioId,
      usuarioNombre: h.usuarioId ? (nombres.get(h.usuarioId) ?? null) : null,
      fecha: h.createdAt,
    })),
  };
}

/**
 * El mensaje de pago de un pedido que espera pago y no venció, para volver a copiarlo en el chat.
 * `null` si el pedido está en otro estado. Lo ve quien puede ver el pedido (`pedidos.ver`).
 */
export async function textoDePagoDelPedido(
  actor: Actor,
  pedidoId: string,
  opciones: { ahora?: Date } = {},
): Promise<string | null> {
  const ahora = opciones.ahora ?? new Date();
  const db = obtenerDb();
  const detalle = await obtenerPedido(actor, pedidoId);
  if (detalle.estado !== "esperando_pago" || detalle.venceEn === null) return null;
  if (detalle.venceEn.getTime() <= ahora.getTime()) return null;
  const [cuentas] = await db
    .select({ yape: empresa.yapeNumero, plin: empresa.plinNumero })
    .from(empresa);
  return textoMensajePago({
    numero: detalle.numero,
    total: detalle.totales.total,
    venceEn: detalle.venceEn,
    yape: cuentas?.yape ?? null,
    plin: cuentas?.plin ?? null,
    entrega: detalle.entrega,
  });
}
