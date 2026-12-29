// Confirmar el pago de un pedido por mensaje, entrega B2b (docs/modulos/pedidos-mensaje.md,
// secciones 6, 7 y 9). En una sola transacción nacen la venta, su comprobante `pendiente`, el pago
// y la salida de kardex, y la reserva se consume. El comprobante lo envía el worker, como en caja.
// Orden de los candados: pedido → cupón → existencias (ADR 0010) → serie.
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  local,
  pedidoMensaje,
  pedidoMensajeLinea,
  pedidoMensajePago,
  reservaStock,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { aTexto, comparar, monto, multiplicar, sumar } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { StockInsuficiente, type Faltante } from "../inventario/errores";
import {
  bloquearExistencias,
  clave,
  registrarMovimientos,
  type ExistenciasBloqueadas,
} from "../inventario/servicio-kardex";
import type { Tx } from "../catalogo/productos";
import { validarClienteComprobante } from "../ventas/comprobante";
import { desglosarTotal } from "../ventas/montos";
import { tomarCorrelativoDeLocal } from "../ventas/servicio-correlativo";
import {
  leerClienteParaVenta,
  leerSkusParaVenta,
  requisitosDeLinea,
  leerPoliticaDescuento,
} from "../ventas/servicio-lineas";
import {
  validarDisponibilidad,
  validarPagoPedido,
  validarTransicionPedido,
  venceEnReserva,
  type PagoPedido,
} from "./reglas";
import { aprobacionesDelPedido, coincideConLinea } from "./aprobaciones-db";
import { reservasActivasPorAlmacenSku } from "./reservas";
import { consumirUsoDePedido, leerCupon, liberarUsoDePedido } from "../cupones/servicio";
import { liberarCanjesDelPedido } from "../puntos/servicio";
import { registrarPuntosDeVenta, type CanjeDeVenta } from "../puntos/servicio-venta";
import {
  canjeDelEnvioAPago,
  lineasConCanje,
  reservarDeNuevoParaPagoTardio,
  tomarCanjeParaPago,
} from "../puntos/servicio-pedido";
import { esBajoCosto } from "../ventas/aprobaciones";
import {
  bloquearPedido,
  localDeOrigenActivo,
  registrarEstado,
  reservarUsoDelPedido,
  revalidarCuponDelPedido,
  totalesGuardados,
} from "./servicio-pedidos";

/** Lo que la persona que confirma lee en la aplicación o el extracto de la cuenta de la empresa. */
export interface DatosPago {
  medio: "yape" | "plin";
  numeroOperacion: string;
  monto: string;
  pagadoEn: Date;
}

export interface PagoConfirmado {
  ventaId: string;
  comprobanteId: string;
  tipoComprobante: "01" | "03";
  serie: string;
  correlativo: number;
  total: string;
}

export type ResultadoPagoTardio =
  ({ resultado: "pagado" } & PagoConfirmado) | { resultado: "cancelado"; motivo: string };

export const MOTIVO_PAGO_TARDIO_SIN_STOCK = "pago tardío sin stock";
/** Sección 16: el local de origen se desactivó antes de que llegara el pago tardío. */
export const MOTIVO_PAGO_TARDIO_TIENDA_DESACTIVADA = "pago tardío en tienda desactivada";
/** PP-7: los puntos del canje ya no estaban disponibles al llegar el pago tardío. */
export const MOTIVO_PAGO_TARDIO_SIN_PUNTOS = "pago tardío sin puntos";
const TOLERANCIA_RELOJ_MS = 60_000;

const errorOperacionRepetida = () =>
  new ErrorDeNegocio("OPERACION_REPETIDA", "Ese número de operación ya confirmó otro pedido.");

/**
 * OP-01: antes de cancelar un pago tardío, el número no puede ser el de otro pedido. Si no, un
 * error de digitación cancelaría este pedido y mandaría devolver un dinero ajeno.
 */
async function exigirOperacionSinUsar(tx: Tx, numeroOperacion: string): Promise<void> {
  const [usado] = await tx
    .select({ pedidoId: pedidoMensajePago.pedidoId })
    .from(pedidoMensajePago)
    .where(eq(pedidoMensajePago.numeroOperacion, numeroOperacion.trim()));
  if (usado) throw errorOperacionRepetida();
}

type PedidoBloqueado = Awaited<ReturnType<typeof bloquearPedido>>;
type LineaDePedido = typeof pedidoMensajeLinea.$inferSelect;

function estaVencido(p: PedidoBloqueado, ahora: Date): boolean {
  return (
    p.estado === "vencido" ||
    (p.estado === "esperando_pago" && p.venceEn !== null && p.venceEn.getTime() <= ahora.getTime())
  );
}

async function leerLineas(tx: Tx, pedidoId: string): Promise<LineaDePedido[]> {
  return tx
    .select()
    .from(pedidoMensajeLinea)
    .where(eq(pedidoMensajeLinea.pedidoId, pedidoId))
    .orderBy(pedidoMensajeLinea.createdAt, pedidoMensajeLinea.id);
}

/** El pago, antes de tocar nada: medio, operación, monto exacto y quién confirma. */
function validarPago(
  pago: DatosPago,
  p: PedidoBloqueado,
  total: string,
  actor: Actor,
  ahora: Date,
): void {
  const entrada: PagoPedido = {
    medio: pago.medio,
    numeroOperacion: pago.numeroOperacion.trim(),
    monto: pago.monto,
    pagadoEn: pago.pagadoEn,
  };
  validarPagoPedido(entrada, { total, creadoPor: p.createdBy, confirmadoPor: actor.id });
  // Quien atendió el chat tampoco confirma su cobro (el trigger de la base también lo exige).
  if (actor.id === p.atendidoPor) {
    throw new ErrorDeNegocio(
      "CONFIRMA_QUIEN_CREO",
      "Quien atendió el pedido no puede confirmar su pago.",
    );
  }
  const t = pago.pagadoEn.getTime();
  if (Number.isNaN(t) || t > ahora.getTime() + TOLERANCIA_RELOJ_MS || t < p.createdAt.getTime()) {
    throw new ErrorDeNegocio(
      "FECHA_PAGO_INVALIDA",
      "La fecha del pago no puede ser futura ni anterior a la creación del pedido.",
    );
  }
}

/**
 * Quién aprobó el descuento y la venta bajo costo de cada línea: las aprobaciones del pedido
 * (`aprobacion.pedido_id`) que siguen valiendo para la línea tal como está (sección 15, plan 0051).
 */
async function aprobacionesDeLineas(
  tx: Tx,
  pedidoId: string,
  clienteId: string | null,
  lineas: readonly LineaDePedido[],
  ahora: Date,
): Promise<{ descuento: string | null; bajoCosto: string | null }[]> {
  const aprobadas = (await aprobacionesDelPedido(tx, pedidoId)).filter(
    (f) => f.estado === "aprobada",
  );
  const quien = (l: LineaDePedido, tipo: string) =>
    aprobadas.find((f) => f.tipo === tipo && coincideConLinea(f, l, clienteId, ahora))
      ?.aprobadoPor ?? null;
  return lineas.map((l) => ({
    descuento: quien(l, "descuento_sobre_tope"),
    bajoCosto: quien(l, "venta_bajo_costo"),
  }));
}

/**
 * Crea la venta, el comprobante, el pago y la salida de kardex del pedido y lo pasa a `pagado`.
 * El pedido debe estar `esperando_pago` con su reserva vigente y las existencias ya bloqueadas.
 */
async function registrarPagoDelPedido(
  tx: Tx,
  d: {
    actor: Actor;
    p: PedidoBloqueado;
    lineas: LineaDePedido[];
    existencias: ExistenciasBloqueadas;
    pago: DatosPago;
    /** El canje de puntos reservado del pedido, ya bloqueado (7.1c-3). */
    canje: CanjeDeVenta | null;
    ahora: Date;
    ip: string | null;
  },
): Promise<PagoConfirmado> {
  const { actor, p, existencias, pago, canje, ahora, ip } = d;
  // Las líneas con el canje repartido (regla 15): la venta y el comprobante llevan esos montos; los
  // topes y el bajo costo se miden antes del canje (PP-1 y PP-4), con `d.lineas`.
  const lineas = lineasConCanje(d.lineas, canje);
  const totales = totalesGuardados(lineas, p.costoEnvio, p.descuentoEnvio);
  const numeroOperacion = pago.numeroOperacion.trim();
  // Vale lo reservado aunque el cupón haya vencido entretanto (CU-39, P13): no se revalida.
  const cuponDelPedido = p.cuponId ? await leerCupon(tx, p.cuponId) : null;

  // La cliente debe servir para el comprobante (factura con RUC; boleta de S/ 700 o más con documento).
  const comprador = await leerClienteParaVenta(
    tx,
    exigir(p.clienteId, "El pedido no tiene cliente."),
  );
  validarClienteComprobante({
    tipo: p.tipoComprobante,
    total: totales.total,
    cliente: comprador.datos,
  });

  // Stock físico y costo del momento; una línea bajo costo necesita al admin (sección 9).
  const faltantes: Faltante[] = [];
  const costos = new Map<string, string>();
  for (const l of lineas) {
    const e = existencias.get(clave(p.almacenOrigenId, l.skuId));
    const disponible = e?.cantidad ?? 0;
    if (!e || disponible < l.cantidad || e.costoPromedio === null) {
      faltantes.push({ skuId: l.skuId, disponible, solicitado: l.cantidad });
    } else {
      costos.set(l.skuId, e.costoPromedio);
    }
  }
  if (faltantes.length > 0) throw new StockInsuficiente(p.almacenOrigenId, faltantes);

  const politica = await leerPoliticaDescuento(tx);
  const aprobadas = await aprobacionesDeLineas(tx, p.id, p.clienteId, d.lineas, ahora);
  const autorizaciones = d.lineas.map((l, i) => {
    const dada = aprobadas[i]!;
    const requisitos = requisitosDeLinea(
      {
        bruto: aTexto(sumar(monto(l.total), monto(l.descuento))),
        descuento: l.descuento,
        valorUnitario: l.valorUnitario,
      },
      {
        politica,
        hayOtraEncargada: true,
        costoPromedio: costos.get(l.skuId) ?? null,
        cupon:
          l.cuponId && cuponDelPedido
            ? { aprobadoBajoCosto: cuponDelPedido.aprobadoBajoCostoPor !== null }
            : null,
      },
    );
    let bajoCostoPor: string | null = null;
    // El cupón que un `admin` aprobó bajo costo ya es la aprobación de la línea (tienda.md 9.3).
    const costo = costos.get(l.skuId);
    if (
      l.cuponId &&
      cuponDelPedido?.aprobadoBajoCostoPor &&
      costo !== undefined &&
      esBajoCosto({ valorUnitario: l.valorUnitario, costoPromedio: costo })
    ) {
      bajoCostoPor = cuponDelPedido.aprobadoBajoCostoPor;
    }
    if (requisitos.bajoCosto) {
      // Una línea ya enviada a pago no recibe aprobaciones nuevas: confirmar como admin la autoriza.
      if (dada.bajoCosto) bajoCostoPor = dada.bajoCosto;
      else if (actor.rol === "admin") bajoCostoPor = actor.id;
      else {
        throw new ErrorDeNegocio(
          "REQUIERE_APROBACION_BAJO_COSTO",
          "El costo subió y una línea quedó bajo costo: la confirma el admin.",
        );
      }
    }
    const descuentoPor = dada.descuento;
    return { descuentoPor, bajoCostoPor };
  });

  // El pago (falla antes que todo si el número de operación ya confirmó otro pedido).
  try {
    await tx.insert(pedidoMensajePago).values({
      pedidoId: p.id,
      medio: pago.medio,
      numeroOperacion,
      monto: pago.monto,
      pagadoEn: pago.pagadoEn,
      confirmacion: "manual",
      confirmadoPor: actor.id,
      confirmadoEn: ahora,
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "pedido_mensaje_pago_numero_operacion_unique")) {
      throw errorOperacionRepetida();
    }
    throw error;
  }

  // Venta del local virtual del chat: sin caja ni turno, con el almacén del pedido. La tienda web
  // tiene su propio local virtual (`canal_virtual = 'web'`, pago-web.md P9).
  const [virtual] = await tx
    .select({ id: local.id })
    .from(local)
    .where(and(eq(local.canalVirtual, "chat"), eq(local.activo, true)))
    .limit(1);
  if (!virtual) {
    throw new ErrorDeNegocio("SIN_SERIE", "No hay un local virtual para las ventas por chat.");
  }
  const numero = await tomarCorrelativoDeLocal(tx, {
    localId: virtual.id,
    tipo: p.tipoComprobante,
    ahora,
  });
  const descuentoTotal = aTexto(
    sumar(monto(p.descuentoEnvio), ...lineas.map((l) => monto(l.descuento))),
  );
  const ventaId = randomUUID();
  await tx.insert(venta).values({
    id: ventaId,
    localId: virtual.id,
    cajaId: null,
    turnoCajaId: null,
    almacenId: p.almacenOrigenId,
    clienteId: comprador.id,
    vendedoraId: p.atendidoPor,
    canal: p.canal,
    tipoComprobante: p.tipoComprobante,
    fecha: ahora,
    descuentoTotal,
    baseImponible: totales.baseImponible,
    igv: totales.igv,
    total: totales.total,
    createdBy: actor.id,
  });

  const lineaIds = lineas.map(() => randomUUID());
  const envio = desglosarTotal(monto(totales.envio), "10");
  const hayEnvio = comparar(monto(p.costoEnvio), monto("0")) > 0;
  // Con envío gratis la venta guarda su línea en S/ 0.00 (P23) y el comprobante va sin línea de
  // envío (P24, Andrés 2026-12-11: «Sin línea de envío»; el total y el IGV no cambian).
  const envioGratis = comparar(monto(p.descuentoEnvio), monto("0")) > 0;
  await tx.insert(ventaLinea).values([
    ...lineas.map((l, i) => {
      const costoUnitario = exigir(costos.get(l.skuId), "Falta el costo de una línea.");
      return {
        id: lineaIds[i],
        ventaId,
        tipo: "producto" as const,
        skuId: l.skuId,
        cantidad: l.cantidad,
        precioLista: l.precioLista,
        origenPrecio: l.origenPrecio,
        precioUnitario: l.precioUnitario,
        descuento: l.descuento,
        descuentoMotivo: l.descuentoMotivo,
        descuentoMotivoTexto: l.descuentoMotivoTexto,
        cuponId: l.cuponId,
        descuentoPuntos: l.descuentoPuntos,
        descuentoAutorizadoPor: autorizaciones[i]?.descuentoPor ?? l.descuentoAutorizadoPor,
        afectacionIgv: l.afectacionIgv,
        valorUnitario: l.valorUnitario,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
        costoUnitario,
        costoTotal: aTexto(multiplicar(monto(costoUnitario), monto(String(l.cantidad)))),
        bajoCostoAutorizadoPor: autorizaciones[i]?.bajoCostoPor ?? null,
        createdAt: ahora,
      };
    }),
    ...(hayEnvio
      ? [
          {
            id: randomUUID(),
            ventaId,
            tipo: "servicio" as const,
            skuId: null,
            cantidad: 1,
            precioLista: totales.envioBruto,
            origenPrecio: "base" as const,
            precioUnitario: totales.envioBruto,
            descuento: totales.descuentoEnvio,
            descuentoMotivo: envioGratis ? ("cupon" as const) : null,
            cuponId: envioGratis ? p.cuponId : null,
            afectacionIgv: "10" as const,
            valorUnitario: aTexto(envio.base, 6),
            baseImponible: aTexto(envio.base),
            igv: aTexto(envio.igv),
            total: totales.envio,
            costoUnitario: "0.000000",
            costoTotal: "0.00",
            createdAt: ahora,
          },
        ]
      : []),
  ]);

  // Puntos ganados al confirmarse el pago (puntos.md, regla 8): sin el envío.
  await registrarPuntosDeVenta(tx, {
    ventaId,
    clienteId: comprador.idAprobacion,
    tipoComprobante: p.tipoComprobante,
    fecha: ahora,
    lineasProducto: lineas.map((l) => l.total),
    canje,
    actorId: actor.id,
  });

  await tx.insert(ventaPago).values({
    ventaId,
    medioPago: pago.medio,
    monto: pago.monto,
    numeroOperacion,
    createdAt: ahora,
    createdBy: actor.id,
  });

  const comprobanteId = randomUUID();
  await tx.insert(comprobante).values({
    id: comprobanteId,
    tipoDocumento: p.tipoComprobante,
    serieId: numero.serieId,
    serie: numero.serie,
    correlativo: numero.correlativo,
    fechaEmision: diaEnLima(ahora),
    ventaId,
    clienteTipoDocumento: comprador.datos.tipoDocumento,
    clienteNumeroDocumento: comprador.datos.numeroDocumento,
    clienteNombre: comprador.datos.nombre,
    clienteDireccion: comprador.datos.direccion,
    clienteEmail: null,
    enviarAlCliente: false,
    baseImponible: totales.baseImponible,
    igv: totales.igv,
    total: totales.total,
    createdBy: actor.id,
  });
  const skus = await leerSkusParaVenta(
    tx,
    lineas.map((l) => l.skuId),
  );
  await tx.insert(comprobanteLinea).values([
    ...lineas.map((l) => {
      const s = exigir(skus.get(l.skuId), "Falta el SKU de una línea.");
      return {
        comprobanteId,
        skuId: l.skuId,
        descripcion: s.descripcion,
        unidadMedida: s.unidadMedida,
        cantidad: l.cantidad,
        valorUnitario: l.valorUnitario,
        precioUnitario: l.precioUnitario,
        afectacionIgv: l.afectacionIgv,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
        createdAt: ahora,
      };
    }),
    ...(hayEnvio && !envioGratis
      ? [
          {
            comprobanteId,
            skuId: null,
            descripcion: "Servicio de envío",
            unidadMedida: "ZZ" as const,
            cantidad: 1,
            valorUnitario: aTexto(envio.base, 6),
            precioUnitario: totales.envio,
            afectacionIgv: "10" as const,
            baseImponible: aTexto(envio.base),
            igv: aTexto(envio.igv),
            total: totales.envio,
            createdAt: ahora,
          },
        ]
      : []),
  ]);

  // La salida de kardex se registra aquí, una sola vez (regla de oro 3).
  await registrarMovimientos(tx, {
    actorId: actor.id,
    existencias,
    fecha: ahora,
    movimientos: lineas.map((l, i) => ({
      almacenId: p.almacenOrigenId,
      skuId: l.skuId,
      pedido: { tipo: "salida_venta", cantidad: l.cantidad },
      origen: { ventaLineaId: exigir(lineaIds[i], "Falta el id de una línea de la venta.") },
      // La serie se asigna al despachar (garantias.md 4.4).
      seriesPorAsignar: true,
    })),
  });
  await tx
    .update(reservaStock)
    .set({ estado: "consumida", updatedAt: ahora })
    .where(
      and(
        eq(reservaStock.origen, "pedido_mensaje"),
        eq(reservaStock.origenId, p.id),
        eq(reservaStock.estado, "activa"),
      ),
    );
  // El uso reservado del cupón pasa a consumido, con la venta (CU-68).
  await consumirUsoDePedido(tx, p.id, ventaId, ahora);
  await tx
    .update(pedidoMensaje)
    .set({ estado: "pagado", ventaId, updatedAt: ahora })
    .where(eq(pedidoMensaje.id, p.id));
  await registrarEstado(tx, p.id, "pagado", actor.id, ahora);
  await registrarAuditoria(tx, {
    usuarioId: actor.id,
    accion: "confirmar_pago",
    entidad: "pedido_mensaje",
    entidadId: p.id,
    despues: {
      ventaId,
      comprobante: `${numero.serie}-${String(numero.correlativo)}`,
      medio: pago.medio,
      total: totales.total,
    },
    ip,
  });
  return {
    ventaId,
    comprobanteId,
    tipoComprobante: p.tipoComprobante,
    serie: numero.serie,
    correlativo: numero.correlativo,
    total: totales.total,
  };
}

/**
 * Confirma el pago de un pedido `esperando_pago` con su reserva vigente: crea la venta, el
 * comprobante pendiente y la salida de kardex. Solo `pedidos.confirmar_pago` (gerente y admin), y
 * nunca quien creó o atendió el pedido. Lanza `PEDIDO_VENCIDO` si pasaron las 3 horas (se usa
 * `reabrirYConfirmar`), `MONTO_NO_COINCIDE`, `OPERACION_REPETIDA`, `FECHA_PAGO_INVALIDA`,
 * `CONFIRMA_QUIEN_CREO`, `REQUIERE_APROBACION_BAJO_COSTO` y los del comprobante.
 */
/**
 * El rol puede confirmar pagos (gerente y admin). La separación de funciones (quien creó o atendió
 * el pedido no confirma) la revisa `validarPago` con el código de negocio `CONFIRMA_QUIEN_CREO`,
 * así que aquí no se pasa quién lo creó.
 */
function autorizarConfirmacion(actor: Actor, ahora: Date): void {
  autorizar(actor, "pedidos.confirmar_pago", { ahora, creadoPor: "" });
}

export async function confirmarPago(
  actor: Actor,
  pedidoId: string,
  pago: DatosPago,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<PagoConfirmado> {
  const ahora = opciones.ahora ?? new Date();
  autorizarConfirmacion(actor, ahora);
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    if (estaVencido(p, ahora)) {
      throw new ErrorDeNegocio(
        "PEDIDO_VENCIDO",
        "La reserva venció: usa «Reabrir» para intentar reservar de nuevo y confirmar.",
      );
    }
    validarTransicionPedido(p.estado, "pagado");
    const lineas = await leerLineas(tx, pedidoId);
    // El canje reservado al enviar a pago entra en el monto que pagó la cliente (7.1c-3).
    const canje = await tomarCanjeParaPago(tx, pedidoId);
    validarPago(
      pago,
      p,
      totalesGuardados(lineasConCanje(lineas, canje), p.costoEnvio, p.descuentoEnvio).total,
      actor,
      ahora,
    );
    const existencias = await bloquearExistencias(
      tx,
      lineas.map((l) => ({ almacenId: p.almacenOrigenId, skuId: l.skuId })),
    );
    return registrarPagoDelPedido(tx, { actor, p, lineas, existencias, pago, canje, ahora, ip });
  });
}

/**
 * Pago que llega después de las 3 horas (sección 7). Intenta reservar de nuevo el mismo stock: si
 * alcanza, el pedido vuelve a `esperando_pago` y se confirma en el mismo paso; si no, se cancela
 * con «pago tardío sin stock» (el dinero se devuelve fuera del ERP) y la función devuelve
 * `cancelado` en vez de lanzar, para que quede registrado.
 */
export async function reabrirYConfirmar(
  actor: Actor,
  pedidoId: string,
  pago: DatosPago,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<ResultadoPagoTardio> {
  const ahora = opciones.ahora ?? new Date();
  autorizarConfirmacion(actor, ahora);
  return obtenerDb().transaction(async (tx): Promise<ResultadoPagoTardio> => {
    const p = await bloquearPedido(tx, pedidoId);
    if (p.estado === "esperando_pago" && !estaVencido(p, ahora)) {
      throw new ErrorDeNegocio(
        "PEDIDO_NO_VENCIDO",
        "La reserva sigue vigente: confirma el pago sin reabrir.",
      );
    }
    if (p.estado === "nuevo") {
      throw new ErrorDeNegocio("TRANSICION_INVALIDA", "Un pedido nuevo no se envía a pago aquí.");
    }
    if (p.estado !== "esperando_pago") validarTransicionPedido(p.estado, "esperando_pago");
    const lineas = await leerLineas(tx, pedidoId);
    // PP-7: el monto que se le pidió incluía el canje que tenía al enviarse a pago.
    const canjeEnviado = await canjeDelEnvioAPago(tx, pedidoId, p.enviadoAPagoEn);
    validarPago(
      pago,
      p,
      totalesGuardados(lineasConCanje(lineas, canjeEnviado), p.costoEnvio, p.descuentoEnvio).total,
      actor,
      ahora,
    );
    await exigirOperacionSinUsar(tx, pago.numeroOperacion);

    // Una reserva cuya hora pasó, aunque la tarea no haya corrido, se marca vencida ahora.
    if (p.estado === "esperando_pago") {
      await tx
        .update(reservaStock)
        .set({ estado: "vencida", updatedAt: ahora })
        .where(
          and(
            eq(reservaStock.origen, "pedido_mensaje"),
            eq(reservaStock.origenId, pedidoId),
            eq(reservaStock.estado, "activa"),
          ),
        );
      await tx
        .update(pedidoMensaje)
        .set({ estado: "vencido", updatedAt: ahora })
        .where(eq(pedidoMensaje.id, pedidoId));
      await registrarEstado(tx, pedidoId, "vencido", null, ahora);
    }
    // Su uso del cupón vuelve, y el cupón se valida de nuevo antes de reservar (CU-68).
    await liberarUsoDePedido(tx, pedidoId, ahora);
    await liberarCanjesDelPedido(tx, { pedidoMensajeId: pedidoId }, ahora);
    // Tienda cerrada, sin stock o sin puntos: no se confirma. Se cancela con motivo y se devuelve (no se lanza)
    // para que quede; el dinero se devuelve fuera del ERP.
    const cancelar = async (motivo: string): Promise<ResultadoPagoTardio> => {
      await tx
        .update(pedidoMensaje)
        .set({ estado: "cancelado", motivoCancelacion: motivo, updatedAt: ahora })
        .where(eq(pedidoMensaje.id, pedidoId));
      await registrarEstado(tx, pedidoId, "cancelado", actor.id, ahora);
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "cancelar",
        entidad: "pedido_mensaje",
        entidadId: pedidoId,
        antes: { estado: "vencido" },
        despues: { motivo, operacion: pago.numeroOperacion.trim(), monto: pago.monto },
        ip,
      });
      return { resultado: "cancelado", motivo };
    };
    // Sección 16 (LD-06): antes del cupón y del stock, para que nada de eso impida registrarlo.
    if (!(await localDeOrigenActivo(tx, p.almacenOrigenId))) {
      return cancelar(MOTIVO_PAGO_TARDIO_TIENDA_DESACTIVADA);
    }
    const cuponDelPedido = p.cuponId
      ? await revalidarCuponDelPedido(tx, p, lineas, ahora, {
          mensaje: "El descuento del cupón cambió: cancela el pedido y arma uno nuevo.",
          reabrir: true,
        })
      : null;

    const existencias = await bloquearExistencias(
      tx,
      lineas.map((l) => ({ almacenId: p.almacenOrigenId, skuId: l.skuId })),
    );
    const apartado = await reservasActivasPorAlmacenSku(
      tx,
      lineas.map((l) => l.skuId),
      ahora,
    );
    const conDisponible = lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: l.cantidad,
      disponible: Math.max(
        0,
        (existencias.get(clave(p.almacenOrigenId, l.skuId))?.cantidad ?? 0) -
          (apartado.get(`${p.almacenOrigenId}:${l.skuId}`) ?? 0),
      ),
    }));
    try {
      validarDisponibilidad(conDisponible);
    } catch {
      return cancelar(MOTIVO_PAGO_TARDIO_SIN_STOCK);
    }
    // PP-7: los mismos puntos se vuelven a reservar si siguen disponibles.
    const canje = canjeEnviado
      ? await reservarDeNuevoParaPagoTardio(tx, canjeEnviado.id, ahora)
      : null;
    if (canjeEnviado && !canje) return cancelar(MOTIVO_PAGO_TARDIO_SIN_PUNTOS);

    const venceEn = venceEnReserva(ahora);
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
    if (cuponDelPedido) {
      await reservarUsoDelPedido(tx, p, cuponDelPedido, venceEn, actor.id, ahora);
    }
    await registrarEstado(tx, pedidoId, "esperando_pago", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "reabrir",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      despues: { venceEn: venceEn.toISOString(), ...(canje ? { canjePuntos: canje.puntos } : {}) },
      ip,
    });
    const confirmado = await registrarPagoDelPedido(tx, {
      actor,
      p,
      lineas,
      existencias,
      pago,
      canje,
      ahora,
      ip,
    });
    return { resultado: "pagado", ...confirmado };
  });
}
