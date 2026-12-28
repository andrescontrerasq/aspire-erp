// Registrar una venta (docs/modulos/pos.md, secciones 5 y 6). Todo en una transacción: si algo
// falla, no queda nada (ni venta, ni número de comprobante usado, ni stock movido).
// Orden de los candados, igual en todas las ventas: turno (compartido) → cupón → cuenta de puntos y
// canje → nota de crédito usada como pago → existencias (en el orden de ADR 0010) → aprobaciones →
// serie.
import { obtenerDb } from "@aspire/db";
import {
  aprobacion,
  comprobante,
  comprobanteLinea,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { obtenerActor } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { exigirTurnoParaVender } from "../caja/servicio-turnos";
import { aTexto, comparar, monto, multiplicar, restar, sumar } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { ErrorDeSkus, StockInsuficiente, type Faltante } from "../inventario/errores";
import { bloquearExistencias, clave, registrarMovimientos } from "../inventario/servicio-kardex";
import { registrarUsoCupon } from "../cupones/servicio";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import { canjeEnLineas } from "../puntos/reglas";
import { prepararCanjeDeVenta, registrarPuntosDeVenta } from "../puntos/servicio-venta";
import { esBajoCosto } from "./aprobaciones";
import { vendedoraQueAtendio } from "./atendio";
import { validarClienteComprobante } from "./comprobante";
import { repartirSinBolsas, sinBolsas, totalesVentaConBolsas } from "./bolsas";
import { validarPagos } from "./pagos";
import { validarPagoConNota } from "./saldo-nota";
import { tomarCorrelativo } from "./servicio-correlativo";
import { leerNotaParaPagar } from "./servicio-nota-credito";
import { buscarAprobacion, leerAprobacionesUsables } from "./servicio-aprobaciones";
import { aplicarCuponALineas, documentoDeCupon, sinCupon } from "./servicio-cupon-venta";
import {
  esquemaDescuento,
  esquemaMontoVenta,
  esquemaMotivoDescuento,
  hayOtraEncargada,
  leerClienteParaVenta,
  leerPoliticaDescuento,
  leerPreciosVigentes,
  leerSkusParaVenta,
  leerTarifaBolsas,
  LIMITE_LINEAS_VENTA,
  prepararLineas,
  requisitosDeLinea,
} from "./servicio-lineas";

const esquemaLinea = z
  .object({
    skuId: z.uuid(),
    cantidad: z.number().int().positive().max(9999),
    descuento: esquemaDescuento.nullish(),
    /** Las aprobaciones (PIN o remotas) que la caja obtuvo para esta línea. */
    aprobacionIds: z.array(z.uuid()).max(4).default([]),
    /** Un SKU con serie lleva una por unidad, `en_stock` en el almacén de la caja (garantias.md 4.3). */
    series: z.array(z.string().max(60)).max(9999).optional(),
  })
  .extend(esquemaMotivoDescuento.shape);

const esquemaPago = z.object({
  medio: z.enum(["efectivo", "yape", "plin", "tarjeta", "transferencia", "nota_credito"]),
  monto: esquemaMontoVenta,
  numeroOperacion: z.string().trim().max(40).nullish(),
  /** Solo con `nota_credito`: el comprobante de la nota (se usa entera, una sola vez). */
  notaCreditoId: z.uuid().nullish(),
});

export const esquemaVenta = z.object({
  /** `null` = VARIOS. */
  clienteId: z.uuid().nullable(),
  tipoComprobante: z.enum(["01", "03"]),
  /** Quién atendió; `null` = quien cobra. */
  vendedoraId: z.uuid().nullable(),
  lineas: z.array(esquemaLinea).min(1, "Agrega al menos un producto.").max(LIMITE_LINEAS_VENTA),
  descuentoTotal: z
    .object({ total: esquemaMontoVenta })
    .extend(esquemaMotivoDescuento.shape)
    .nullish(),
  pagos: z.array(esquemaPago).min(1, "Agrega al menos un medio de pago.").max(10),
  /** El código del cupón (uno por venta, cupones.md CU-55); no distingue mayúsculas. */
  cupon: z.string().trim().min(1).max(60).nullish(),
  /** El canje de puntos ya reservado con el código del cliente (puntos.md, reglas 17 y 18). */
  canjePuntosId: z.uuid().nullish(),
  /**
   * Correo al que Nubefact manda el comprobante, solo si la cliente lo pidió y aceptó recibirlo
   * ahí (Ley 29733; facturacion.md, sección 8, E1). Viaja con el documento: no se agrega después.
   */
  correo: z
    .object({
      email: z
        .string()
        .trim()
        .toLowerCase()
        .max(254, "Revisa el correo.")
        .pipe(z.email("Revisa el correo.")),
      acepta: z.literal(true, "La cliente debe aceptar recibir el comprobante en su correo."),
    })
    .nullish(),
});
export type DatosVenta = z.input<typeof esquemaVenta>;

export interface VentaRegistrada {
  ventaId: string;
  comprobanteId: string;
  tipoComprobante: "01" | "03";
  serie: string;
  correlativo: number;
  total: string;
  vuelto: string;
  /** Puntos que ganó la venta (disponibles en 7 días) y los que usó en el canje. */
  puntos: { ganados: number; canjeados: number };
}

/**
 * Registra la venta de la caja del equipo, cobrada por `actor`. Recalcula precios y montos,
 * revisa stock, topes, bajo costo, cliente y pagos, toma el correlativo y guarda venta, líneas
 * (con el costo del momento), pagos, comprobante `pendiente` y una `salida_venta` por línea.
 */
export async function registrarVenta(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosVenta,
  ip: string | null,
  /** Solo el seed de historial de demo pasa una fecha pasada; las pantallas usan la hora real. */
  ahora: Date = new Date(),
): Promise<VentaRegistrada> {
  const entrada = esquemaVenta.parse(datos);

  return obtenerDb().transaction(async (tx) => {
    const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
    const { localId, cajaId, almacenId } = equipo;
    autorizar(actor, "ventas.vender", { localId, ahora });
    const turno = await exigirTurnoParaVender(tx, cajaId, ahora);

    // Quién atendió.
    let elegida: Actor | null = null;
    if (entrada.vendedoraId !== null && entrada.vendedoraId !== actor.id) {
      elegida = await obtenerActor(entrada.vendedoraId);
      if (!elegida) {
        throw new ErrorDeNegocio("VENDEDORA_INVALIDA", "Quien atendió no existe.");
      }
    }
    const vendedoraId = vendedoraQueAtendio({ cobra: actor, elegida, localId, ahora });

    // Cliente, precios y montos (siempre recalculados en el servidor).
    const cliente = await leerClienteParaVenta(tx, entrada.clienteId);
    const skuIds = entrada.lineas.map((l) => l.skuId);
    const skus = await leerSkusParaVenta(tx, skuIds);
    const precios = await leerPreciosVigentes(tx, skuIds, cliente.listaPrecioId);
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
      listaClienteId: cliente.listaPrecioId,
      descuentoTotal: entrada.descuentoTotal
        ? {
            total: entrada.descuentoTotal.total,
            motivo: entrada.descuentoTotal.motivo ?? null,
            motivoTexto: entrada.descuentoTotal.motivoTexto ?? null,
          }
        : null,
      tarifaIcbper: await leerTarifaBolsas(tx, skus, ahora),
      fecha: ahora,
    });
    // El cupón se valida aquí, con su candado, y su uso se registra con la venta (CU-67).
    const documentoCupon = documentoDeCupon(cliente.datos);
    const conCupon = entrada.cupon
      ? await aplicarCuponALineas(tx, preparadas, {
          codigo: entrada.cupon,
          canal: "tienda",
          documento: documentoCupon,
          ahora,
          almacenId,
          envio: null,
        })
      : null;
    const lineas = conCupon?.lineas ?? sinCupon(preparadas);
    // El canje de puntos va después del descuento manual y del cupón (regla 16): baja el total y
    // el IGV de cada línea, menos en las bolsas (bolsas.md, regla 5). Los topes y
    // el bajo costo se miden antes del canje (PP-1 y PP-4).
    const canje = entrada.canjePuntosId
      ? await prepararCanjeDeVenta(tx, {
          canjeId: entrada.canjePuntosId,
          clienteId: cliente.idAprobacion,
          destino: { tipo: "caja" },
          productos: sinBolsas(lineas).map((l) => l.total),
          ahora,
        })
      : null;
    const canjeadas = canje
      ? repartirSinBolsas(lineas, (p) => canjeEnLineas(p, canje.monto))
      : null;
    const finales = lineas.map((l, i) => {
      const c = canjeadas?.[i];
      return c ? { ...l, ...c } : { ...l, descuentoPuntos: "0.00" };
    });
    const totales = totalesVentaConBolsas(finales);
    validarClienteComprobante({
      tipo: entrada.tipoComprobante,
      total: totales.total,
      cliente: cliente.datos,
    });
    // Saldo de nota de crédito, antes que los demás pagos (así el error dice cuánto falta para
    // completar el saldo). La nota se bloquea: dos cajas no la usan a la vez.
    const pagosConNota = entrada.pagos.filter((p) => p.medio === "nota_credito");
    if (pagosConNota.length > 1) {
      throw new ErrorDeNegocio("UNA_NOTA_POR_VENTA", "Se usa una sola nota de crédito por venta.");
    }
    for (const p of pagosConNota) {
      if (!p.notaCreditoId) {
        throw new ErrorDeNegocio("NOTA_CREDITO_REQUERIDA", "Elige la nota de crédito que se usa.");
      }
      const nota = await leerNotaParaPagar(tx, p.notaCreditoId);
      const { montoNota } = validarPagoConNota({
        nota,
        totalVenta: totales.total,
        localId,
        ahora,
      });
      if (comparar(monto(p.monto), monto(montoNota)) !== 0) {
        throw new ErrorDeNegocio(
          "NOTA_SE_USA_ENTERA",
          `La nota de crédito se usa entera: el pago con ella es de S/ ${montoNota}.`,
        );
      }
    }

    const cobro = validarPagos(
      totales.total,
      entrada.pagos.map((p) => ({
        medio: p.medio,
        monto: p.monto,
        numeroOperacion: p.numeroOperacion ?? null,
        ...(p.notaCreditoId ? { notaCreditoId: p.notaCreditoId } : {}),
      })),
    );

    // Stock y costo del momento.
    const existencias = await bloquearExistencias(
      tx,
      lineas.map((l) => ({ almacenId, skuId: l.skuId })),
    );
    // Lo que un pedido por chat tiene reservado (y no ha vencido) no se vende en caja (E5b).
    const reservado = await reservasActivasPorAlmacenSku(
      tx,
      lineas.map((l) => l.skuId),
      ahora,
    );
    const faltantes: Faltante[] = [];
    const costos = lineas.map((l) => {
      const e = existencias.get(clave(almacenId, l.skuId));
      const disponible = Math.max(
        0,
        (e?.cantidad ?? 0) - (reservado.get(`${almacenId}:${l.skuId}`) ?? 0),
      );
      if (!e || disponible < l.cantidad || e.costoPromedio === null) {
        faltantes.push({ skuId: l.skuId, disponible, solicitado: l.cantidad });
        return "0";
      }
      return e.costoPromedio;
    });
    if (faltantes.length > 0) throw new StockInsuficiente(almacenId, faltantes);

    // Topes y bajo costo: cada excepción necesita su aprobación, para la línea tal como está.
    const politica = await leerPoliticaDescuento(tx);
    const otraEncargada = await hayOtraEncargada(tx, localId, actor.id, ahora);
    const usables = await leerAprobacionesUsables(tx, {
      ids: [...new Set(entrada.lineas.flatMap((l) => l.aprobacionIds))],
      cajaId,
      solicitanteId: actor.id,
    });
    const usadas = new Set<string>();
    const autorizaciones = lineas.map((l, i) => {
      const requisitos = requisitosDeLinea(l, {
        politica,
        hayOtraEncargada: otraEncargada,
        costoPromedio: costos[i] ?? null,
        cupon: l.cuponId && conCupon?.cupon ? conCupon.cupon : null,
      });
      const datosLinea = {
        skuId: l.skuId,
        cantidad: l.cantidad,
        total: l.total,
        clienteId: cliente.idAprobacion,
      };
      const disponibles = usables.filter((a) => !usadas.has(a.id));
      let descuentoPor: string | null = null;
      let bajoCostoPor: string | null = null;
      // El cupón que un `admin` aprobó bajo costo ya es la aprobación de la línea (tienda.md 9.3).
      if (
        l.cuponId &&
        conCupon?.cupon?.aprobadoBajoCostoPor &&
        costos[i] !== undefined &&
        esBajoCosto({ valorUnitario: l.valorUnitario, costoPromedio: costos[i] })
      ) {
        bajoCostoPor = conCupon.cupon.aprobadoBajoCostoPor;
      }
      if (requisitos.descuento !== "ninguna") {
        const a = buscarAprobacion(
          disponibles,
          "descuento_sobre_tope",
          datosLinea,
          requisitos.descuento === "admin",
          ahora,
        );
        if (!a) {
          throw new ErrorDeSkus(
            "REQUIERE_APROBACION_DESCUENTO",
            requisitos.descuento === "admin"
              ? "El descuento requiere aprobación del admin."
              : "El descuento requiere aprobación de una encargada.",
            [l.skuId],
          );
        }
        usadas.add(a.id);
        descuentoPor = a.aprobadoPor;
      }
      if (requisitos.bajoCosto) {
        const a = buscarAprobacion(disponibles, "venta_bajo_costo", datosLinea, true, ahora);
        if (!a) {
          throw new ErrorDeSkus("REQUIERE_APROBACION_BAJO_COSTO", "Requiere aprobación de admin.", [
            l.skuId,
          ]);
        }
        usadas.add(a.id);
        bajoCostoPor = a.aprobadoPor;
      }
      return { descuentoPor, bajoCostoPor };
    });

    // Correlativo de la serie de la caja.
    const numero = await tomarCorrelativo(tx, {
      cajaId,
      tipo: entrada.tipoComprobante,
      ahora,
    });

    // Venta, líneas, pagos, comprobante y kardex.
    const ventaId = randomUUID();
    await tx.insert(venta).values({
      id: ventaId,
      localId,
      cajaId,
      turnoCajaId: turno.id,
      almacenId,
      clienteId: cliente.id,
      vendedoraId,
      tipoComprobante: entrada.tipoComprobante,
      fecha: ahora,
      descuentoTotal: totales.descuento,
      baseImponible: totales.baseImponible,
      igv: totales.igv,
      impuestoBolsas: totales.impuestoBolsas,
      total: totales.total,
      createdBy: actor.id,
    });

    const lineaIds = finales.map(() => randomUUID());
    await tx.insert(ventaLinea).values(
      finales.map((l, i) => {
        const costoUnitario = exigir(costos[i], "Falta el costo de una línea de la venta.");
        return {
          id: lineaIds[i],
          ventaId,
          skuId: l.skuId,
          cantidad: l.cantidad,
          precioLista: l.precioLista,
          origenPrecio: l.origenPrecio,
          precioUnitario: l.precioUnitario,
          descuento: l.descuento,
          descuentoMotivo: l.motivo,
          descuentoMotivoTexto: l.motivoTexto,
          cuponId: l.cuponId,
          descuentoAutorizadoPor: autorizaciones[i]?.descuentoPor ?? null,
          descuentoPuntos: l.descuentoPuntos,
          afectacionIgv: l.afectacionIgv,
          valorUnitario: l.valorUnitario,
          baseImponible: l.baseImponible,
          igv: l.igv,
          impuestoBolsas: l.impuestoBolsas,
          total: l.total,
          costoUnitario,
          costoTotal: aTexto(multiplicar(monto(costoUnitario), monto(String(l.cantidad)))),
          bajoCostoAutorizadoPor: autorizaciones[i]?.bajoCostoPor ?? null,
          createdAt: ahora,
        };
      }),
    );

    // Todo el efectivo va en un solo pago: lo recibido, el vuelto y lo que queda en la caja.
    const recibidoEfectivo = sumar(
      monto("0"),
      ...entrada.pagos.filter((p) => p.medio === "efectivo").map((p) => monto(p.monto)),
    );
    const otrosPagos = cobro.pagos.filter((p) => p.medio !== "efectivo");
    const netoEfectivo = restar(recibidoEfectivo, monto(cobro.vuelto));
    const filasPago: (typeof ventaPago.$inferInsert)[] = otrosPagos.map((p) => ({
      ventaId,
      medioPago: p.medio,
      monto: p.monto,
      numeroOperacion: p.numeroOperacion,
      comprobanteId: p.medio === "nota_credito" ? (p.notaCreditoId ?? null) : null,
      createdAt: ahora,
      createdBy: actor.id,
    }));
    if (comparar(netoEfectivo, monto("0")) > 0) {
      filasPago.push({
        ventaId,
        medioPago: "efectivo",
        monto: aTexto(netoEfectivo),
        numeroOperacion: null,
        montoRecibido: aTexto(recibidoEfectivo),
        vuelto: cobro.vuelto,
        createdAt: ahora,
        createdBy: actor.id,
      });
    }
    await tx.insert(ventaPago).values(filasPago);

    const comprobanteId = randomUUID();
    await tx.insert(comprobante).values({
      id: comprobanteId,
      tipoDocumento: entrada.tipoComprobante,
      serieId: numero.serieId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      fechaEmision: diaEnLima(ahora),
      ventaId,
      clienteTipoDocumento: cliente.datos.tipoDocumento,
      clienteNumeroDocumento: cliente.datos.numeroDocumento,
      clienteNombre: cliente.datos.nombre,
      clienteDireccion: cliente.datos.direccion,
      clienteEmail: entrada.correo?.email ?? null,
      enviarAlCliente: entrada.correo != null,
      baseImponible: totales.baseImponible,
      igv: totales.igv,
      impuestoBolsas: totales.impuestoBolsas,
      total: totales.total,
      createdBy: actor.id,
    });
    await tx.insert(comprobanteLinea).values(
      finales.map((l) => ({
        comprobanteId,
        skuId: l.skuId,
        descripcion: l.descripcion,
        unidadMedida: l.unidadMedida,
        cantidad: l.cantidad,
        valorUnitario: l.valorUnitario,
        precioUnitario: l.precioUnitario,
        afectacionIgv: l.afectacionIgv,
        baseImponible: l.baseImponible,
        igv: l.igv,
        impuestoBolsas: l.impuestoBolsas,
        total: l.total,
        createdAt: ahora,
      })),
    );

    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias,
      fecha: ahora,
      movimientos: lineas.map((l, i) => ({
        almacenId,
        skuId: l.skuId,
        pedido: { tipo: "salida_venta", cantidad: l.cantidad },
        origen: { ventaLineaId: exigir(lineaIds[i], "Falta el id de una línea de la venta.") },
        series: entrada.lineas[i]?.series,
      })),
    });

    if (conCupon?.cupon) {
      await registrarUsoCupon(tx, {
        cuponId: conCupon.cupon.id,
        canal: "tienda",
        documento: documentoCupon,
        clienteId: cliente.idAprobacion,
        ventaId,
        estado: "consumido",
        descuentoTotal: conCupon.descuentoTotal,
        actorId: actor.id,
        ahora,
      });
    }

    const puntos = await registrarPuntosDeVenta(tx, {
      ventaId,
      clienteId: cliente.idAprobacion,
      tipoComprobante: entrada.tipoComprobante,
      fecha: ahora,
      lineasProducto: sinBolsas(finales).map((l) => l.total),
      canje,
      actorId: actor.id,
    });

    if (usadas.size > 0) {
      await tx
        .update(aprobacion)
        .set({ ventaId, updatedAt: ahora })
        .where(inArray(aprobacion.id, [...usadas]));
    }

    const conDescuento = lineas.filter((l) => comparar(monto(l.descuento), monto("0")) > 0);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "venta",
      entidadId: ventaId,
      despues: {
        comprobante: `${numero.serie}-${String(numero.correlativo)}`,
        total: totales.total,
        descuento: totales.descuento,
        vendedoraId,
        descuentos: conDescuento.map((l) => ({
          skuId: l.skuId,
          descuento: l.descuento,
          motivo: l.motivo,
        })),
        aprobaciones: [...usadas],
        cupon: conCupon?.cupon?.codigo ?? null,
        ...(canje ? { canjePuntos: { puntos: canje.puntos, monto: canje.monto } } : {}),
      },
      ip,
    });

    return {
      ventaId,
      comprobanteId,
      tipoComprobante: entrada.tipoComprobante,
      serie: numero.serie,
      correlativo: numero.correlativo,
      total: totales.total,
      vuelto: cobro.vuelto,
      puntos,
    };
  });
}
