// Pago del pedido web (docs/modulos/pago-web.md, aprobada el 2026-12-12; entrega 5.1b).
//
// - `registrarAvisoPasarela` corre en `apps/api` con el rol `aspire_api`: guarda el aviso con
//   firma válida en `pago_pasarela`, por columna (migración 0040) e idempotente por
//   (`proveedor`, `transaccion_id`) del cobro (regla 2, PG-04; único parcial desde la 0041). No
//   crea la venta (P2).
// - `procesarAvisoPago` lo corre el worker con el rol de la app: decide con `decidirAviso` y
//   confirma (`confirmarPagoWeb`), reserva de nuevo (pago tardío), pide la devolución (pago doble o
//   tardío sin stock) o solo registra (rechazado, a revisar).
// - `mandarDevolucionesPendientes`: el worker pide a la pasarela las devoluciones `pendiente`,
//   3 intentos y luego `fallida` (regla 9, DW-09). El admin marca hecha a mano (P14).
// - `resolverPagoARevisar`: el admin cierra un cobro «a revisar» con su motivo (0041) y cómo terminó:
//   devuelto en el panel de la pasarela o atendido de otra forma (sección 12, 0062). El ERP no
//   mueve dinero. La clienta recibe un correo al quedar en revisión y otro al resolverse.
//
// Orden de los candados, como el chat (ADR 0010): pedido → cupón → existencias → serie.
import { obtenerDb } from "@aspire/db";
import { ErrorPasarela, type AvisoVerificado, type Pasarela } from "@aspire/pasarela";
import {
  cliente,
  clienteContactoHistorial,
  comprobante,
  comprobanteLinea,
  cupon,
  cuponUso,
  local,
  pagoPasarela,
  pedidoWeb,
  pedidoWebLinea,
  reservaStock,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, asc, desc, eq, isNull, ne, notInArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import { columnasDeBusqueda, diferenciasContacto, normalizarTelefono } from "../clientes/reglas";
import { liberarUsoDePedidoWeb, registrarUsoCupon } from "../cupones/servicio";
import { liberarCanjesDelPedido } from "../puntos/servicio";
import {
  canjeDelCobroWeb,
  lineasConCanje,
  tomarCanjeWebParaPago,
  type CanjeDePedido,
} from "../puntos/servicio-pedido";
import { registrarPuntosDeVenta } from "../puntos/servicio-venta";
import { aTexto, comparar, monto, multiplicar, restar, sumar } from "../dinero";
import { ErrorDeNegocio, esErrorDeNegocio, exigir } from "../errores";
import { insertarPorColumna } from "../errores/insertar-por-columna";
import { StockInsuficiente, type Faltante } from "../inventario/errores";
import { bloquearExistencias, clave, registrarMovimientos } from "../inventario/servicio-kardex";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import { totalesGuardados } from "../pedidos/servicio-pedidos";
import { esBajoCosto } from "../ventas/aprobaciones";
import { validarClienteComprobante } from "../ventas/comprobante";
import { desglosarTotal } from "../ventas/montos";
import { tomarCorrelativoDeLocal } from "../ventas/servicio-correlativo";
import { leerSkusParaVenta } from "../ventas/servicio-lineas";
import { leerResolucionCobro } from "./cobro-a-revisar";
import {
  aCentimos,
  decidirAviso,
  desdeCentimos,
  type DecisionAviso,
  type ProveedorPasarela,
  type ResultadoPagoPasarela,
} from "./pago-web";
import { DURACION_RESERVA_WEB_MS } from "./pedido-web";
import { almacenesWeb } from "./servicio-api";
import { encolarCorreoCobro, encolarCorreoPedido } from "./servicio-correo";

/** Intentos de devolución por la pasarela antes de quedar `fallida` (regla 9, P14). */
export const INTENTOS_DEVOLUCION = 3;
const LARGO_ERROR = 200;

// ═════════════════════════════════════════════════ Registrar el aviso (rol aspire_api)

export type ResultadoRegistroAviso =
  | { tipo: "registrado"; id: string }
  /** El mismo aviso ya estaba (IPN repetida o el respaldo del navegador): `200` sin más. */
  | { tipo: "repetido" }
  | { tipo: "pedido_no_existe" };

/**
 * Guarda un aviso con firma ya verificada. Sin datos personales (regla 10, PG-14): de la tarjeta,
 * solo la marca y los 4 últimos dígitos. Un aviso que no se puede guardar (moneda sin formato,
 * monto 0) lanza `AVISO_ILEGIBLE`.
 */
export async function registrarAvisoPasarela(
  proveedor: ProveedorPasarela,
  aviso: AvisoVerificado,
  opciones: { ahora?: Date } = {},
): Promise<ResultadoRegistroAviso> {
  const ahora = opciones.ahora ?? new Date();
  if (!/^[A-Z]{3}$/.test(aviso.moneda) || !Number.isSafeInteger(aviso.montoCentimos)) {
    throw new ErrorDeNegocio("AVISO_ILEGIBLE", "El aviso trae una moneda o un monto inválido.");
  }
  if (aviso.montoCentimos <= 0 || aviso.transaccionId.trim() === "") {
    throw new ErrorDeNegocio("AVISO_ILEGIBLE", "El aviso no trae monto o transacción.");
  }
  const digitos =
    aviso.ultimosDigitos && /^[0-9]{4}$/.test(aviso.ultimosDigitos) ? aviso.ultimosDigitos : null;
  return obtenerDb().transaction(async (tx) => {
    const [pedido] = await tx
      .select({ id: pedidoWeb.id })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.numero, aviso.orden));
    if (!pedido) return { tipo: "pedido_no_existe" as const };
    const [fila] = await insertarPorColumna(
      tx,
      pagoPasarela,
      [
        {
          proveedor,
          pedidoWebId: pedido.id,
          transaccionId: aviso.transaccionId.trim(),
          estado: aviso.estado,
          monto: desdeCentimos(aviso.montoCentimos),
          moneda: aviso.moneda,
          marcaTarjeta: aviso.marcaTarjeta?.slice(0, 30) ?? null,
          ultimosDigitos: digitos,
          recibidoEn: ahora,
          createdAt: ahora,
          updatedAt: ahora,
        },
      ],
      ["id"],
      { ignorarDuplicado: true },
    );
    return fila
      ? { tipo: "registrado" as const, id: String(fila.id) }
      : { tipo: "repetido" as const };
  });
}

// ═════════════════════════════════════════════════ Procesar el aviso (worker)

type PedidoBloqueado = typeof pedidoWeb.$inferSelect;
type CobroLeido = typeof pagoPasarela.$inferSelect;

async function bloquearPedidoWeb(tx: Tx, id: string): Promise<PedidoBloqueado> {
  const [p] = await tx.select().from(pedidoWeb).where(eq(pedidoWeb.id, id)).for("update");
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  return p;
}

/**
 * Pide la devolución completa de un cobro sin venta (pago doble o tardío sin stock) en la misma
 * transacción (regla 9). Sin devolución de origen: una sola por cobro (índice único de la 0041).
 */
async function pedirDevolucion(tx: Tx, cobro: CobroLeido, ahora: Date): Promise<void> {
  await tx
    .insert(pagoPasarela)
    .values({
      proveedor: cobro.proveedor,
      pedidoWebId: cobro.pedidoWebId,
      tipo: "devolucion",
      transaccionId: cobro.transaccionId,
      estado: "pendiente",
      monto: cobro.monto,
      moneda: cobro.moneda,
      recibidoEn: ahora,
      createdAt: ahora,
      updatedAt: ahora,
    })
    .onConflictDoNothing();
}

async function cerrarCobro(
  tx: Tx,
  id: string,
  resultado: ResultadoPagoPasarela,
  ahora: Date,
  error: string | null = null,
): Promise<ResultadoPagoPasarela> {
  await tx
    .update(pagoPasarela)
    .set({
      resultado,
      procesadoEn: ahora,
      ultimoError: error?.slice(0, LARGO_ERROR) ?? null,
      updatedAt: ahora,
    })
    .where(eq(pagoPasarela.id, id));
  return resultado;
}

/** Deja el cobro «a revisar» y se lo avisa a la clienta en la misma transacción (sección 12). */
async function dejarARevisar(
  tx: Tx,
  pedido: PedidoBloqueado,
  cobroId: string,
  ahora: Date,
  causa: string,
): Promise<ResultadoPagoPasarela> {
  await encolarCorreoCobro(tx, {
    tipo: "pago_en_revision",
    cobroId,
    para: pedido.correo,
    ahora,
  });
  return cerrarCobro(tx, cobroId, "a_revisar", ahora, causa);
}

/**
 * Procesa un cobro guardado. Idempotente: un cobro ya procesado devuelve su resultado sin hacer
 * nada. Un error de negocio al confirmar (sin local web ni serie, CW-10; la ficha o el comprobante
 * no se pueden armar; una línea quedó bajo costo) no pierde el cobro: queda «a revisar» con su
 * código. Un error inesperado se lanza y el cobro queda pendiente para el siguiente intento.
 */
export async function procesarAvisoPago(
  cobroId: string,
  opciones: { ahora?: Date } = {},
): Promise<ResultadoPagoPasarela> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const [previo] = await tx
      .select({ pedidoWebId: pagoPasarela.pedidoWebId })
      .from(pagoPasarela)
      .where(and(eq(pagoPasarela.id, cobroId), eq(pagoPasarela.tipo, "cobro")));
    if (!previo) throw new ErrorDeNegocio("COBRO_NO_EXISTE", "Ese cobro no existe.");
    // Primero el pedido (como todos los que lo tocan), luego el cobro.
    const p = await bloquearPedidoWeb(tx, previo.pedidoWebId);
    const [cobro] = await tx
      .select()
      .from(pagoPasarela)
      .where(eq(pagoPasarela.id, cobroId))
      .for("update");
    if (!cobro) throw new ErrorDeNegocio("COBRO_NO_EXISTE", "Ese cobro no existe.");
    if (cobro.resultado) return cobro.resultado;

    const otros = await tx
      .select({ transaccionId: pagoPasarela.transaccionId })
      .from(pagoPasarela)
      .where(
        and(
          eq(pagoPasarela.pedidoWebId, p.id),
          eq(pagoPasarela.tipo, "cobro"),
          ne(pagoPasarela.id, cobro.id),
        ),
      );
    // El canje de puntos que explica el monto (PP-10 y PP-11): el cobro esperado es el total menos
    // ese canje. Sin canje, el total del pedido.
    const canje = await canjeDelCobroWeb(tx, p.id, p.total, cobro.monto);
    const decision: DecisionAviso = decidirAviso(
      {
        estado: p.estado,
        motivoCancelacion: p.motivoCancelacion,
        total: canje ? aTexto(restar(monto(p.total), monto(canje.monto))) : p.total,
        venceEn: p.venceEn,
        // La base solo deja sin cuenta web a un pedido anonimizado (0063).
        anonimizado: p.clienteWebId === null,
        transaccionesRegistradas: otros.map((o) => o.transaccionId),
      },
      {
        estado: cobro.estado === "aprobado" ? "aprobado" : "rechazado",
        transaccionId: cobro.transaccionId,
        montoCentimos: aCentimos(cobro.monto),
        moneda: cobro.moneda,
      },
      ahora,
    );

    switch (decision.accion) {
      case "repetido":
        return cerrarCobro(tx, cobro.id, "repetido", ahora);
      case "rechazado":
        // P4: el pedido sigue esperando el pago con su reserva.
        return cerrarCobro(tx, cobro.id, "rechazado", ahora);
      case "a_revisar":
        // P5 y P18: no se confirma ni se devuelve solo; lo mira el admin.
        return dejarARevisar(tx, p, cobro.id, ahora, decision.motivo);
      case "doble":
        // P6: la segunda transacción se devuelve completa; la venta no cambia.
        await pedirDevolucion(tx, cobro, ahora);
        await registrarAuditoria(tx, {
          usuarioId: null,
          accion: "crear",
          entidad: "pago_pasarela",
          entidadId: cobro.id,
          despues: { pedido: p.numero, resultado: "doble", devolucion: cobro.monto },
        });
        return cerrarCobro(tx, cobro.id, "doble", ahora);
      case "pagar":
      case "tardio":
        break;
    }

    // Pagar o pago tardío: dentro de un punto de guardado, para que un error de negocio deshaga
    // lo hecho y deje el cobro «a revisar» en la misma transacción.
    try {
      const resultado = await tx.transaction(async (sp) =>
        decision.accion === "pagar"
          ? (await confirmarPagoWeb(sp, { pedido: p, cobro, ahora, canje }), "pagado" as const)
          : pagoTardio(sp, { pedido: p, cobro, ahora, canje }),
      );
      return cerrarCobro(tx, cobro.id, resultado, ahora);
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      return dejarARevisar(tx, p, cobro.id, ahora, error.codigo);
    }
  });
}

/** Procesa los cobros pendientes, del más antiguo al más nuevo. */
export async function procesarAvisosPendientes(
  opciones: { ahora?: Date; limite?: number } = {},
): Promise<{ procesados: number; resultados: Partial<Record<ResultadoPagoPasarela, number>> }> {
  const pendientes = await obtenerDb()
    .select({ id: pagoPasarela.id })
    .from(pagoPasarela)
    .where(and(eq(pagoPasarela.tipo, "cobro"), isNull(pagoPasarela.resultado)))
    .orderBy(asc(pagoPasarela.recibidoEn), asc(pagoPasarela.id))
    .limit(opciones.limite ?? 50);
  const resultados: Partial<Record<ResultadoPagoPasarela, number>> = {};
  for (const { id } of pendientes) {
    const r = await procesarAvisoPago(id, opciones.ahora ? { ahora: opciones.ahora } : {});
    resultados[r] = (resultados[r] ?? 0) + 1;
  }
  return { procesados: pendientes.length, resultados };
}

// ═════════════════════════════════════════════════ Pago tardío (regla 6)

/**
 * La reserva venció (o la tienda canceló por abandono) y el pago llegó. Se intenta reservar el
 * mismo stock en el mismo almacén, sin contar la reserva vieja. Si alcanza, se confirma (el cupón
 * se respeta aunque ya no tenga usos libres, P7); si no, o si su local ya está desactivado y no
 * vende en la web (recojo-tienda.md, RC-28), se cancela con `pago_tardio_sin_stock`
 * y se pide devolver todo por la pasarela (PG-08, PG-09, PG-11).
 */
async function pagoTardio(
  tx: Tx,
  d: { pedido: PedidoBloqueado; cobro: CobroLeido; ahora: Date; canje: CanjeDePedido | null },
): Promise<ResultadoPagoPasarela> {
  const { pedido: p, cobro, ahora } = d;
  // Si la tarea aún no lo venció, se vence ahora: su reserva ya no aparta nada.
  await tx
    .update(reservaStock)
    .set({ estado: "vencida", updatedAt: ahora })
    .where(
      and(
        eq(reservaStock.origen, "pedido_web"),
        eq(reservaStock.origenId, p.id),
        eq(reservaStock.estado, "activa"),
      ),
    );
  if (p.cuponId)
    await tx.select({ id: cupon.id }).from(cupon).where(eq(cupon.id, p.cuponId)).for("update");
  const lineas = await leerLineas(tx, p.id);
  const existencias = await bloquearExistencias(
    tx,
    lineas.map((l) => ({ almacenId: p.almacenOrigenId, skuId: l.skuId })),
  );
  const apartado = await reservasActivasPorAlmacenSku(
    tx,
    lineas.map((l) => l.skuId),
    ahora,
  );
  const sigueVendiendo = (await almacenesWeb(tx)).some((a) => a.almacenId === p.almacenOrigenId);
  const alcanza =
    sigueVendiendo &&
    lineas.every(
      (l) =>
        (existencias.get(clave(p.almacenOrigenId, l.skuId))?.cantidad ?? 0) -
          (apartado.get(`${p.almacenOrigenId}:${l.skuId}`) ?? 0) >=
        l.cantidad,
    );
  if (!alcanza) {
    await liberarUsoDePedidoWeb(tx, [p.id], ahora);
    await liberarCanjesDelPedido(tx, { pedidoWebId: p.id }, ahora);
    await tx
      .update(pedidoWeb)
      .set({
        estado: "cancelado",
        motivoCancelacion: "pago_tardio_sin_stock",
        canceladoEn: ahora,
        canceladoPor: null,
        nivelesPendientes: true,
        updatedAt: ahora,
      })
      .where(eq(pedidoWeb.id, p.id));
    await pedirDevolucion(tx, cobro, ahora);
    await encolarCorreoPedido(tx, {
      tipo: "pedido_cancelado",
      pedidoWebId: p.id,
      para: p.correo,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: null,
      accion: "cancelar",
      entidad: "pedido_web",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { motivo: "pago_tardio_sin_stock", devolucion: cobro.monto },
    });
    return "tardio_sin_stock";
  }
  await tx.insert(reservaStock).values(
    lineas.map((l) => ({
      origen: "pedido_web" as const,
      origenId: p.id,
      skuId: l.skuId,
      almacenId: p.almacenOrigenId,
      cantidad: l.cantidad,
      venceEn: new Date(ahora.getTime() + DURACION_RESERVA_WEB_MS),
      createdAt: ahora,
      updatedAt: ahora,
    })),
  );
  // PP-11: si el cobro traía un canje, sus puntos se vuelven a reservar al confirmar; si ya no
  // están, `confirmarPagoWeb` lanza y el cobro queda «a revisar».
  await confirmarPagoWeb(tx, { pedido: p, cobro, ahora, canje: d.canje });
  return "pagado";
}

// ═════════════════════════════════════════════════ Confirmar el pago (regla 4)

type LineaWeb = typeof pedidoWebLinea.$inferSelect;

async function leerLineas(tx: Tx, pedidoId: string): Promise<LineaWeb[]> {
  return tx
    .select()
    .from(pedidoWebLinea)
    .where(eq(pedidoWebLinea.pedidoId, pedidoId))
    .orderBy(asc(pedidoWebLinea.createdAt), asc(pedidoWebLinea.id));
}

export interface PagoWebConfirmado {
  ventaId: string;
  comprobanteId: string;
  serie: string;
  correlativo: number;
  clienteId: string;
}

/**
 * Venta del canal `web` en el local «Tienda web», con su comprobante `pendiente`, el pago por la
 * pasarela, la salida de kardex, la reserva y el cupón consumidos, la ficha del cliente y el correo
 * de confirmación, todo en la transacción del llamador. El pedido ya está bloqueado y tiene sus
 * reservas activas en el almacén de salida. Calcado de `confirmarPago` del chat, sin persona.
 */
export async function confirmarPagoWeb(
  tx: Tx,
  d: {
    pedido: PedidoBloqueado;
    cobro: CobroLeido;
    ahora: Date;
    /** El canje de puntos que pagó la clienta (`canjeDelCobroWeb`), o nulo (7.2). */
    canje?: CanjeDePedido | null;
  },
): Promise<PagoWebConfirmado> {
  const { pedido: p, cobro, ahora } = d;
  const lineas = await leerLineas(tx, p.id);
  const totalesSinCanje = totalesGuardados(lineas, p.costoEnvio, p.descuentoEnvio);
  if (comparar(monto(totalesSinCanje.total), monto(p.total)) !== 0) {
    throw new ErrorDeNegocio("TOTAL_NO_CUADRA", "Las líneas del pedido no suman su total.");
  }

  // Cupón (candado) antes que las existencias.
  const cuponDelPedido = p.cuponId
    ? (
        await tx
          .select({ id: cupon.id, aprobadoBajoCostoPor: cupon.aprobadoBajoCostoPor })
          .from(cupon)
          .where(eq(cupon.id, p.cuponId))
          .for("update")
      )[0]
    : undefined;

  const existencias = await bloquearExistencias(
    tx,
    lineas.map((l) => ({ almacenId: p.almacenOrigenId, skuId: l.skuId })),
  );
  // Costo del momento en el almacén de salida (CW-05). Bajo costo solo con el cupón aprobado.
  const faltantes: Faltante[] = [];
  const costos = new Map<string, string>();
  for (const l of lineas) {
    const e = existencias.get(clave(p.almacenOrigenId, l.skuId));
    const disponible = e?.cantidad ?? 0;
    if (!e || disponible < l.cantidad || e.costoPromedio === null) {
      faltantes.push({ skuId: l.skuId, disponible, solicitado: l.cantidad });
    } else costos.set(l.skuId, e.costoPromedio);
  }
  if (faltantes.length > 0) throw new StockInsuficiente(p.almacenOrigenId, faltantes);
  const bajoCostoPor = lineas.map((l) => {
    const costo = exigir(costos.get(l.skuId), "Falta el costo de una línea.");
    if (!esBajoCosto({ valorUnitario: l.valorUnitario, costoPromedio: costo })) return null;
    if (l.cuponId && cuponDelPedido?.aprobadoBajoCostoPor)
      return cuponDelPedido.aprobadoBajoCostoPor;
    // Nadie confirma un pago web: una línea que quedó bajo costo la mira el admin (a revisar).
    throw new ErrorDeNegocio(
      "REQUIERE_APROBACION_BAJO_COSTO",
      "Una línea del pedido web quedó bajo costo y nadie la aprobó.",
    );
  });

  // P9: el local virtual de la web, con su serie (CW-10).
  const [web] = await tx
    .select({ id: local.id })
    .from(local)
    .where(and(eq(local.canalVirtual, "web"), eq(local.activo, true)))
    .limit(1);
  if (!web) throw new ErrorDeNegocio("SIN_SERIE", "No hay un local «Tienda web» activo.");

  const ficha = await fichaDelPedido(tx, p, ahora);
  // El canje de puntos (regla 15): la venta y el comprobante llevan los montos con el canje
  // repartido; el bajo costo se midió antes, con las líneas guardadas (PP-4).
  const canje = d.canje ? await tomarCanjeWebParaPago(tx, d.canje, ficha.id, ahora) : null;
  const lineasVenta = lineasConCanje(lineas, canje);
  const totales = totalesGuardados(lineasVenta, p.costoEnvio, p.descuentoEnvio);
  const factura = p.tipoComprobante === "01";
  const datosComprobante = {
    tipoDocumento: ficha.tipoDocumento,
    numeroDocumento: ficha.numeroDocumento,
    // CW-04: la factura va a nombre de la razón social del pedido.
    nombre: factura ? exigir(p.razonSocial, "La factura no tiene razón social.") : ficha.nombre,
    direccion: ficha.direccion,
  };
  validarClienteComprobante({
    tipo: p.tipoComprobante,
    total: totales.total,
    cliente: datosComprobante,
  });

  const numero = await tomarCorrelativoDeLocal(tx, {
    localId: web.id,
    tipo: p.tipoComprobante,
    ahora,
  });
  const ventaId = randomUUID();
  await tx.insert(venta).values({
    id: ventaId,
    localId: web.id,
    cajaId: null,
    turnoCajaId: null,
    almacenId: p.almacenOrigenId,
    clienteId: ficha.id,
    vendedoraId: null,
    canal: "web",
    tipoComprobante: p.tipoComprobante,
    fecha: ahora,
    // P11: sin línea de envío cuando es gratis, así que el descuento es el de las líneas.
    descuentoTotal: aTexto(sumar(monto("0"), ...lineas.map((l) => monto(l.descuento)))),
    baseImponible: totales.baseImponible,
    igv: totales.igv,
    total: totales.total,
    createdBy: null,
  });

  const lineaIds = lineas.map(() => randomUUID());
  const hayEnvio = comparar(monto(totales.envio), monto("0")) > 0;
  const envio = desglosarTotal(monto(totales.envio), "10");
  await tx.insert(ventaLinea).values([
    ...lineasVenta.map((l, i) => {
      const costoUnitario = exigir(costos.get(l.skuId), "Falta el costo de una línea.");
      const conDescuento = comparar(monto(l.descuento), monto("0")) > 0;
      return {
        id: lineaIds[i],
        ventaId,
        tipo: "producto" as const,
        skuId: l.skuId,
        cantidad: l.cantidad,
        precioLista: l.precioUnitario,
        origenPrecio: "base" as const,
        precioUnitario: l.precioUnitario,
        descuento: l.descuento,
        descuentoMotivo: conDescuento ? ("cupon" as const) : null,
        cuponId: conDescuento ? l.cuponId : null,
        descuentoPuntos: l.descuentoPuntos,
        afectacionIgv: l.afectacionIgv,
        valorUnitario: l.valorUnitario,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
        costoUnitario,
        costoTotal: aTexto(multiplicar(monto(costoUnitario), monto(String(l.cantidad)))),
        bajoCostoAutorizadoPor: bajoCostoPor[i] ?? null,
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
            precioLista: totales.envio,
            origenPrecio: "base" as const,
            precioUnitario: totales.envio,
            descuento: "0.00",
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

  // Puntos ganados con la venta web (puntos.md, reglas 5 a 9): sin el envío, sin usuario.
  await registrarPuntosDeVenta(tx, {
    ventaId,
    clienteId: ficha.id,
    tipoComprobante: p.tipoComprobante,
    fecha: ahora,
    lineasProducto: lineasVenta.map((l) => l.total),
    canje,
    actorId: null,
  });

  // P8: el pago por la pasarela con su transacción (no entra al arqueo).
  await tx.insert(ventaPago).values({
    ventaId,
    medioPago: "pasarela",
    monto: totales.total,
    numeroOperacion: cobro.transaccionId,
    createdAt: ahora,
    createdBy: null,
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
    clienteTipoDocumento: datosComprobante.tipoDocumento,
    clienteNumeroDocumento: datosComprobante.numeroDocumento,
    clienteNombre: datosComprobante.nombre,
    clienteDireccion: datosComprobante.direccion,
    clienteEmail: null,
    enviarAlCliente: false,
    baseImponible: totales.baseImponible,
    igv: totales.igv,
    total: totales.total,
    createdBy: null,
  });
  const skus = await leerSkusParaVenta(
    tx,
    lineas.map((l) => l.skuId),
  );
  await tx.insert(comprobanteLinea).values([
    ...lineasVenta.map((l) => {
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
    ...(hayEnvio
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

  // La salida de kardex, una sola vez (regla de oro 3), sin persona (ADR 0021).
  await registrarMovimientos(tx, {
    actorId: null,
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
        eq(reservaStock.origen, "pedido_web"),
        eq(reservaStock.origenId, p.id),
        eq(reservaStock.estado, "activa"),
      ),
    );
  await consumirUsoDelPedidoWeb(tx, p, ventaId, ficha.id, ahora);

  await tx
    .update(pedidoWeb)
    .set({
      estado: "pagado",
      ventaId,
      clienteId: ficha.id,
      pagadoEn: ahora,
      // Un pago tardío de un pedido que la tienda canceló por abandono (PG-11).
      motivoCancelacion: null,
      canceladoEn: null,
      updatedAt: ahora,
    })
    .where(eq(pedidoWeb.id, p.id));
  // CO-01: el correo nace con la venta (y no si la venta se revierte, CO-02).
  await encolarCorreoPedido(tx, {
    tipo: p.entrega === "recojo" ? "listo_para_recoger" : "pedido_confirmado",
    pedidoWebId: p.id,
    para: p.correo,
    ahora,
  });
  await registrarAuditoria(tx, {
    usuarioId: null,
    accion: "confirmar_pago",
    entidad: "pedido_web",
    entidadId: p.id,
    despues: {
      ventaId,
      comprobante: `${numero.serie}-${String(numero.correlativo)}`,
      medio: "pasarela",
      transaccion: cobro.transaccionId,
      total: totales.total,
    },
  });
  return {
    ventaId,
    comprobanteId,
    serie: numero.serie,
    correlativo: numero.correlativo,
    clienteId: ficha.id,
  };
}

/**
 * El uso reservado del cupón pasa a consumido con la venta. Si ya se había liberado (pago tardío),
 * se registra consumido con el mismo descuento, aunque el cupón ya no tenga usos libres (P7).
 */
async function consumirUsoDelPedidoWeb(
  tx: Tx,
  p: PedidoBloqueado,
  ventaId: string,
  clienteId: string,
  ahora: Date,
): Promise<void> {
  if (!p.cuponId) return;
  const consumidos = await tx
    .update(cuponUso)
    .set({ estado: "consumido", consumidoEn: ahora, ventaId, clienteId })
    .where(and(eq(cuponUso.pedidoWebId, p.id), eq(cuponUso.estado, "reservado")))
    .returning({ id: cuponUso.id });
  if (consumidos.length > 0) return;
  const [anterior] = await tx
    .select({ descuentoTotal: cuponUso.descuentoTotal })
    .from(cuponUso)
    .where(eq(cuponUso.pedidoWebId, p.id))
    .orderBy(desc(cuponUso.id))
    .limit(1);
  if (!anterior) return;
  await registrarUsoCupon(tx, {
    cuponId: p.cuponId,
    canal: "web",
    documento: { tipo: p.tipoDocumento, numero: p.numeroDocumento },
    clienteId,
    ventaId,
    pedidoWebId: p.id,
    estado: "consumido",
    descuentoTotal: anterior.descuentoTotal,
    actorId: null,
    ahora,
  });
}

// ═════════════════════════════════════════════════ Ficha del cliente (regla 7, P10)

interface FichaParaVenta {
  id: string;
  tipoDocumento: "1" | "4" | "6";
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
}

const mismoCorreo = (a: string | null, b: string) =>
  (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();
const mismoTelefono = (a: string | null, b: string) =>
  normalizarTelefono(a ?? "") === normalizarTelefono(b);

/**
 * Busca la ficha por documento. Si no existe, la crea con canal `web` y `cliente_web_id` (CW-06).
 * Si existe, cambia solo teléfono, correo y dirección (la dirección, solo con despacho, CW-09), con
 * una fila de historial por campo (`web`, el pedido, sin usuario) y auditoría (CW-07); el nombre,
 * la lista y los consentimientos no cambian. Sin cambios, ni historial ni auditoría (CW-08).
 */
async function fichaDelPedido(tx: Tx, p: PedidoBloqueado, ahora: Date): Promise<FichaParaVenta> {
  const despacho = p.entrega === "despacho";
  const nombreNuevo = p.tipoComprobante === "01" && p.razonSocial ? p.razonSocial : p.nombre;
  const [existente] = await tx
    .select({
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      email: cliente.email,
      direccion: cliente.direccion,
      activo: cliente.activo,
    })
    .from(cliente)
    .where(
      and(
        eq(cliente.tipoDocumento, p.tipoDocumento),
        eq(cliente.numeroDocumento, p.numeroDocumento),
      ),
    )
    .for("update");

  if (!existente) {
    const busqueda = columnasDeBusqueda(nombreNuevo, p.telefono);
    const [creado] = await tx
      .insert(cliente)
      .values({
        tipoDocumento: p.tipoDocumento,
        numeroDocumento: p.numeroDocumento,
        nombre: nombreNuevo.trim(),
        telefono: p.telefono.trim(),
        email: p.correo.trim(),
        direccion: despacho ? p.direccion : null,
        ubigeo: despacho ? p.ubigeo : null,
        canalOrigen: "web",
        clienteWebId: p.clienteWebId,
        nombreBusqueda: busqueda.nombreBusqueda,
        telefonoNormalizado: busqueda.telefonoNormalizado,
        createdBy: null,
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning({ id: cliente.id });
    const id = exigir(creado?.id, "No se pudo crear la ficha del cliente.");
    // Sin datos personales en la auditoría: solo el canal y el pedido.
    await registrarAuditoria(tx, {
      usuarioId: null,
      accion: "crear",
      entidad: "cliente",
      entidadId: id,
      despues: { canal: "web", pedido: p.numero },
    });
    return {
      id,
      tipoDocumento: p.tipoDocumento,
      numeroDocumento: p.numeroDocumento,
      nombre: nombreNuevo.trim(),
      direccion: despacho ? p.direccion : null,
    };
  }

  if (!existente.activo) {
    throw new ErrorDeNegocio("CLIENTE_INACTIVO", "La ficha del cliente está desactivada.");
  }
  const antes = {
    telefono: existente.telefono,
    email: existente.email,
    direccion: existente.direccion,
  };
  const despues = {
    telefono: mismoTelefono(existente.telefono, p.telefono)
      ? existente.telefono
      : p.telefono.trim(),
    email: mismoCorreo(existente.email, p.correo) ? existente.email : p.correo.trim(),
    direccion: despacho && p.direccion ? p.direccion.trim() : existente.direccion,
  };
  const cambios = diferenciasContacto(antes, despues);
  if (cambios.length > 0) {
    const direccionCambio = cambios.some((c) => c.campo === "direccion");
    await tx
      .update(cliente)
      .set({
        telefono: despues.telefono,
        email: despues.email,
        direccion: despues.direccion,
        ...(direccionCambio ? { ubigeo: p.ubigeo } : {}),
        telefonoNormalizado: columnasDeBusqueda(existente.nombre, despues.telefono)
          .telefonoNormalizado,
        actualizadoPor: null,
        updatedAt: ahora,
      })
      .where(eq(cliente.id, existente.id));
    await tx.insert(clienteContactoHistorial).values(
      cambios.map((c) => ({
        clienteId: existente.id,
        campo: c.campo,
        valorAnterior: c.valorAnterior,
        valorNuevo: c.valorNuevo,
        origen: "web" as const,
        cambiadoPor: null,
        pedidoWebId: p.id,
        cambiadoEn: ahora,
      })),
    );
    await registrarAuditoria(tx, {
      usuarioId: null,
      accion: "modificar",
      entidad: "cliente",
      entidadId: existente.id,
      // Solo los nombres de los campos: los valores viven en el historial.
      despues: { campos: cambios.map((c) => c.campo), origen: "web", pedido: p.numero },
    });
  }
  return {
    id: existente.id,
    tipoDocumento: p.tipoDocumento,
    numeroDocumento: p.numeroDocumento,
    nombre: existente.nombre,
    direccion: despues.direccion,
  };
}

// ═════════════════════════════════════════════════ Devoluciones (regla 9, DW-09, P14)

export interface ResultadoDevoluciones {
  enviadas: number;
  reintentos: number;
  fallidas: number;
}

/**
 * Pide a la pasarela las devoluciones `pendiente`, una a la vez y con la fila bloqueada mientras
 * dura la llamada (dos workers no mandan dos veces la misma). Un cobro puede tener varias
 * devoluciones parciales (0041): cada fila es una devolución aparte. Tras 3 intentos fallidos queda
 * `fallida` para el admin. El registro lleva el id y el código del error, nunca datos de tarjeta.
 */
export async function mandarDevolucionesPendientes(
  pasarela: Pasarela,
  opciones: { ahora?: Date; limite?: number; registro?: (linea: string) => void } = {},
): Promise<ResultadoDevoluciones> {
  const resultado: ResultadoDevoluciones = { enviadas: 0, reintentos: 0, fallidas: 0 };
  const vistas = new Set<string>();
  for (let i = 0; i < (opciones.limite ?? 20); i++) {
    const ahora = opciones.ahora ?? new Date();
    const hecho = await obtenerDb().transaction(async (tx) => {
      const [fila] = await tx
        .select()
        .from(pagoPasarela)
        .where(
          and(
            eq(pagoPasarela.tipo, "devolucion"),
            eq(pagoPasarela.estado, "pendiente"),
            eq(pagoPasarela.proveedor, pasarela.proveedor),
            vistas.size > 0 ? notInArray(pagoPasarela.id, [...vistas]) : undefined,
          ),
        )
        .orderBy(asc(pagoPasarela.createdAt), asc(pagoPasarela.id))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!fila) return null;
      vistas.add(fila.id);
      const intentos = fila.intentos + 1;
      try {
        const r = await pasarela.devolver({
          transaccionId: fila.transaccionId,
          montoCentimos: aCentimos(fila.monto),
        });
        await tx
          .update(pagoPasarela)
          .set({
            estado: "enviada",
            intentos,
            operacionDevolucion: r.devolucionId,
            procesadoEn: ahora,
            ultimoError: null,
            updatedAt: ahora,
          })
          .where(eq(pagoPasarela.id, fila.id));
        return { id: fila.id, estado: "enviada" as const };
      } catch (error) {
        // Solo el código y el estado HTTP: el mensaje de un error ajeno podría traer datos.
        const codigo = error instanceof ErrorPasarela ? error.codigo : "desconocido";
        const http =
          error instanceof ErrorPasarela && error.estadoHttp !== null
            ? ` HTTP ${String(error.estadoHttp)}`
            : "";
        const fallida = intentos >= INTENTOS_DEVOLUCION;
        await tx
          .update(pagoPasarela)
          .set({
            estado: fallida ? "fallida" : "pendiente",
            intentos,
            ultimoError: `${codigo}${http}`.slice(0, LARGO_ERROR),
            updatedAt: ahora,
          })
          .where(eq(pagoPasarela.id, fila.id));
        return { id: fila.id, estado: fallida ? ("fallida" as const) : ("reintento" as const) };
      }
    });
    if (!hecho) break;
    if (hecho.estado === "enviada") resultado.enviadas++;
    else if (hecho.estado === "fallida") resultado.fallidas++;
    else resultado.reintentos++;
    opciones.registro?.(`[pasarela] devolución ${hecho.id} ${hecho.estado}`);
  }
  return resultado;
}

/**
 * P14: el admin hizo la devolución en el panel de la pasarela y la marca hecha con su número. Solo
 * una devolución `fallida` (o `pendiente`, si la pasarela está caída). La nota de crédito, si la
 * hay, no cambia.
 */
export async function marcarDevolucionHechaAMano(
  actor: Actor,
  devolucionId: string,
  numeroOperacion: string,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<void> {
  const ahora = opciones.ahora ?? new Date();
  autorizar(actor, "pagos_web.resolver", { ahora });
  const numero = numeroOperacion.trim();
  if (numero === "" || numero.length > 60) {
    throw new ErrorDeNegocio(
      "OPERACION_INVALIDA",
      "Escribe el número de la devolución que dio la pasarela.",
    );
  }
  await obtenerDb().transaction(async (tx) => {
    const [fila] = await tx
      .select({ id: pagoPasarela.id, tipo: pagoPasarela.tipo, estado: pagoPasarela.estado })
      .from(pagoPasarela)
      .where(eq(pagoPasarela.id, devolucionId))
      .for("update");
    if (!fila || fila.tipo !== "devolucion") {
      throw new ErrorDeNegocio("DEVOLUCION_NO_EXISTE", "Esa devolución no existe.");
    }
    if (!["fallida", "pendiente"].includes(fila.estado)) {
      throw new ErrorDeNegocio(
        "DEVOLUCION_YA_RESUELTA",
        "Esa devolución ya se hizo: no se marca otra vez.",
      );
    }
    await tx
      .update(pagoPasarela)
      .set({
        estado: "hecha_a_mano",
        resueltoPor: actor.id,
        resueltoEn: ahora,
        operacionDevolucion: numero,
        procesadoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(pagoPasarela.id, fila.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pago_pasarela",
      entidadId: fila.id,
      antes: { estado: fila.estado },
      despues: { estado: "hecha_a_mano", operacion: numero },
      ip,
    });
  });
}

/** Largo máximo del motivo con que se cierra un cobro «a revisar» (CHECK de la 0041). */
export const LARGO_MOTIVO_RESOLUCION = 300;

/** Lo que el admin anota al cerrar un cobro. Sale de un formulario: `core` valida el resultado. */
export interface CierreDeCobro {
  /** Nota interna, sin datos personales: nunca va en el correo. */
  motivo: string;
  /** `devuelto` o `atendido` (`RESOLUCIONES_COBRO`). */
  resolucion: string | null;
  /** El número de la devolución; obligatorio en `devuelto` y ausente en `atendido`. */
  operacion: string | null;
}

/**
 * El admin cierra un cobro «a revisar» (P5, P18, CW-10; pago-web.md, secciones 11 y 12): ya devolvió
 * el dinero en el panel de la pasarela (`devuelto`, con su número) o lo arregló con la clienta de
 * otra forma (`atendido`). **No mueve dinero ni crea venta.** El cobro no cambia (monto, transacción,
 * resultado): queda quién, cuándo, cómo y por qué, con auditoría; el aviso de «pago a revisar» deja
 * de contarlo y la clienta recibe el correo `pago_resuelto` en la misma transacción.
 */
export async function resolverPagoARevisar(
  actor: Actor,
  cobroId: string,
  entrada: CierreDeCobro,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<void> {
  const ahora = opciones.ahora ?? new Date();
  autorizar(actor, "pagos_web.resolver", { ahora });
  const { resolucion, operacion } = leerResolucionCobro({
    resolucion: entrada.resolucion,
    operacion: entrada.operacion,
  });
  const texto = entrada.motivo.trim();
  if (texto === "" || texto.length > LARGO_MOTIVO_RESOLUCION) {
    throw new ErrorDeNegocio(
      "MOTIVO_RESOLUCION_INVALIDO",
      `Escribe qué se hizo con el pago (hasta ${String(LARGO_MOTIVO_RESOLUCION)} caracteres).`,
    );
  }
  await obtenerDb().transaction(async (tx) => {
    const [previo] = await tx
      .select({ pedidoWebId: pagoPasarela.pedidoWebId })
      .from(pagoPasarela)
      .where(and(eq(pagoPasarela.id, cobroId), eq(pagoPasarela.tipo, "cobro")));
    if (!previo) throw new ErrorDeNegocio("COBRO_NO_EXISTE", "Ese cobro no existe.");
    // Primero el pedido, luego el cobro (como `procesarAvisoPago`).
    const pedido = await bloquearPedidoWeb(tx, previo.pedidoWebId);
    const [cobro] = await tx
      .select()
      .from(pagoPasarela)
      .where(eq(pagoPasarela.id, cobroId))
      .for("update");
    if (!cobro) throw new ErrorDeNegocio("COBRO_NO_EXISTE", "Ese cobro no existe.");
    if (cobro.resultado !== "a_revisar") {
      throw new ErrorDeNegocio("COBRO_NO_A_REVISAR", "Ese cobro no está «a revisar».");
    }
    if (cobro.resueltoPor) {
      throw new ErrorDeNegocio("COBRO_YA_RESUELTO", "Ese pago ya se cerró: no se cierra otra vez.");
    }
    const [devolucionPedida] = await tx
      .select({ id: pagoPasarela.id })
      .from(pagoPasarela)
      .where(
        and(
          eq(pagoPasarela.tipo, "devolucion"),
          eq(pagoPasarela.proveedor, cobro.proveedor),
          eq(pagoPasarela.transaccionId, cobro.transaccionId),
        ),
      )
      .limit(1);
    if (devolucionPedida) {
      throw new ErrorDeNegocio(
        "COBRO_YA_RESUELTO",
        "Ese pago ya tiene una devolución pedida: no se cierra a mano.",
      );
    }
    await tx
      .update(pagoPasarela)
      .set({
        resueltoPor: actor.id,
        resueltoEn: ahora,
        motivoResolucion: texto,
        resolucion,
        operacionDevolucion: operacion,
        updatedAt: ahora,
      })
      .where(eq(pagoPasarela.id, cobro.id));
    await encolarCorreoCobro(tx, {
      tipo: "pago_resuelto",
      cobroId: cobro.id,
      para: pedido.correo,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pago_pasarela",
      entidadId: cobro.id,
      antes: { resultado: "a_revisar", resuelto: false },
      despues: {
        resultado: "a_revisar",
        resuelto: true,
        resolucion,
        ...(operacion ? { operacion } : {}),
        motivo: texto,
      },
      ip,
    });
  });
}

/** Para pruebas y pantallas: los pagos de un pedido, sin datos de tarjeta más que lo guardado. */
export async function pagosDelPedidoWeb(pedidoWebId: string) {
  return obtenerDb()
    .select()
    .from(pagoPasarela)
    .where(eq(pagoPasarela.pedidoWebId, pedidoWebId))
    .orderBy(asc(pagoPasarela.createdAt), asc(pagoPasarela.id));
}
