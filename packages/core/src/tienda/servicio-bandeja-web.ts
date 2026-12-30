// Los pedidos web en la bandeja de «Pedidos» (docs/modulos/pedido-web.md, sección 8; entrega 4.2).
// Solo lectura: en esta ola no hay acciones sobre un pedido web (PW9). La encargada y la vendedora
// ven los de su tienda (salen de su almacén o se recogen ahí); los roles con `pedidos.ver` en
// todos los locales, todos. Los datos de la clienta son personales (Ley 29733): solo en el detalle.
import { seriesPorAsignarDeVenta, type SeriePorAsignar } from "../series/servicio";
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  comprobante,
  cupon,
  local,
  pedidoWeb,
  pedidoWebLinea,
  sku,
  usuario,
} from "@aspire/db/schema";
import { aliasedTable, and, desc, eq, inArray, or, type SQL } from "drizzle-orm";
import { autorizar, ErrorNoAutorizado, localesPermitidos, type Actor } from "../acceso";
import { aTexto, monto, restar, sumar } from "../dinero";
import { destinoDeUbigeo, nombreDeDestino } from "../envios/reglas";
import { ErrorDeNegocio, esErrorDeNegocio } from "../errores";
import { leerSkusParaVenta } from "../ventas/servicio-lineas";
import { cancelacionRecojoEn, recordatorioRecojoEn } from "./pago-web";
import type { MotivoCancelacionWeb } from "./pedido-web";
import {
  listarPedidos,
  type FiltrosPedidos,
  type PedidoDeLaBandeja,
} from "../pedidos/servicio-pedidos";

export type EstadoPedidoWebBandeja = (typeof pedidoWeb.estado.enumValues)[number];

/** Una tarjeta de la bandeja: del chat o de la web. */
export type TarjetaDeBandeja =
  | (PedidoDeLaBandeja & { origen: "mensaje" })
  | {
      origen: "web";
      id: string;
      numero: string;
      canal: "web";
      estado: EstadoPedidoWebBandeja;
      nombre: string;
      entrega: "despacho" | "recojo";
      atendidoPor: null;
      atendidoPorNombre: null;
      venceEn: Date | null;
      createdAt: Date;
      total: string;
    };

export interface FiltrosBandeja {
  estado?: Exclude<FiltrosPedidos["estado"], undefined>;
  canal?: "whatsapp" | "instagram" | "facebook" | "telefono" | "web";
  atendidoPor?: string;
}

function nombreDelUbigeo(ubigeo: string): string | null {
  try {
    return nombreDeDestino(destinoDeUbigeo(ubigeo));
  } catch (e) {
    if (esErrorDeNegocio(e)) return null;
    throw e;
  }
}

const localOrigen = aliasedTable(local, "local_origen");

/** Condición de visibilidad por local (o ninguna si ve todos). */
function visibles(actor: Actor, ahora: Date): SQL | undefined {
  const locales = localesPermitidos(actor, "pedidos.ver", ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("pedidos.ver", "rol");
  }
  if (locales === "todos") return undefined;
  return or(inArray(almacen.localId, [...locales]), inArray(pedidoWeb.localRecojoId, [...locales]));
}

/** Los pedidos web que el actor puede ver, del más nuevo al más viejo (como la bandeja del chat). */
export async function listarPedidosWeb(
  actor: Actor,
  filtros: { estado?: EstadoPedidoWebBandeja } = {},
  ahora: Date = new Date(),
): Promise<Extract<TarjetaDeBandeja, { origen: "web" }>[]> {
  const condiciones = [visibles(actor, ahora)];
  if (filtros.estado) condiciones.push(eq(pedidoWeb.estado, filtros.estado));
  const filas = await obtenerDb()
    .select({
      id: pedidoWeb.id,
      numero: pedidoWeb.numero,
      estado: pedidoWeb.estado,
      nombre: pedidoWeb.nombre,
      entrega: pedidoWeb.entrega,
      venceEn: pedidoWeb.venceEn,
      createdAt: pedidoWeb.createdAt,
      total: pedidoWeb.total,
    })
    .from(pedidoWeb)
    .innerJoin(almacen, eq(almacen.id, pedidoWeb.almacenOrigenId))
    .where(and(...condiciones))
    .orderBy(desc(pedidoWeb.createdAt))
    .limit(200);
  return filas.map((f) => ({
    ...f,
    origen: "web" as const,
    canal: "web" as const,
    atendidoPor: null,
    atendidoPorNombre: null,
    // Solo un pedido que espera pago muestra cuánto le queda.
    venceEn: f.estado === "esperando_pago" ? f.venceEn : null,
  }));
}

/**
 * La bandeja completa: los pedidos del chat (`listarPedidos`, con sus reglas) y los de la web.
 * El filtro por canal elige uno de los dos; el de «atendido por» deja solo los del chat (en la web
 * no hay vendedora). `ventas_online` ve todos los web, sin acciones (sección 8).
 */
export async function listarBandeja(
  actor: Actor,
  filtros: FiltrosBandeja = {},
  ahora: Date = new Date(),
): Promise<TarjetaDeBandeja[]> {
  const { canal, estado, atendidoPor } = filtros;
  const delChat =
    canal === "web"
      ? []
      : (await listarPedidos(actor, { estado, canal, atendidoPor })).map((p) => ({
          ...p,
          origen: "mensaje" as const,
        }));
  const deLaWeb =
    (canal === undefined || canal === "web") && atendidoPor === undefined
      ? estado === "nuevo"
        ? [] // un pedido web nace esperando el pago (regla 7)
        : await listarPedidosWeb(actor, { estado }, ahora)
      : [];
  return [...delChat, ...deLaWeb]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 200);
}

type EstadoSunatWeb = typeof comprobante.$inferSelect.estadoSunat;

export interface DetallePedidoWeb {
  id: string;
  /** Pagado y sin salir: las unidades con serie que hay que escanear al despachar (garantias.md 4.4). */
  seriesPorAsignar: SeriePorAsignar[];
  numero: string;
  pedidoTiendaId: string;
  estado: EstadoPedidoWebBandeja;
  cliente: {
    tipoDocumento: string;
    numeroDocumento: string;
    nombre: string;
    correo: string;
    telefono: string;
  };
  tipoComprobante: "01" | "03";
  razonSocial: string | null;
  entrega: "despacho" | "recojo";
  direccion: string | null;
  referencia: string | null;
  ubigeo: string | null;
  /** El distrito (Lima y Callao) o el departamento del ubigeo, para leerlo sin el código. */
  destino: string | null;
  localRecojoNombre: string | null;
  /** El local de recojo (solo recojo): quién entrega y dónde se ve el aviso. */
  localRecojoId: string | null;
  almacenOrigenNombre: string;
  /** De qué local sale el pedido y si es una tienda o el central: decide quién lo despacha. */
  origen: { localId: string | null; tipoLocal: string | null };
  cupon: { codigo: string } | null;
  lineas: {
    skuId: string;
    codigoSku: string;
    descripcion: string;
    cantidad: number;
    precioUnitario: string;
    descuento: string;
    total: string;
  }[];
  /** Suma de las líneas, ya con el cupón. */
  totalProductos: string;
  costoEnvio: string;
  descuentoEnvio: string;
  /** Lo que paga de envío: costo − descuento. */
  envio: string;
  motivoEnvio: "tarifa" | "monto" | "cupon" | "recojo";
  total: string;
  venceEn: Date;
  createdAt: Date;
  motivoCancelacion: MotivoCancelacionWeb | null;
  canceladoEn: Date | null;
  /** Desde que se confirmó el pago por la pasarela; nulo si aún no se paga. */
  pago: { pagadoEn: Date } | null;
  /** El comprobante de la venta y las notas de crédito que lo corrigen. */
  comprobante: {
    id: string;
    numero: string;
    tipo: "01" | "03";
    estadoSunat: EstadoSunatWeb;
    porDarDeBaja: boolean;
    notasDeCredito: {
      id: string;
      numero: string;
      estadoSunat: EstadoSunatWeb;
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
  /**
   * Un recojo pagado: cuándo se cancela solo (22:00 del día 7) y cuándo sale el recordatorio
   * (día 5); `recordatorioEnviadoEn` es nulo hasta que el worker lo manda.
   */
  recojo: { cancelaEn: Date; recordatorioEn: Date; recordatorioEnviadoEn: Date | null } | null;
}

/** El detalle de un pedido web, solo lectura (PW9). Lo autoriza el servidor (PW-51 a PW-53). */
export async function obtenerPedidoWeb(
  actor: Actor,
  id: string,
  ahora: Date = new Date(),
): Promise<DetallePedidoWeb> {
  const db = obtenerDb();
  const localRecojo = aliasedTable(local, "local_recojo");
  const [p] = await db
    .select({
      pedido: pedidoWeb,
      localOrigenId: almacen.localId,
      almacenNombre: almacen.nombre,
      localOrigenNombre: localOrigen.nombre,
      localOrigenTipo: localOrigen.tipo,
      localRecojoNombre: localRecojo.nombre,
      cuponCodigo: cupon.codigo,
    })
    .from(pedidoWeb)
    .innerJoin(almacen, eq(almacen.id, pedidoWeb.almacenOrigenId))
    .leftJoin(localOrigen, eq(localOrigen.id, almacen.localId))
    .leftJoin(localRecojo, eq(localRecojo.id, pedidoWeb.localRecojoId))
    .leftJoin(cupon, eq(cupon.id, pedidoWeb.cuponId))
    .where(eq(pedidoWeb.id, id));
  // Sin permiso, la misma respuesta que si no existe no sirve: primero se autoriza el rol.
  const locales = localesPermitidos(actor, "pedidos.ver", ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("pedidos.ver", "rol");
  }
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_ENCONTRADO", "No se encontró el pedido.");
  if (locales === "todos") {
    autorizar(actor, "pedidos.ver", { ahora });
  } else {
    const propio = [p.localOrigenId, p.pedido.localRecojoId].find(
      (l) => l !== null && locales.includes(l),
    );
    autorizar(actor, "pedidos.ver", { localId: propio ?? p.localOrigenId ?? "", ahora });
  }
  const filas = await db
    .select({
      skuId: pedidoWebLinea.skuId,
      codigoSku: sku.codigoSku,
      cantidad: pedidoWebLinea.cantidad,
      precioUnitario: pedidoWebLinea.precioUnitario,
      descuento: pedidoWebLinea.descuento,
      total: pedidoWebLinea.total,
    })
    .from(pedidoWebLinea)
    .innerJoin(sku, eq(sku.id, pedidoWebLinea.skuId))
    .where(eq(pedidoWebLinea.pedidoId, id))
    .orderBy(pedidoWebLinea.id);
  const skus = await leerSkusParaVenta(
    db,
    filas.map((l) => l.skuId),
  );
  const lineas = filas.map((l) => ({
    ...l,
    descripcion: skus.get(l.skuId)?.descripcion ?? l.codigoSku,
  }));
  const x = p.pedido;
  const [original] = x.ventaId
    ? await db.select().from(comprobante).where(eq(comprobante.ventaId, x.ventaId))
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
  const [quien] = x.despachadoPor
    ? await db.select({ nombre: usuario.name }).from(usuario).where(eq(usuario.id, x.despachadoPor))
    : [];
  const numeroDe = (c: { serie: string; correlativo: number }) =>
    `${c.serie}-${String(c.correlativo)}`;
  return {
    seriesPorAsignar: await seriesPorAsignarDeVenta(db, x.ventaId),
    id: x.id,
    numero: x.numero,
    pedidoTiendaId: x.pedidoTiendaId,
    estado: x.estado,
    cliente: {
      tipoDocumento: x.tipoDocumento,
      numeroDocumento: x.numeroDocumento,
      nombre: x.nombre,
      correo: x.correo,
      telefono: x.telefono,
    },
    tipoComprobante: x.tipoComprobante,
    razonSocial: x.razonSocial,
    entrega: x.entrega,
    direccion: x.direccion,
    referencia: x.referencia,
    ubigeo: x.ubigeo,
    destino: x.ubigeo ? nombreDelUbigeo(x.ubigeo) : null,
    localRecojoNombre: p.localRecojoNombre,
    localRecojoId: x.localRecojoId,
    almacenOrigenNombre: p.localOrigenNombre
      ? `${p.almacenNombre} (${p.localOrigenNombre})`
      : p.almacenNombre,
    origen: { localId: p.localOrigenId, tipoLocal: p.localOrigenTipo },
    cupon: p.cuponCodigo ? { codigo: p.cuponCodigo } : null,
    lineas,
    totalProductos: aTexto(sumar(monto("0"), ...lineas.map((l) => monto(l.total)))),
    costoEnvio: x.costoEnvio,
    descuentoEnvio: x.descuentoEnvio,
    envio: aTexto(restar(monto(x.costoEnvio), monto(x.descuentoEnvio))),
    motivoEnvio: x.motivoEnvio,
    total: x.total,
    venceEn: x.venceEn,
    createdAt: x.createdAt,
    motivoCancelacion: x.motivoCancelacion,
    canceladoEn: x.canceladoEn,
    pago: x.pagadoEn ? { pagadoEn: x.pagadoEn } : null,
    comprobante: original
      ? {
          id: original.id,
          numero: numeroDe(original),
          tipo: original.tipoDocumento as "01" | "03",
          estadoSunat: original.estadoSunat,
          porDarDeBaja: original.porDarDeBaja,
          notasDeCredito: notas.map((n) => ({
            id: n.id,
            numero: numeroDe(n),
            estadoSunat: n.estadoSunat,
            porDarDeBaja: n.porDarDeBaja,
          })),
        }
      : null,
    despacho: x.despachadoEn
      ? {
          courier: x.courier,
          guia: x.guiaCourier,
          despachadoPorNombre: quien?.nombre ?? null,
          despachadoEn: x.despachadoEn,
        }
      : null,
    recojo:
      x.entrega === "recojo" && x.pagadoEn
        ? {
            cancelaEn: cancelacionRecojoEn(x.pagadoEn),
            recordatorioEn: recordatorioRecojoEn(x.pagadoEn),
            recordatorioEnviadoEn: x.recordatorioRecojoEn,
          }
        : null,
  };
}
