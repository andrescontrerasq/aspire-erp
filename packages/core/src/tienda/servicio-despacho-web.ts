// Despacho, recojo y cancelación del pedido web ya pagado (docs/modulos/pago-web.md, sección 5.3,
// DW-01 a DW-10; entrega 5.2a). La salida de stock ocurrió al confirmar el pago (regla 4): aquí
// despachar y entregar no mueven el kardex; cancelar sí lo devuelve.
//
// - `despacharPedidoWeb`: del central con `pedidos.despachar`; de una tienda con
//   `pedidos.despachar_tienda` en el local del almacén de salida (DW-01, DW-02). Encola el correo
//   `pedido_despachado` en la misma transacción.
// - `entregarRecojoWeb`: `pedidos.entregar_recojo` en el local de recojo (DW-04).
// - `cancelarPedidoWebPagado` (DW-08) y `cancelarRecojosVencidos` (worker, DW-06): nota de crédito
//   01 por el total con la serie del local web, el stock de vuelta al costo de la venta, la
//   devolución por la pasarela `pendiente` (la manda `mandarDevolucionesPendientes`) y el correo
//   `pedido_cancelado`. La automática va sin usuario (ADR 0021, motivo `recojo_vencido`).
// - `recordarRecojosWeb` (worker, DW-05, CO-08): el correo del día 5, una sola vez.
//
// Orden de los candados (ADR 0010): pedido → venta → existencias → serie.
// Los registros y la auditoría no llevan datos personales de la clienta.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  local,
  pagoPasarela,
  pedidoWeb,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { autorizar, ErrorNoAutorizado, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { puntosAlDevolver } from "../puntos/servicio-venta";
import type { Tx } from "../catalogo/productos";
import { ErrorDeNegocio, exigir } from "../errores";
import { bloquearExistencias, registrarMovimientos } from "../inventario/servicio-kardex";
import { asignarSeriesDeVenta } from "../series/servicio";
import { tomarCorrelativoDeLocal } from "../ventas/servicio-correlativo";
import { recojoVencido, recordatorioRecojoEn } from "./pago-web";
import { encolarCorreoPedido } from "./servicio-correo";

/** Largo máximo de lo que se escribe a mano (courier, guía, motivo). */
const LARGO_COURIER = 80;
const LARGO_GUIA = 60;
const LARGO_MOTIVO = 300;
const DIA_MS = 24 * 3600_000;

type PedidoBloqueado = typeof pedidoWeb.$inferSelect;

async function bloquearPedidoWeb(tx: Tx, id: string): Promise<PedidoBloqueado> {
  const [p] = await tx.select().from(pedidoWeb).where(eq(pedidoWeb.id, id)).for("update");
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido web no existe.");
  return p;
}

function exigirPagado(p: PedidoBloqueado): string {
  if (p.estado === "despachado") {
    throw new ErrorDeNegocio(
      "PEDIDO_YA_SALIO",
      "Este pedido ya salió: una devolución se registra en la caja de una tienda.",
    );
  }
  if (p.estado !== "pagado" || p.ventaId === null) {
    throw new ErrorDeNegocio("PEDIDO_NO_PAGADO", "Solo se atiende un pedido web pagado.");
  }
  return p.ventaId;
}

// ═════════════════════════════════════════════════ Despachar (DW-01, DW-02)

export interface DatosDespachoWeb {
  /** Courier o motorizado que lleva el pedido. */
  courier: string;
  /** Número de guía del courier. */
  guia: string;
  /** Las series de lo que va en el paquete, por SKU con serie (garantias.md 4.4). */
  series?: Readonly<Record<string, readonly string[]>>;
}

/** El local del almacén de salida y si es una tienda (o el central). */
async function localDelAlmacen(tx: Tx, almacenId: string) {
  const [fila] = await tx
    .select({ localId: local.id, tipo: local.tipo })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(eq(almacen.id, almacenId));
  if (!fila) throw new Error(`El almacén ${almacenId} no tiene local.`);
  return fila;
}

/**
 * Autoriza el despacho según de dónde sale: de una tienda, `pedidos.despachar_tienda` en ese
 * local; del central, `pedidos.despachar` (DW-02: operaciones no despacha lo de una tienda ni la
 * encargada lo del central).
 */
async function autorizarDespacho(tx: Tx, actor: Actor, p: PedidoBloqueado, ahora: Date) {
  const salida = await localDelAlmacen(tx, p.almacenOrigenId);
  if (salida.tipo === "tienda") {
    autorizar(actor, "pedidos.despachar_tienda", { localId: salida.localId, ahora });
  } else {
    autorizar(actor, "pedidos.despachar", { ahora });
  }
}

/**
 * Marca `despachado` un pedido web `pagado` a domicilio con courier y guía, y encola el correo
 * `pedido_despachado`. Lanza `NO_AUTORIZADO`, `PEDIDO_NO_EXISTE`, `ENTREGA_NO_ES_DESPACHO`,
 * `PEDIDO_NO_PAGADO`, `PEDIDO_YA_SALIO`, `COURIER_REQUERIDO` y `GUIA_REQUERIDA`.
 */
export async function despacharPedidoWeb(
  actor: Actor,
  pedidoId: string,
  datos: DatosDespachoWeb,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<void> {
  const ahora = opciones.ahora ?? new Date();
  // Antes de leer nada: quien no despacha en ningún lado no llega a la base.
  if (
    !puedeEnAlgunLocal(actor, "pedidos.despachar", ahora) &&
    !puedeEnAlgunLocal(actor, "pedidos.despachar_tienda", ahora)
  ) {
    throw new ErrorNoAutorizado("pedidos.despachar", "rol");
  }
  const courier = datos.courier.trim();
  const guia = datos.guia.trim();
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedidoWeb(tx, pedidoId);
    await autorizarDespacho(tx, actor, p, ahora);
    if (p.entrega !== "despacho") {
      throw new ErrorDeNegocio(
        "ENTREGA_NO_ES_DESPACHO",
        "Este pedido es un recojo: se entrega en la tienda.",
      );
    }
    const ventaId = exigirPagado(p);
    if (courier === "" || courier.length > LARGO_COURIER) {
      throw new ErrorDeNegocio("COURIER_REQUERIDO", "Anota el courier o motorizado.");
    }
    if (guia === "" || guia.length > LARGO_GUIA) {
      throw new ErrorDeNegocio("GUIA_REQUERIDA", "Anota el número de guía.");
    }
    // GS-12: no sale sin sus series.
    await asignarSeriesDeVenta(tx, {
      actorId: actor.id,
      ventaId,
      seriesPorSku: datos.series ?? {},
      fecha: ahora,
    });
    await tx
      .update(pedidoWeb)
      .set({
        estado: "despachado",
        courier,
        guiaCourier: guia,
        despachadoPor: actor.id,
        despachadoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(pedidoWeb.id, p.id));
    await encolarCorreoPedido(tx, {
      tipo: "pedido_despachado",
      pedidoWebId: p.id,
      para: p.correo,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "despachar",
      entidad: "pedido_web",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { pedido: p.numero, courier, guia },
      ip,
    });
  });
}

// ═════════════════════════════════════════════════ Entregar el recojo (DW-04, DW-07)

/**
 * Marca `despachado` un recojo `pagado`: la clienta lo retiró. `pedidos.entregar_recojo` en el
 * local de recojo (el admin, y la encargada o vendedora de ese local). Lanza `NO_AUTORIZADO`,
 * `PEDIDO_NO_EXISTE`, `ENTREGA_NO_ES_RECOJO`, `PEDIDO_NO_PAGADO` y `PEDIDO_YA_SALIO`.
 */
export async function entregarRecojoWeb(
  actor: Actor,
  pedidoId: string,
  ip: string | null,
  opciones: { ahora?: Date; series?: Readonly<Record<string, readonly string[]>> } = {},
): Promise<void> {
  const ahora = opciones.ahora ?? new Date();
  if (!puedeEnAlgunLocal(actor, "pedidos.entregar_recojo", ahora)) {
    throw new ErrorNoAutorizado("pedidos.entregar_recojo", "rol");
  }
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedidoWeb(tx, pedidoId);
    if (p.entrega !== "recojo" || p.localRecojoId === null) {
      // Un despacho no tiene local de recojo: se autoriza con el del almacén de salida.
      await autorizarDespacho(tx, actor, p, ahora);
      throw new ErrorDeNegocio(
        "ENTREGA_NO_ES_RECOJO",
        "Este pedido es un despacho a domicilio: no se entrega en tienda.",
      );
    }
    autorizar(actor, "pedidos.entregar_recojo", { localId: p.localRecojoId, ahora });
    await asignarSeriesDeVenta(tx, {
      actorId: actor.id,
      ventaId: exigirPagado(p),
      seriesPorSku: opciones.series ?? {},
      fecha: ahora,
    });
    await tx
      .update(pedidoWeb)
      .set({
        estado: "despachado",
        despachadoPor: actor.id,
        despachadoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(pedidoWeb.id, p.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "despachar",
      entidad: "pedido_web",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { pedido: p.numero, recojo: true },
      ip,
    });
  });
}

// ═════════════════════════════════════════════════ Cancelar un pedido pagado (DW-06, DW-08)

export interface PedidoWebCancelado {
  devolucionId: string;
  notaCreditoId: string;
  serie: string;
  correlativo: number;
  total: string;
  /** La fila `pago_pasarela` de la devolución, `pendiente`. */
  pagoDevolucionId: string;
}

/**
 * Anula la venta del pedido con una devolución total: nota de crédito 01 de la serie del local
 * web, el stock de vuelta al almacén de salida al costo de la venta (el envío no mueve stock), la
 * devolución por la pasarela `pendiente` por el total y el pedido `cancelado`. Sin `actorId` es la
 * cancelación automática del recojo (ADR 0021): devolución `recojo_vencido` y todo sin usuario.
 */
async function anularPedidoPagado(
  tx: Tx,
  p: PedidoBloqueado,
  d: { actorId: string | null; motivo: string | null; ahora: Date; ip: string | null },
): Promise<PedidoWebCancelado> {
  const { actorId, ahora } = d;
  const ventaId = exigirPagado(p);
  const automatica = actorId === null;

  // La venta se bloquea: nada más la devuelve mientras se cancela.
  const [vendida] = await tx
    .select({
      id: venta.id,
      localId: venta.localId,
      almacenId: venta.almacenId,
      canal: venta.canal,
      baseImponible: venta.baseImponible,
      igv: venta.igv,
      total: venta.total,
    })
    .from(venta)
    .where(eq(venta.id, ventaId))
    .for("update");
  if (vendida?.canal !== "web") throw new Error("El pedido web no tiene su venta web.");
  const yaDevuelta = await tx
    .select({ id: devolucion.id })
    .from(devolucion)
    .where(eq(devolucion.ventaId, vendida.id))
    .limit(1);
  if (yaDevuelta.length > 0) {
    throw new ErrorDeNegocio("VENTA_YA_DEVUELTA", "Esta venta ya tiene una devolución.");
  }
  // El cobro que pagó la venta: su transacción es la que se devuelve.
  const [cobro] = await tx
    .select({
      proveedor: pagoPasarela.proveedor,
      transaccionId: pagoPasarela.transaccionId,
      moneda: pagoPasarela.moneda,
    })
    .from(pagoPasarela)
    .where(
      and(
        eq(pagoPasarela.pedidoWebId, p.id),
        eq(pagoPasarela.tipo, "cobro"),
        eq(pagoPasarela.resultado, "pagado"),
      ),
    );
  if (!cobro) throw new Error(`El pedido ${p.numero} está pagado sin su cobro.`);

  const [original] = await tx.select().from(comprobante).where(eq(comprobante.ventaId, vendida.id));
  if (!original) throw new Error("La venta web no tiene comprobante.");
  const lineasVenta = await tx
    .select()
    .from(ventaLinea)
    .where(eq(ventaLinea.ventaId, vendida.id))
    .orderBy(asc(ventaLinea.createdAt), asc(ventaLinea.id));
  const lineasComprobante = await tx
    .select()
    .from(comprobanteLinea)
    .where(eq(comprobanteLinea.comprobanteId, original.id))
    .orderBy(asc(comprobanteLinea.createdAt), asc(comprobanteLinea.id));

  const existencias = await bloquearExistencias(
    tx,
    lineasVenta.flatMap((l) => (l.skuId ? [{ almacenId: vendida.almacenId, skuId: l.skuId }] : [])),
  );
  // La nota sale del local web (el de la venta), como la del chat sale del local virtual.
  const numero = await tomarCorrelativoDeLocal(tx, {
    localId: vendida.localId,
    tipo: "07",
    letra: original.tipoDocumento === "01" ? "F" : "B",
    ahora,
  });

  const devolucionId = randomUUID();
  await tx.insert(devolucion).values({
    id: devolucionId,
    ventaId: vendida.id,
    almacenId: vendida.almacenId,
    fecha: ahora,
    motivo: automatica ? "recojo_vencido" : "cancelacion",
    tipo: "total",
    condicionesConfirmadas: false,
    saldoVenceEn: null,
    reembolsoMedioPago: "pasarela",
    reembolsoMonto: vendida.total,
    // La transacción del cobro; la de la devolución queda en `pago_pasarela`.
    reembolsoNumeroOperacion: cobro.transaccionId,
    turnoCajaId: null,
    baseImponible: vendida.baseImponible,
    igv: vendida.igv,
    total: vendida.total,
    createdBy: actorId,
  });
  const lineaIds = lineasVenta.map(() => randomUUID());
  await tx.insert(devolucionLinea).values(
    lineasVenta.map((l, i) => ({
      id: lineaIds[i],
      devolucionId,
      ventaLineaId: l.id,
      cantidad: l.cantidad,
      costoUnitario: l.costoUnitario,
      baseImponible: l.baseImponible,
      igv: l.igv,
      total: l.total,
      createdAt: ahora,
    })),
  );

  const notaCreditoId = randomUUID();
  await tx.insert(comprobante).values({
    id: notaCreditoId,
    tipoDocumento: "07",
    serieId: numero.serieId,
    serie: numero.serie,
    correlativo: numero.correlativo,
    fechaEmision: diaEnLima(ahora),
    devolucionId,
    comprobanteReferenciaId: original.id,
    motivoNota: "01",
    clienteTipoDocumento: original.clienteTipoDocumento,
    clienteNumeroDocumento: original.clienteNumeroDocumento,
    clienteNombre: original.clienteNombre,
    clienteDireccion: original.clienteDireccion,
    baseImponible: vendida.baseImponible,
    igv: vendida.igv,
    total: vendida.total,
    createdBy: actorId,
  });
  await tx.insert(comprobanteLinea).values(
    lineasComprobante.map((l) => ({
      comprobanteId: notaCreditoId,
      skuId: l.skuId,
      descripcion: l.descripcion,
      unidadMedida: l.unidadMedida,
      cantidad: l.cantidad,
      valorUnitario: l.valorUnitario,
      precioUnitario: l.precioUnitario,
      afectacionIgv: l.afectacionIgv,
      baseImponible: l.baseImponible,
      igv: l.igv,
      total: l.total,
      createdAt: ahora,
    })),
  );

  // El stock vuelve al almacén de salida al costo de la venta (no al promedio de hoy).
  await registrarMovimientos(tx, {
    actorId,
    existencias,
    fecha: ahora,
    movimientos: lineasVenta.flatMap((l, i) =>
      l.skuId
        ? [
            {
              almacenId: vendida.almacenId,
              skuId: l.skuId,
              pedido: {
                tipo: "ingreso_devolucion" as const,
                cantidad: l.cantidad,
                costoUnitario: l.costoUnitario,
              },
              origen: {
                devolucionLineaId: exigir(lineaIds[i], "Falta el id de una línea devuelta."),
              },
              // Antes del despacho no hubo serie: se quita lo que estaba por asignar (4.4).
              seriesPorAsignar: true,
              ventaLineaSerie: l.id,
            },
          ]
        : [],
    ),
  });

  // Puntos: la cancelación devuelve todo (puntos.md, reglas 19 y 20).
  await puntosAlDevolver(tx, { devolucionId, ahora, actorId });

  // Regla 9: la devolución por la pasarela se pide en la misma transacción, enlazada a su
  // devolución de origen (0041). Sin `onConflict`: si algo ya se devolvió de este cobro, el tope de
  // la base la rechaza, y mejor que falle a que no se pida.
  const [pedida] = await tx
    .insert(pagoPasarela)
    .values({
      proveedor: cobro.proveedor,
      pedidoWebId: p.id,
      tipo: "devolucion",
      transaccionId: cobro.transaccionId,
      devolucionId,
      estado: "pendiente",
      monto: vendida.total,
      moneda: cobro.moneda,
      recibidoEn: ahora,
      createdAt: ahora,
      updatedAt: ahora,
    })
    .returning({ id: pagoPasarela.id });
  const pagoDevolucionId = exigir(pedida?.id, "No se pidió la devolución por la pasarela.");

  await tx
    .update(pedidoWeb)
    .set({
      estado: "cancelado",
      motivoCancelacion: automatica ? "recojo_vencido" : "cancelado_erp",
      canceladoEn: ahora,
      canceladoPor: actorId,
      devolucionId,
      updatedAt: ahora,
    })
    .where(eq(pedidoWeb.id, p.id));
  await encolarCorreoPedido(tx, {
    tipo: "pedido_cancelado",
    pedidoWebId: p.id,
    para: p.correo,
    ahora,
  });

  const notaTexto = `${numero.serie}-${String(numero.correlativo)}`;
  await registrarAuditoria(tx, {
    usuarioId: actorId,
    accion: "cancelar",
    entidad: "pedido_web",
    entidadId: p.id,
    antes: { estado: p.estado },
    despues: {
      pedido: p.numero,
      motivo: automatica ? "recojo_vencido" : "cancelado_erp",
      ...(d.motivo ? { detalle: d.motivo } : {}),
      notaCredito: notaTexto,
      total: vendida.total,
      devolucionPasarela: pagoDevolucionId,
    },
    ip: d.ip,
  });
  await registrarAuditoria(tx, {
    usuarioId: actorId,
    accion: "crear",
    entidad: "devolucion",
    entidadId: devolucionId,
    despues: {
      motivo: automatica ? "recojo_vencido" : "cancelacion",
      tipo: "total",
      total: vendida.total,
      notaCredito: notaTexto,
      reembolso: "pasarela",
    },
    ip: d.ip,
  });
  return {
    devolucionId,
    notaCreditoId,
    serie: numero.serie,
    correlativo: numero.correlativo,
    total: vendida.total,
    pagoDevolucionId,
  };
}

/**
 * DW-08: el `admin` o el `gerente` cancela un pedido web pagado que no salió, con motivo. Nota de
 * crédito 01, stock de vuelta, devolución por la pasarela pedida y pedido `cancelado` con
 * `cancelado_erp`. Lanza `NO_AUTORIZADO` (la encargada, por ejemplo), `MOTIVO_REQUERIDO`,
 * `PEDIDO_NO_EXISTE`, `PEDIDO_NO_PAGADO`, `PEDIDO_YA_SALIO` (DW-10) y `VENTA_YA_DEVUELTA`.
 */
export async function cancelarPedidoWebPagado(
  actor: Actor,
  pedidoId: string,
  datos: { motivo: string },
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<PedidoWebCancelado> {
  const ahora = opciones.ahora ?? new Date();
  autorizar(actor, "pedidos.cancelar_pagado", { ahora });
  const motivo = datos.motivo.trim();
  if (motivo === "" || motivo.length > LARGO_MOTIVO) {
    throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Escribe el motivo de la cancelación.");
  }
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedidoWeb(tx, pedidoId);
    return anularPedidoPagado(tx, p, { actorId: actor.id, motivo, ahora, ip });
  });
}

// ═════════════════════════════════════════════════ Tareas del worker (DW-05, DW-06, CO-08)

/** Recojos pagados sin entregar, pagados antes de `pagadoAntesDe` (filtro grueso en SQL). */
async function recojosPagados(
  pagadoAntesDe: Date,
  soloSinRecordar: boolean,
  limite: number,
  soloPedidos: readonly string[] | undefined,
) {
  return obtenerDb()
    .select({ id: pedidoWeb.id, pagadoEn: pedidoWeb.pagadoEn })
    .from(pedidoWeb)
    .where(
      and(
        eq(pedidoWeb.estado, "pagado"),
        eq(pedidoWeb.entrega, "recojo"),
        lte(pedidoWeb.pagadoEn, pagadoAntesDe),
        soloSinRecordar ? isNull(pedidoWeb.recordatorioRecojoEn) : undefined,
        soloPedidos ? inArray(pedidoWeb.id, [...soloPedidos]) : undefined,
      ),
    )
    .orderBy(asc(pedidoWeb.pagadoEn), asc(pedidoWeb.id))
    .limit(limite);
}

/**
 * DW-06 y DW-07: cancela los recojos que siguen sin retirar desde las 22:00 del día 7 (P12), cada
 * uno en su transacción y sin usuario (ADR 0021). Uno entregado antes (aunque sea a las 21:59) ya
 * no está `pagado` y no se toca. Un error de negocio en uno (por ejemplo, sin serie de notas) no
 * frena a los demás: se cuenta y se registra solo el id del pedido y el código, sin datos de la
 * clienta. Un error inesperado se lanza: la tarea del minuto siguiente lo reintenta.
 */
export async function cancelarRecojosVencidos(
  opciones: {
    ahora?: Date;
    limite?: number;
    registro?: (linea: string) => void;
    /** Limita la tarea a estos pedidos (pruebas). */
    soloPedidos?: readonly string[];
  } = {},
): Promise<{ cancelados: number; errores: number }> {
  const ahora = opciones.ahora ?? new Date();
  // El día 7 a las 22:00 siempre queda más de 6 días después del pago.
  const candidatos = await recojosPagados(
    new Date(ahora.getTime() - 6 * DIA_MS),
    false,
    opciones.limite ?? 50,
    opciones.soloPedidos,
  );
  let cancelados = 0;
  let errores = 0;
  for (const c of candidatos) {
    if (!c.pagadoEn || !recojoVencido(c.pagadoEn, ahora)) continue;
    try {
      const hecho = await obtenerDb().transaction(async (tx) => {
        const p = await bloquearPedidoWeb(tx, c.id);
        // Otro proceso pudo entregarlo o cancelarlo mientras tanto.
        if (p.estado !== "pagado" || p.entrega !== "recojo" || !p.pagadoEn) return null;
        if (!recojoVencido(p.pagadoEn, ahora)) return null;
        return anularPedidoPagado(tx, p, { actorId: null, motivo: null, ahora, ip: null });
      });
      if (hecho) {
        cancelados++;
        opciones.registro?.(`[recojo-web] pedido ${c.id} cancelado por recojo vencido`);
      }
    } catch (error) {
      errores++;
      const codigo = error instanceof ErrorDeNegocio ? error.codigo : "inesperado";
      opciones.registro?.(`[recojo-web] pedido ${c.id} no se pudo cancelar: ${codigo}`);
      if (!(error instanceof ErrorDeNegocio)) throw error;
    }
  }
  return { cancelados, errores };
}

/**
 * DW-05 y CO-08: el recordatorio del recojo sale el día 5 a las 10:00, una sola vez
 * (`recordatorio_recojo_en`), y no sale si ya se entregó (el pedido dejó de estar `pagado`) ni si
 * ya venció (lo cancela `cancelarRecojosVencidos`).
 */
export async function recordarRecojosWeb(
  opciones: { ahora?: Date; limite?: number; soloPedidos?: readonly string[] } = {},
): Promise<{ recordados: number }> {
  const ahora = opciones.ahora ?? new Date();
  // El día 5 a las 10:00 siempre queda más de 4 días después del pago.
  const candidatos = await recojosPagados(
    new Date(ahora.getTime() - 4 * DIA_MS),
    true,
    opciones.limite ?? 100,
    opciones.soloPedidos,
  );
  let recordados = 0;
  for (const c of candidatos) {
    if (!c.pagadoEn || recordatorioRecojoEn(c.pagadoEn).getTime() > ahora.getTime()) continue;
    if (recojoVencido(c.pagadoEn, ahora)) continue;
    const hecho = await obtenerDb().transaction(async (tx) => {
      const p = await bloquearPedidoWeb(tx, c.id);
      if (p.estado !== "pagado" || p.recordatorioRecojoEn !== null) return false;
      await tx
        .update(pedidoWeb)
        .set({ recordatorioRecojoEn: ahora, updatedAt: ahora })
        .where(eq(pedidoWeb.id, p.id));
      await encolarCorreoPedido(tx, {
        tipo: "recordatorio_recojo",
        pedidoWebId: p.id,
        para: p.correo,
        ahora,
      });
      return true;
    });
    if (hecho) recordados++;
  }
  return { recordados };
}
