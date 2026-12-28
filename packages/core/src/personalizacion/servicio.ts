// Pedidos de personalización con adelanto (docs/modulos/personalizacion.md, entrega 10.1c2).
// Cada servicio es una transacción: si algo falla, no queda nada (ni cobro, ni número de
// comprobante usado, ni prenda movida). Orden de los candados como en la venta: turno → pedido →
// existencias (ADR 0010) → serie.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  cliente,
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  movimientoKardex,
  pedidoPersonalizacion,
  pedidoPersonalizacionEvento,
  pedidoPersonalizacionLinea,
  personalizacionTarifa,
  proveedor,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { obtenerActor } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { exigirTurnoParaVender } from "../caja/servicio-turnos";
import { aTexto, comparar, dividir, monto, multiplicar, restar, sumar } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { StockInsuficiente, type Faltante } from "../inventario/errores";
import {
  bloquearExistencias,
  clave,
  registrarMovimientos,
  type MovimientoARegistrar,
  type Tx,
} from "../inventario/servicio-kardex";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import { registrarPuntosDeVenta } from "../puntos/servicio-venta";
import { esBajoCosto } from "../ventas/aprobaciones";
import { vendedoraQueAtendio } from "../ventas/atendio";
import { validarClienteComprobante } from "../ventas/comprobante";
import { aprobacionDescuento } from "../ventas/descuentos";
import { calcularLineaVenta, type LineaVentaCalculada } from "../ventas/montos";
import { validarPagos, type PagoIngresado, type PagoRegistrado } from "../ventas/pagos";
import { tomarCorrelativo } from "../ventas/servicio-correlativo";
import {
  esquemaDescuento,
  esquemaMontoVenta,
  esquemaMotivoDescuento,
  leerClienteParaVenta,
  leerPoliticaDescuento,
  leerPreciosVigentes,
  leerSkusParaVenta,
  prepararLineas,
  type LineaPreparada,
} from "../ventas/servicio-lineas";
import {
  adelantoMinimo,
  costoSublimadoSinIgv,
  fechaPrometidaPorDefecto,
  MAX_DETALLE,
  montosAnticipo,
  montosComprobanteFinal,
  repartirCostoServicios,
  saldoPedido,
  validarAdelanto,
  validarCorregirCosto,
  validarLineasPersonalizacion,
  validarMediosAdelanto,
  validarPagosSaldo,
  validarTransicion,
  type AccionPersonalizacion,
  type EstadoPersonalizacion,
} from "./reglas";

const CERO = monto("0");

// ---------------------------------------------------------------------------------------------
// Esquemas de entrada (toda entrada externa se valida con Zod)

const esquemaDetalle = z.string().trim().max(MAX_DETALLE).nullish();
const esquemaCantidad = z.number().int().positive().max(9999);

const esquemaLinea = z.discriminatedUnion("tipo", [
  z
    .object({
      tipo: z.literal("prenda_stock"),
      skuId: z.uuid(),
      cantidad: esquemaCantidad,
      descuento: esquemaDescuento.nullish(),
      detalle: esquemaDetalle,
    })
    .extend(esquemaMotivoDescuento.shape),
  z.object({
    tipo: z.literal("prenda_cliente"),
    descripcion: z.string().trim().min(1).max(200),
    cantidad: esquemaCantidad,
    detalle: esquemaDetalle,
  }),
  z
    .object({
      tipo: z.literal("servicio"),
      tarifaId: z.uuid(),
      cantidad: esquemaCantidad,
      descuento: esquemaDescuento.nullish(),
      detalle: esquemaDetalle,
    })
    .extend(esquemaMotivoDescuento.shape),
]);

const esquemaPagoCaja = z.object({
  medio: z.enum(["efectivo", "yape", "plin", "tarjeta", "transferencia", "nota_credito"]),
  monto: esquemaMontoVenta,
  numeroOperacion: z.string().trim().max(40).nullish(),
  notaCreditoId: z.uuid().nullish(),
});

const esquemaFecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Revisa la fecha.");

export const esquemaRegistroPedido = z.object({
  clienteId: z.uuid(),
  tipoComprobante: z.enum(["01", "03"]),
  /** Quién atendió; `null` = quien cobra. */
  vendedoraId: z.uuid().nullable(),
  fechaPrometida: esquemaFecha.nullish(),
  lineas: z.array(esquemaLinea).min(1).max(50),
  adelanto: esquemaMontoVenta,
  pagos: z.array(esquemaPagoCaja).min(1).max(10),
});
export type DatosRegistroPedido = z.input<typeof esquemaRegistroPedido>;

export const esquemaTarifa = z.object({
  nombre: z.string().trim().min(3).max(80),
  precio: esquemaMontoVenta,
});

// ---------------------------------------------------------------------------------------------
// Tarifas (PZ-P5)

export interface TarifaPersonalizacion {
  id: string;
  nombre: string;
  precio: string;
  activo: boolean;
}

export async function listarTarifas(soloActivas = true): Promise<TarifaPersonalizacion[]> {
  const db = obtenerDb();
  return db
    .select({
      id: personalizacionTarifa.id,
      nombre: personalizacionTarifa.nombre,
      precio: personalizacionTarifa.precio,
      activo: personalizacionTarifa.activo,
    })
    .from(personalizacionTarifa)
    .where(soloActivas ? eq(personalizacionTarifa.activo, true) : undefined)
    .orderBy(asc(personalizacionTarifa.nombre));
}

function validarPrecioTarifa(precio: string): void {
  const p = monto(precio);
  if (
    comparar(p, CERO) <= 0 ||
    comparar(multiplicar(p, monto("10")), multiplicar(p, monto("10")).floor()) !== 0
  ) {
    throw new ErrorDeNegocio(
      "PRECIO_INVALIDO",
      "El precio debe ser mayor que cero y múltiplo de S/ 0.10.",
    );
  }
}

export async function crearTarifa(
  actor: Actor,
  entrada: z.input<typeof esquemaTarifa>,
  ip: string | null,
): Promise<string> {
  autorizar(actor, "personalizacion.tarifas");
  const datos = esquemaTarifa.parse(entrada);
  validarPrecioTarifa(datos.precio);
  return obtenerDb().transaction(async (tx) => {
    const [creada] = await tx
      .insert(personalizacionTarifa)
      .values({ nombre: datos.nombre, precio: datos.precio, createdBy: actor.id })
      .onConflictDoNothing()
      .returning({ id: personalizacionTarifa.id });
    if (!creada) {
      throw new ErrorDeNegocio("TARIFA_DUPLICADA", "Ya hay una tarifa con ese nombre.");
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "personalizacion_tarifa",
      entidadId: creada.id,
      despues: datos,
      ip,
    });
    return creada.id;
  });
}

export async function editarTarifa(
  actor: Actor,
  tarifaId: string,
  entrada: z.input<typeof esquemaTarifa> & { activo: boolean },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "personalizacion.tarifas");
  const datos = esquemaTarifa.extend({ activo: z.boolean() }).parse(entrada);
  validarPrecioTarifa(datos.precio);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select()
      .from(personalizacionTarifa)
      .where(eq(personalizacionTarifa.id, tarifaId))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("TARIFA_NO_EXISTE", "Esa tarifa no existe.");
    await tx
      .update(personalizacionTarifa)
      .set({ ...datos, updatedAt: new Date() })
      .where(eq(personalizacionTarifa.id, tarifaId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "personalizacion_tarifa",
      entidadId: tarifaId,
      antes: { nombre: antes.nombre, precio: antes.precio, activo: antes.activo },
      despues: datos,
      ip,
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Apoyo

/** El almacén «Personalización» de la tienda; se crea al primer pedido (spec §10c). */
async function almacenPersonalizacion(tx: Tx, localId: string, actorId: string): Promise<string> {
  await tx
    .insert(almacen)
    .values({ localId, nombre: "Personalización", tipo: "personalizacion", createdBy: actorId })
    .onConflictDoNothing();
  const [fila] = await tx
    .select({ id: almacen.id })
    .from(almacen)
    .where(and(eq(almacen.localId, localId), eq(almacen.tipo, "personalizacion")));
  return exigir(fila, "No se pudo crear el almacén de personalización.").id;
}

/** Todo el efectivo va en un solo pago: lo recibido, el vuelto y lo que queda en la caja. */
function filasDePago(
  ventaId: string,
  pagos: readonly PagoIngresado[],
  cobro: { pagos: PagoRegistrado[]; vuelto: string },
  actorId: string,
  ahora: Date,
): (typeof ventaPago.$inferInsert)[] {
  const recibido = sumar(
    CERO,
    ...pagos.filter((p) => p.medio === "efectivo").map((p) => monto(p.monto)),
  );
  const neto = restar(recibido, monto(cobro.vuelto));
  const filas: (typeof ventaPago.$inferInsert)[] = cobro.pagos
    .filter((p) => p.medio !== "efectivo")
    .map((p) => ({
      ventaId,
      medioPago: p.medio,
      monto: p.monto,
      numeroOperacion: p.numeroOperacion,
      comprobanteId: p.medio === "nota_credito" ? (p.notaCreditoId ?? null) : null,
      createdAt: ahora,
      createdBy: actorId,
    }));
  if (comparar(neto, CERO) > 0) {
    filas.push({
      ventaId,
      medioPago: "efectivo",
      monto: aTexto(neto),
      numeroOperacion: null,
      montoRecibido: aTexto(recibido),
      vuelto: cobro.vuelto,
      createdAt: ahora,
      createdBy: actorId,
    });
  }
  return filas;
}

function pagosIngresados(pagos: z.infer<typeof esquemaPagoCaja>[]): PagoIngresado[] {
  return pagos.map((p) => ({
    medio: p.medio,
    monto: p.monto,
    numeroOperacion: p.numeroOperacion ?? null,
    ...(p.notaCreditoId ? { notaCreditoId: p.notaCreditoId } : {}),
  }));
}

interface PedidoBloqueado {
  id: string;
  numero: string;
  localId: string;
  clienteId: string;
  estado: EstadoPersonalizacion;
  total: string;
  adelanto: string;
  ventaAnticipoId: string;
  costoSublimado: string | null;
  listoEn: Date | null;
}

async function bloquearPedido(tx: Tx, pedidoId: string): Promise<PedidoBloqueado> {
  const [p] = await tx
    .select({
      id: pedidoPersonalizacion.id,
      numero: pedidoPersonalizacion.numero,
      localId: pedidoPersonalizacion.localId,
      clienteId: pedidoPersonalizacion.clienteId,
      estado: pedidoPersonalizacion.estado,
      total: pedidoPersonalizacion.total,
      adelanto: pedidoPersonalizacion.adelanto,
      ventaAnticipoId: pedidoPersonalizacion.ventaAnticipoId,
      costoSublimado: pedidoPersonalizacion.costoSublimado,
      listoEn: pedidoPersonalizacion.listoEn,
    })
    .from(pedidoPersonalizacion)
    .where(eq(pedidoPersonalizacion.id, pedidoId))
    .for("update");
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
  return p;
}

async function registrarEvento(
  tx: Tx,
  datos: {
    pedidoId: string;
    accion: AccionPersonalizacion | "registrar" | "corregir_costo" | "corregir_detalle";
    antes: EstadoPersonalizacion | null;
    despues: EstadoPersonalizacion;
    motivo?: string | null;
    actorId: string;
    ahora: Date;
  },
): Promise<void> {
  await tx.insert(pedidoPersonalizacionEvento).values({
    pedidoId: datos.pedidoId,
    accion: datos.accion,
    estadoAnterior: datos.antes,
    estadoNuevo: datos.despues,
    motivo: datos.motivo ?? null,
    usuarioId: datos.actorId,
    fecha: datos.ahora,
  });
}

function exigirMotivo(texto: string | null | undefined): string {
  const motivo = (texto ?? "").trim();
  if (motivo === "" || motivo.length > 500) {
    throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Escribe el motivo (hasta 500 caracteres).");
  }
  return motivo;
}

// ---------------------------------------------------------------------------------------------
// Registrar con el adelanto (secciones 4, 5 y 6.2)

export interface PedidoRegistrado {
  pedidoId: string;
  numero: string;
  ventaId: string;
  comprobanteId: string;
  serie: string;
  correlativo: number;
  total: string;
  adelanto: string;
  saldo: string;
  vuelto: string;
}

interface LineaCalculada {
  tipo: "prenda_stock" | "prenda_cliente" | "servicio";
  skuId: string | null;
  tarifaId: string | null;
  descripcion: string | null;
  cantidad: number;
  precioLista: string | null;
  origenPrecio: "base" | "escala" | "lista_cliente" | null;
  precioUnitario: string | null;
  montos: LineaVentaCalculada | null;
  motivo: LineaPreparada["motivo"];
  motivoTexto: string | null;
  detalle: string | null;
}

/**
 * Precio de cada línea: la prenda con la función de siempre (lista, escala y lista de la
 * clienta) y el servicio con su tarifa activa. La usan el registro y la cotización.
 */
async function calcularLineas(
  tx: Tx,
  lineas: z.infer<typeof esquemaRegistroPedido>["lineas"],
  listaPrecioId: string | null,
  ahora: Date,
): Promise<LineaCalculada[]> {
  const prendas = lineas.filter((l) => l.tipo === "prenda_stock");
  const skuIds = prendas.map((l) => l.skuId);
  const skus = await leerSkusParaVenta(tx, skuIds);
  const precios = await leerPreciosVigentes(tx, skuIds, listaPrecioId);
  const preparadas =
    prendas.length === 0
      ? []
      : prepararLineas({
          pedidas: prendas.map((l) => ({
            skuId: l.skuId,
            cantidad: l.cantidad,
            descuento: l.descuento ?? null,
            motivo: l.motivo ?? null,
            motivoTexto: l.motivoTexto ?? null,
          })),
          skus,
          precios,
          listaClienteId: listaPrecioId,
          descuentoTotal: null,
          tarifaIcbper: null,
          fecha: ahora,
        });
  const porSku = new Map(preparadas.map((p) => [p.skuId, p]));

  // El servicio, con su tarifa activa.
  const tarifaIds = lineas.flatMap((l) => (l.tipo === "servicio" ? [l.tarifaId] : []));
  const tarifas = new Map(
    (
      await tx
        .select()
        .from(personalizacionTarifa)
        .where(inArray(personalizacionTarifa.id, tarifaIds))
    ).map((t) => [t.id, t]),
  );

  return lineas.map((l) => {
    if (l.tipo === "prenda_stock") {
      const p = exigir(porSku.get(l.skuId), "Falta el precio de una prenda.");
      return {
        tipo: l.tipo,
        skuId: l.skuId,
        tarifaId: null,
        descripcion: null,
        cantidad: l.cantidad,
        precioLista: p.precioLista,
        origenPrecio: p.origenPrecio,
        precioUnitario: p.precioUnitario,
        montos: p,
        motivo: p.motivo,
        motivoTexto: p.motivoTexto,
        detalle: l.detalle ?? null,
      };
    }
    if (l.tipo === "prenda_cliente") {
      return {
        tipo: l.tipo,
        skuId: null,
        tarifaId: null,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        precioLista: null,
        origenPrecio: null,
        precioUnitario: null,
        montos: null,
        motivo: null,
        motivoTexto: null,
        detalle: l.detalle ?? null,
      };
    }
    const t = tarifas.get(l.tarifaId);
    if (!t?.activo) {
      throw new ErrorDeNegocio("TARIFA_NO_DISPONIBLE", "Un servicio elegido ya no está activo.");
    }
    const montos = calcularLineaVenta({
      cantidad: l.cantidad,
      precioUnitario: t.precio,
      afectacionIgv: "10",
      descuento: l.descuento ?? null,
    });
    const conDescuento = comparar(monto(montos.descuento), CERO) > 0;
    if (conDescuento && !l.motivo) {
      throw new ErrorDeNegocio("MOTIVO_DESCUENTO_REQUERIDO", "Elige el motivo del descuento.");
    }
    return {
      tipo: l.tipo,
      skuId: null,
      tarifaId: l.tarifaId,
      descripcion: null,
      cantidad: l.cantidad,
      precioLista: t.precio,
      origenPrecio: "base",
      precioUnitario: t.precio,
      montos,
      motivo: conDescuento ? (l.motivo ?? null) : null,
      motivoTexto: conDescuento ? (l.motivoTexto ?? null) : null,
      detalle: l.detalle ?? null,
    };
  });
}

export const esquemaCotizacionPedido = esquemaRegistroPedido.pick({
  clienteId: true,
  lineas: true,
});

export interface CotizacionPedido {
  total: string;
  adelantoMinimo: string;
  /** En el orden pedido; `null` en la prenda de la clienta (no se cobra). */
  lineas: { precioUnitario: string | null; total: string | null }[];
}

/**
 * Total del pedido y adelanto mínimo antes de cobrar (la pantalla de la caja). Con los mismos
 * precios que el registro, que vuelve a calcularlos.
 */
export async function cotizarPedidoPersonalizacion(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  entrada: z.input<typeof esquemaCotizacionPedido>,
  ahora: Date = new Date(),
): Promise<CotizacionPedido> {
  const datos = esquemaCotizacionPedido.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const { localId } = await exigirCajaDelEquipo(tx, tokenEquipo);
    autorizar(actor, "personalizacion.registrar", { localId, ahora });
    const cli = await leerClienteParaVenta(tx, datos.clienteId);
    const calculadas = await calcularLineas(tx, datos.lineas, cli.listaPrecioId, ahora);
    const total = aTexto(
      sumar(CERO, ...calculadas.flatMap((c) => (c.montos ? [monto(c.montos.total)] : []))),
    );
    return {
      total,
      adelantoMinimo: adelantoMinimo(total),
      lineas: calculadas.map((c) => ({
        precioUnitario: c.precioUnitario,
        total: c.montos?.total ?? null,
      })),
    };
  });
}

/**
 * Registra el pedido en la caja del equipo y cobra el adelanto: venta de anticipo con su
 * comprobante, pedido `registrado` con sus líneas y la prenda del stock al almacén
 * «Personalización». El descuento sobre el tope de quien vende y la venta bajo costo aún no se
 * aprueban aquí (llegan con la pantalla, 10.1d): se rechazan.
 */
export async function registrarPedidoPersonalizacion(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  entrada: DatosRegistroPedido,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<PedidoRegistrado> {
  const datos = esquemaRegistroPedido.parse(entrada);
  validarLineasPersonalizacion(
    datos.lineas.map((l) =>
      l.tipo === "prenda_stock"
        ? { tipo: l.tipo, skuId: l.skuId, cantidad: l.cantidad, detalle: l.detalle ?? null }
        : l.tipo === "prenda_cliente"
          ? {
              tipo: l.tipo,
              descripcion: l.descripcion,
              cantidad: l.cantidad,
              detalle: l.detalle ?? null,
            }
          : {
              tipo: l.tipo,
              tarifaId: l.tarifaId,
              cantidad: l.cantidad,
              detalle: l.detalle ?? null,
            },
    ),
  );
  const pagos = pagosIngresados(datos.pagos);
  validarMediosAdelanto(pagos);

  return obtenerDb().transaction(async (tx) => {
    const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
    const { localId, cajaId, almacenId } = equipo;
    autorizar(actor, "personalizacion.registrar", { localId, ahora });
    const turno = await exigirTurnoParaVender(tx, cajaId, ahora);

    let elegida: Actor | null = null;
    if (datos.vendedoraId !== null && datos.vendedoraId !== actor.id) {
      elegida = await obtenerActor(datos.vendedoraId);
      if (!elegida) throw new ErrorDeNegocio("VENDEDORA_INVALIDA", "Quien atendió no existe.");
    }
    const vendedoraId = vendedoraQueAtendio({ cobra: actor, elegida, localId, ahora });

    // La clienta: identificada y con teléfono, para avisarle cuando esté listo.
    const cli = await leerClienteParaVenta(tx, datos.clienteId);
    if (cli.idAprobacion === null) {
      throw new ErrorDeNegocio(
        "CLIENTE_REQUERIDO",
        "Un pedido de personalización es a nombre de una clienta identificada.",
      );
    }
    const [contacto] = await tx
      .select({ telefono: cliente.telefono })
      .from(cliente)
      .where(eq(cliente.id, cli.id));
    if (!contacto?.telefono?.trim()) {
      throw new ErrorDeNegocio(
        "CLIENTE_SIN_TELEFONO",
        "Anota el teléfono de la clienta para avisarle cuando el pedido esté listo.",
      );
    }

    // Precios: la prenda, con la función de siempre (lista, escala y lista de la clienta).
    const prendas = datos.lineas.filter((l) => l.tipo === "prenda_stock");
    const skuIds = prendas.map((l) => l.skuId);
    const calculadas = await calcularLineas(tx, datos.lineas, cli.listaPrecioId, ahora);
    const total = aTexto(
      sumar(CERO, ...calculadas.flatMap((c) => (c.montos ? [monto(c.montos.total)] : []))),
    );
    validarAdelanto({ total, adelanto: datos.adelanto });
    const anticipo = montosAnticipo(datos.adelanto);
    validarClienteComprobante({
      tipo: datos.tipoComprobante,
      total: anticipo.total,
      cliente: cli.datos,
    });
    const cobro = validarPagos(anticipo.total, pagos);

    // Descuento dentro del tope de quien vende (las aprobaciones llegan con la 10.1d).
    const politica = await leerPoliticaDescuento(tx);
    for (const c of calculadas) {
      if (!c.montos || comparar(monto(c.montos.descuento), CERO) <= 0) continue;
      const pide = aprobacionDescuento({
        bruto: c.montos.bruto,
        descuento: c.montos.descuento,
        politica,
        hayOtraEncargada: true,
      });
      if (pide !== "ninguna") {
        throw new ErrorDeNegocio(
          "REQUIERE_APROBACION_DESCUENTO",
          "El descuento pasa tu tope: en el pedido de personalización todavía no se aprueba.",
        );
      }
    }

    // Stock: la prenda pasa de la tienda al almacén «Personalización» (sección 5).
    const pz = await almacenPersonalizacion(tx, localId, actor.id);
    const existencias = await bloquearExistencias(
      tx,
      prendas.flatMap((l) => [
        { almacenId, skuId: l.skuId },
        { almacenId: pz, skuId: l.skuId },
      ]),
    );
    const reservado = await reservasActivasPorAlmacenSku(tx, skuIds, ahora);
    const faltantes: Faltante[] = [];
    const costos = new Map<string, string>();
    for (const l of prendas) {
      const e = existencias.get(clave(almacenId, l.skuId));
      const disponible = Math.max(
        0,
        (e?.cantidad ?? 0) - (reservado.get(`${almacenId}:${l.skuId}`) ?? 0),
      );
      if (!e || disponible < l.cantidad || e.costoPromedio === null) {
        faltantes.push({ skuId: l.skuId, disponible, solicitado: l.cantidad });
        continue;
      }
      costos.set(l.skuId, e.costoPromedio);
    }
    if (faltantes.length > 0) throw new StockInsuficiente(almacenId, faltantes);
    for (const c of calculadas) {
      if (c.tipo !== "prenda_stock" || !c.montos || !c.skuId) continue;
      const costo = exigir(costos.get(c.skuId), "Falta el costo de una prenda.");
      if (esBajoCosto({ valorUnitario: c.montos.valorUnitario, costoPromedio: costo })) {
        throw new ErrorDeNegocio(
          "REQUIERE_APROBACION_BAJO_COSTO",
          "Una prenda queda bajo su costo: en el pedido de personalización todavía no se aprueba.",
        );
      }
    }

    const numeroComprobante = await tomarCorrelativo(tx, {
      cajaId,
      tipo: datos.tipoComprobante,
      ahora,
    });

    // Venta de anticipo (PZ-P1): una línea por el monto del adelanto.
    const ventaId = randomUUID();
    await tx.insert(venta).values({
      id: ventaId,
      localId,
      cajaId,
      turnoCajaId: turno.id,
      almacenId,
      clienteId: cli.id,
      vendedoraId,
      tipo: "anticipo",
      tipoComprobante: datos.tipoComprobante,
      fecha: ahora,
      baseImponible: anticipo.baseImponible,
      igv: anticipo.igv,
      total: anticipo.total,
      createdBy: actor.id,
    });
    const valorUnitario = aTexto(dividir(monto(anticipo.total), monto("1.18")), 6);
    await tx.insert(ventaLinea).values({
      ventaId,
      tipo: "anticipo",
      skuId: null,
      cantidad: 1,
      precioLista: anticipo.total,
      origenPrecio: "base",
      precioUnitario: anticipo.total,
      afectacionIgv: "10",
      valorUnitario,
      baseImponible: anticipo.baseImponible,
      igv: anticipo.igv,
      total: anticipo.total,
      costoUnitario: "0",
      costoTotal: "0",
      createdAt: ahora,
    });
    await tx.insert(ventaPago).values(filasDePago(ventaId, pagos, cobro, actor.id, ahora));

    const [pedido] = await tx
      .insert(pedidoPersonalizacion)
      .values({
        localId,
        clienteId: cli.id,
        fechaPrometida: datos.fechaPrometida ?? fechaPrometidaPorDefecto(ahora),
        atendioId: vendedoraId,
        total,
        adelanto: anticipo.total,
        ventaAnticipoId: ventaId,
        createdAt: ahora,
        updatedAt: ahora,
        createdBy: actor.id,
      })
      .returning({ id: pedidoPersonalizacion.id, numero: pedidoPersonalizacion.numero });
    if (!pedido) throw new Error("No se creó el pedido.");

    const comprobanteId = randomUUID();
    await tx.insert(comprobante).values({
      id: comprobanteId,
      tipoDocumento: datos.tipoComprobante,
      serieId: numeroComprobante.serieId,
      serie: numeroComprobante.serie,
      correlativo: numeroComprobante.correlativo,
      fechaEmision: diaEnLima(ahora),
      ventaId,
      clienteTipoDocumento: cli.datos.tipoDocumento,
      clienteNumeroDocumento: cli.datos.numeroDocumento,
      clienteNombre: cli.datos.nombre,
      clienteDireccion: cli.datos.direccion,
      baseImponible: anticipo.baseImponible,
      igv: anticipo.igv,
      total: anticipo.total,
      createdBy: actor.id,
    });
    await tx.insert(comprobanteLinea).values({
      comprobanteId,
      skuId: null,
      descripcion: `Anticipo pedido de personalización ${pedido.numero}`,
      unidadMedida: "ZZ",
      cantidad: 1,
      valorUnitario,
      precioUnitario: anticipo.total,
      afectacionIgv: "10",
      baseImponible: anticipo.baseImponible,
      igv: anticipo.igv,
      total: anticipo.total,
      createdAt: ahora,
    });

    const lineaIds = calculadas.map(() => randomUUID());
    await tx.insert(pedidoPersonalizacionLinea).values(
      calculadas.map((c, i) => ({
        id: lineaIds[i],
        pedidoId: pedido.id,
        orden: i + 1,
        tipo: c.tipo,
        skuId: c.skuId,
        tarifaId: c.tarifaId,
        descripcion: c.descripcion,
        cantidad: c.cantidad,
        precioLista: c.precioLista,
        origenPrecio: c.origenPrecio,
        precioUnitario: c.precioUnitario,
        descuento: c.montos?.descuento ?? "0",
        descuentoMotivo: c.motivo,
        descuentoMotivoTexto: c.motivoTexto,
        total: c.montos?.total ?? "0",
        detalle: c.detalle,
        createdAt: ahora,
      })),
    );

    const movimientos: MovimientoARegistrar[] = calculadas.flatMap((c, i) => {
      if (c.tipo !== "prenda_stock" || !c.skuId) return [];
      const origen = { personalizacionLineaId: exigir(lineaIds[i], "Falta una línea.") };
      return [
        {
          almacenId,
          skuId: c.skuId,
          pedido: { tipo: "salida_transferencia" as const, cantidad: c.cantidad },
          origen,
        },
        {
          almacenId: pz,
          skuId: c.skuId,
          pedido: {
            tipo: "ingreso_transferencia" as const,
            cantidad: c.cantidad,
            costoUnitario: exigir(costos.get(c.skuId), "Falta el costo de una prenda."),
          },
          origen,
        },
      ];
    });
    if (movimientos.length > 0) {
      await registrarMovimientos(tx, { actorId: actor.id, existencias, fecha: ahora, movimientos });
    }

    await registrarEvento(tx, {
      pedidoId: pedido.id,
      accion: "registrar",
      antes: null,
      despues: "registrado",
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "pedido_personalizacion",
      entidadId: pedido.id,
      despues: {
        numero: pedido.numero,
        total,
        adelanto: anticipo.total,
        comprobante: `${numeroComprobante.serie}-${String(numeroComprobante.correlativo)}`,
        vendedoraId,
      },
      ip,
    });

    return {
      pedidoId: pedido.id,
      numero: pedido.numero,
      ventaId,
      comprobanteId,
      serie: numeroComprobante.serie,
      correlativo: numeroComprobante.correlativo,
      total,
      adelanto: anticipo.total,
      saldo: saldoPedido(total, anticipo.total),
      vuelto: cobro.vuelto,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Taller (sección 4 y 6.4)

export async function enviarAlTaller(
  actor: Actor,
  pedidoId: string,
  entrada: { tallerId: string },
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const { tallerId } = z.object({ tallerId: z.uuid() }).parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizar(actor, "personalizacion.gestionar", { localId: p.localId, ahora });
    const nuevo = validarTransicion(p.estado, "enviar");
    const [taller] = await tx
      .select({ activo: proveedor.activo })
      .from(proveedor)
      .where(eq(proveedor.id, tallerId));
    if (!taller?.activo) {
      throw new ErrorDeNegocio("TALLER_INVALIDO", "Elige un taller activo de Proveedores.");
    }
    await tx
      .update(pedidoPersonalizacion)
      .set({ estado: nuevo, tallerId, enviadoEn: ahora, updatedAt: ahora })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "enviar",
      antes: p.estado,
      despues: nuevo,
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pedido_personalizacion",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { estado: nuevo, tallerId },
      ip,
    });
  });
}

export const esquemaCostoSublimado = z.object({
  monto: esquemaMontoVenta,
  conFactura: z.boolean(),
  comprobante: z.string().trim().max(40).nullish(),
});

/** Vuelve del taller con lo que cobró: pasa a `listo` (PZ-29). */
export async function recibirDelTaller(
  actor: Actor,
  pedidoId: string,
  entrada: z.input<typeof esquemaCostoSublimado>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const datos = esquemaCostoSublimado.parse(entrada);
  const costo = costoSublimadoSinIgv({ monto: datos.monto, conFactura: datos.conFactura });
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizar(actor, "personalizacion.gestionar", { localId: p.localId, ahora });
    const nuevo = validarTransicion(p.estado, "recibir", { costoRegistrado: true });
    await tx
      .update(pedidoPersonalizacion)
      .set({
        estado: nuevo,
        costoSublimadoMonto: datos.monto,
        costoConFactura: datos.conFactura,
        costoSublimado: costo,
        tallerComprobante: datos.comprobante ?? null,
        listoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "recibir",
      antes: p.estado,
      despues: nuevo,
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pedido_personalizacion",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { estado: nuevo, costoSublimadoMonto: datos.monto, conFactura: datos.conFactura },
      ip,
    });
  });
}

/** PZ-20: el costo se corrige hasta antes de entregar, con auditoría. */
export async function corregirCostoSublimado(
  actor: Actor,
  pedidoId: string,
  entrada: z.input<typeof esquemaCostoSublimado>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const datos = esquemaCostoSublimado.parse(entrada);
  const costo = costoSublimadoSinIgv({ monto: datos.monto, conFactura: datos.conFactura });
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizar(actor, "personalizacion.gestionar", { localId: p.localId, ahora });
    validarCorregirCosto(p.estado);
    await tx
      .update(pedidoPersonalizacion)
      .set({
        costoSublimadoMonto: datos.monto,
        costoConFactura: datos.conFactura,
        costoSublimado: costo,
        tallerComprobante: datos.comprobante ?? null,
        updatedAt: ahora,
      })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "corregir_costo",
      antes: p.estado,
      despues: p.estado,
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pedido_personalizacion",
      entidadId: p.id,
      antes: { costoSublimado: p.costoSublimado },
      despues: { costoSublimadoMonto: datos.monto, conFactura: datos.conFactura, costo },
      ip,
    });
  });
}

/** PZ-30: el taller se equivocó; vuelve con motivo. El costo registrado se conserva. */
export async function rehacerEnTaller(
  actor: Actor,
  pedidoId: string,
  motivoTexto: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const motivo = exigirMotivo(motivoTexto);
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizar(actor, "personalizacion.gestionar", { localId: p.localId, ahora });
    const nuevo = validarTransicion(p.estado, "rehacer");
    await tx
      .update(pedidoPersonalizacion)
      .set({ estado: nuevo, listoEn: null, updatedAt: ahora })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "rehacer",
      antes: p.estado,
      despues: nuevo,
      motivo,
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pedido_personalizacion",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { estado: nuevo, motivo },
      ip,
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Entregar con el saldo (sección 6.3)

export const esquemaEntrega = z.object({
  /** Vacío solo si el adelanto fue del 100 % (PZ-13). */
  pagos: z.array(esquemaPagoCaja).max(10),
});

export interface PedidoEntregado {
  ventaId: string;
  comprobanteId: string;
  serie: string;
  correlativo: number;
  totalPedido: string;
  saldo: string;
  vuelto: string;
}

/**
 * Entrega el pedido `listo` en la caja de su tienda: venta final con todas las líneas (prendas al
 * costo del almacén «Personalización», servicios con el costo del sublimado repartido), que
 * descuenta el anticipo; cobra el saldo y saca las prendas del kardex.
 */
export async function entregarPedidoPersonalizacion(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  pedidoId: string,
  entrada: z.input<typeof esquemaEntrega>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<PedidoEntregado> {
  const datos = esquemaEntrega.parse(entrada);
  const pagos = pagosIngresados(datos.pagos);
  return obtenerDb().transaction(async (tx) => {
    const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
    const { localId, cajaId } = equipo;
    autorizar(actor, "personalizacion.registrar", { localId, ahora });
    const turno = await exigirTurnoParaVender(tx, cajaId, ahora);
    const p = await bloquearPedido(tx, pedidoId);
    if (p.localId !== localId) {
      throw new ErrorDeNegocio(
        "OTRA_TIENDA",
        "El pedido se entrega en la caja de la tienda donde se registró.",
      );
    }
    validarTransicion(p.estado, "entregar");
    const costoSublimado = exigir(p.costoSublimado, "El pedido listo no tiene costo.");

    const [anticipoVenta] = await tx
      .select({ id: venta.id, tipoComprobante: venta.tipoComprobante, estado: venta.estado })
      .from(venta)
      .where(eq(venta.id, p.ventaAnticipoId));
    const [anticipoComp] = await tx
      .select()
      .from(comprobante)
      .where(eq(comprobante.ventaId, p.ventaAnticipoId));
    if (!anticipoVenta || !anticipoComp || anticipoVenta.estado !== "completada") {
      throw new ErrorDeNegocio("ANTICIPO_INVALIDO", "El adelanto del pedido no está vigente.");
    }

    const lineas = await tx
      .select()
      .from(pedidoPersonalizacionLinea)
      .where(eq(pedidoPersonalizacionLinea.pedidoId, p.id))
      .orderBy(asc(pedidoPersonalizacionLinea.orden));
    const cobradas = lineas.filter((l) => l.tipo !== "prenda_cliente");
    const montos = cobradas.map((l) =>
      calcularLineaVenta({
        cantidad: l.cantidad,
        precioUnitario: exigir(l.precioUnitario, "Falta el precio de una línea."),
        afectacionIgv: "10",
        descuento:
          comparar(monto(l.descuento), CERO) > 0 ? { tipo: "monto", valor: l.descuento } : null,
      }),
    );
    // La afectación y la descripción de la prenda salen del catálogo, como en la caja.
    const skus = await leerSkusParaVenta(
      tx,
      cobradas.flatMap((l) => (l.skuId ? [l.skuId] : [])),
    );
    const tarifas = new Map(
      (
        await tx
          .select({ id: personalizacionTarifa.id, nombre: personalizacionTarifa.nombre })
          .from(personalizacionTarifa)
          .where(
            inArray(
              personalizacionTarifa.id,
              cobradas.flatMap((l) => (l.tarifaId ? [l.tarifaId] : [])),
            ),
          )
      ).map((t) => [t.id, t.nombre]),
    );
    const finales = cobradas.map((l, i) => {
      const s = l.skuId ? skus.get(l.skuId) : undefined;
      const afectacion = s?.afectacionIgv ?? "10";
      const m =
        afectacion === "10"
          ? exigir(montos[i], "Faltan los montos de una línea.")
          : calcularLineaVenta({
              cantidad: l.cantidad,
              precioUnitario: exigir(l.precioUnitario, "Falta el precio."),
              afectacionIgv: afectacion,
              descuento:
                comparar(monto(l.descuento), CERO) > 0
                  ? { tipo: "monto", valor: l.descuento }
                  : null,
            });
      return { linea: l, montos: m, sku: s, afectacion };
    });
    const totalLineas = aTexto(sumar(CERO, ...finales.map((f) => monto(f.montos.total))));
    if (comparar(monto(totalLineas), monto(p.total)) !== 0) {
      throw new Error("El total de las líneas no coincide con el del pedido.");
    }
    const anticipo = {
      total: anticipoComp.total,
      baseImponible: anticipoComp.baseImponible,
      igv: anticipoComp.igv,
    };
    const comp = montosComprobanteFinal(
      finales.map((f) => f.montos),
      anticipo,
    );
    const cobro = validarPagosSaldo(comp.total, pagos);
    const cli = await leerClienteParaVenta(tx, p.clienteId);

    // Costo del sublimado repartido entre los servicios (PZ-19).
    const servicios = finales.filter((f) => f.linea.tipo === "servicio");
    const repartidos = repartirCostoServicios(
      servicios.map((f) => ({ total: f.montos.total })),
      costoSublimado,
    );
    const costoServicio = new Map(servicios.map((f, i) => [f.linea.id, repartidos[i] ?? "0.00"]));

    // Prendas: salen del almacén «Personalización» al costo que tienen ahí.
    const pz = await almacenPersonalizacion(tx, localId, actor.id);
    const prendas = finales.filter((f) => f.linea.skuId !== null);
    const existencias = await bloquearExistencias(
      tx,
      prendas.map((f) => ({ almacenId: pz, skuId: exigir(f.linea.skuId, "Falta el SKU.") })),
    );
    const faltantes: Faltante[] = [];
    for (const f of prendas) {
      const e = existencias.get(clave(pz, f.linea.skuId ?? ""));
      if (!e || e.cantidad < f.linea.cantidad || e.costoPromedio === null) {
        faltantes.push({
          skuId: f.linea.skuId ?? "",
          disponible: e?.cantidad ?? 0,
          solicitado: f.linea.cantidad,
        });
      }
    }
    if (faltantes.length > 0) throw new StockInsuficiente(pz, faltantes);

    const numero = await tomarCorrelativo(tx, {
      cajaId,
      tipo: anticipoVenta.tipoComprobante,
      ahora,
    });

    const ventaId = randomUUID();
    const sumaCampo = (campo: "baseImponible" | "igv" | "descuento") =>
      aTexto(sumar(CERO, ...finales.map((f) => monto(f.montos[campo]))));
    const [atendio] = await tx
      .select({ atendioId: pedidoPersonalizacion.atendioId })
      .from(pedidoPersonalizacion)
      .where(eq(pedidoPersonalizacion.id, p.id));
    await tx.insert(venta).values({
      id: ventaId,
      localId,
      cajaId,
      turnoCajaId: turno.id,
      almacenId: pz,
      clienteId: p.clienteId,
      vendedoraId: exigir(atendio, "Falta quién atendió.").atendioId,
      tipo: "normal",
      anticipoVentaId: p.ventaAnticipoId,
      totalAnticipo: anticipo.total,
      tipoComprobante: anticipoVenta.tipoComprobante,
      fecha: ahora,
      descuentoTotal: sumaCampo("descuento"),
      baseImponible: sumaCampo("baseImponible"),
      igv: sumaCampo("igv"),
      total: totalLineas,
      createdBy: actor.id,
    });

    const lineaIds = finales.map(() => randomUUID());
    await tx.insert(ventaLinea).values(
      finales.map((f, i) => {
        const esPrenda = f.linea.skuId !== null;
        const costoUnitario = esPrenda
          ? exigir(
              existencias.get(clave(pz, f.linea.skuId ?? ""))?.costoPromedio,
              "Falta el costo de una prenda.",
            )
          : aTexto(
              dividir(monto(costoServicio.get(f.linea.id) ?? "0"), monto(String(f.linea.cantidad))),
              6,
            );
        return {
          id: lineaIds[i],
          ventaId,
          tipo: esPrenda ? ("producto" as const) : ("servicio" as const),
          skuId: f.linea.skuId,
          cantidad: f.linea.cantidad,
          precioLista: exigir(f.linea.precioLista, "Falta el precio de lista."),
          origenPrecio: exigir(f.linea.origenPrecio, "Falta el origen del precio."),
          precioUnitario: exigir(f.linea.precioUnitario, "Falta el precio."),
          descuento: f.montos.descuento,
          descuentoMotivo: f.linea.descuentoMotivo,
          descuentoMotivoTexto: f.linea.descuentoMotivoTexto,
          descuentoAutorizadoPor: f.linea.descuentoAutorizadoPor,
          afectacionIgv: f.afectacion,
          valorUnitario: f.montos.valorUnitario,
          baseImponible: f.montos.baseImponible,
          igv: f.montos.igv,
          total: f.montos.total,
          costoUnitario,
          costoTotal: esPrenda
            ? aTexto(multiplicar(monto(costoUnitario), monto(String(f.linea.cantidad))))
            : (costoServicio.get(f.linea.id) ?? "0.00"),
          createdAt: ahora,
        };
      }),
    );
    const filasPago = filasDePago(ventaId, pagos, cobro, actor.id, ahora);
    if (filasPago.length > 0) await tx.insert(ventaPago).values(filasPago);

    const comprobanteId = randomUUID();
    await tx.insert(comprobante).values({
      id: comprobanteId,
      tipoDocumento: anticipoVenta.tipoComprobante,
      serieId: numero.serieId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      fechaEmision: diaEnLima(ahora),
      ventaId,
      clienteTipoDocumento: cli.datos.tipoDocumento,
      clienteNumeroDocumento: cli.datos.numeroDocumento,
      clienteNombre: cli.datos.nombre,
      clienteDireccion: cli.datos.direccion,
      baseImponible: comp.baseImponible,
      igv: comp.igv,
      total: comp.total,
      totalAnticipo: anticipo.total,
      anticipoComprobanteId: anticipoComp.id,
      createdBy: actor.id,
    });
    await tx.insert(comprobanteLinea).values(
      finales.map((f) => ({
        comprobanteId,
        skuId: f.linea.skuId,
        descripcion: f.sku
          ? f.sku.descripcion
          : `Personalización: ${tarifas.get(f.linea.tarifaId ?? "") ?? "servicio"}`,
        unidadMedida: f.sku ? f.sku.unidadMedida : ("ZZ" as const),
        cantidad: f.linea.cantidad,
        valorUnitario: f.montos.valorUnitario,
        precioUnitario: exigir(f.linea.precioUnitario, "Falta el precio."),
        afectacionIgv: f.afectacion,
        baseImponible: f.montos.baseImponible,
        igv: f.montos.igv,
        total: f.montos.total,
        createdAt: ahora,
      })),
    );

    if (prendas.length > 0) {
      await registrarMovimientos(tx, {
        actorId: actor.id,
        existencias,
        fecha: ahora,
        movimientos: finales.flatMap((f, i) =>
          f.linea.skuId
            ? [
                {
                  almacenId: pz,
                  skuId: f.linea.skuId,
                  pedido: { tipo: "salida_venta" as const, cantidad: f.linea.cantidad },
                  origen: { ventaLineaId: exigir(lineaIds[i], "Falta una línea.") },
                },
              ]
            : [],
        ),
      });
    }

    // Puntos sobre el total del pedido (PZ-P9), al entregar.
    await registrarPuntosDeVenta(tx, {
      ventaId,
      clienteId: cli.idAprobacion,
      tipoComprobante: anticipoVenta.tipoComprobante,
      fecha: ahora,
      lineasProducto: finales.map((f) => f.montos.total),
      canje: null,
      actorId: actor.id,
    });

    await tx
      .update(pedidoPersonalizacion)
      .set({ estado: "entregado", ventaFinalId: ventaId, entregadoEn: ahora, updatedAt: ahora })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "entregar",
      antes: p.estado,
      despues: "entregado",
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "venta",
      entidadId: ventaId,
      despues: {
        pedido: p.numero,
        comprobante: `${numero.serie}-${String(numero.correlativo)}`,
        total: totalLineas,
        anticipo: anticipo.total,
        saldo: comp.total,
      },
      ip,
    });

    return {
      ventaId,
      comprobanteId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      totalPedido: totalLineas,
      saldo: comp.total,
      vuelto: cobro.vuelto,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Cancelar con devolución del adelanto (sección 6.5) y abandonar (PZ-P7)

export const esquemaCancelacion = z.object({
  motivo: z.string().trim().min(1).max(500),
  reembolso: z.object({
    medio: z.enum(["efectivo", "yape", "plin", "tarjeta", "transferencia"]),
    numeroOperacion: z.string().trim().max(40).nullish(),
  }),
});

export interface PedidoCancelado {
  devolucionId: string;
  notaCreditoId: string;
  serie: string;
  correlativo: number;
  reembolso: string;
}

/**
 * Cancela un pedido `registrado` desde la caja de su tienda: nota de crédito 01 por el
 * anticipo, el adelanto devuelto desde el turno (entra al arqueo como reembolso) y las prendas de
 * vuelta a la tienda.
 */
export async function cancelarPedidoPersonalizacion(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  pedidoId: string,
  entrada: z.input<typeof esquemaCancelacion>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<PedidoCancelado> {
  const datos = esquemaCancelacion.parse(entrada);
  const motivo = exigirMotivo(datos.motivo);
  const numeroOperacion = datos.reembolso.numeroOperacion?.trim() ?? "";
  if (datos.reembolso.medio !== "efectivo" && numeroOperacion === "") {
    throw new ErrorDeNegocio(
      "NUMERO_OPERACION_REQUERIDO",
      "Escribe el número de operación de la devolución.",
    );
  }
  return obtenerDb().transaction(async (tx) => {
    const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
    const { localId, cajaId, almacenId } = equipo;
    autorizar(actor, "personalizacion.cancelar", { localId, ahora });
    const turno = await exigirTurnoParaVender(tx, cajaId, ahora);
    const p = await bloquearPedido(tx, pedidoId);
    if (p.localId !== localId) {
      throw new ErrorDeNegocio(
        "OTRA_TIENDA",
        "El adelanto se devuelve en la caja de la tienda donde se registró.",
      );
    }
    const nuevo = validarTransicion(p.estado, "cancelar");

    const [anticipoVenta] = await tx
      .select()
      .from(venta)
      .where(eq(venta.id, p.ventaAnticipoId))
      .for("update");
    const [original] = await tx
      .select()
      .from(comprobante)
      .where(eq(comprobante.ventaId, p.ventaAnticipoId));
    if (!anticipoVenta || !original || anticipoVenta.estado !== "completada") {
      throw new ErrorDeNegocio("ANTICIPO_INVALIDO", "El adelanto del pedido no está vigente.");
    }
    const [lineaAnticipo] = await tx
      .select()
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, anticipoVenta.id));
    const [lineaComp] = await tx
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, original.id));
    if (!lineaAnticipo || !lineaComp) throw new Error("El anticipo no tiene su línea.");

    // Prendas de vuelta a la tienda, al costo con que entraron.
    const pz = await almacenPersonalizacion(tx, localId, actor.id);
    const lineas = await tx
      .select()
      .from(pedidoPersonalizacionLinea)
      .where(eq(pedidoPersonalizacionLinea.pedidoId, p.id))
      .orderBy(asc(pedidoPersonalizacionLinea.orden));
    const prendas = lineas.filter((l) => l.skuId !== null);
    const existencias = await bloquearExistencias(
      tx,
      prendas.flatMap((l) => [
        { almacenId: pz, skuId: l.skuId ?? "" },
        { almacenId, skuId: l.skuId ?? "" },
      ]),
    );
    const costoEntrada = new Map(
      (prendas.length > 0
        ? await tx
            .select({
              linea: movimientoKardex.personalizacionLineaId,
              costo: movimientoKardex.costoUnitario,
            })
            .from(movimientoKardex)
            .where(
              and(
                eq(movimientoKardex.tipo, "ingreso_transferencia"),
                inArray(
                  movimientoKardex.personalizacionLineaId,
                  prendas.map((l) => l.id),
                ),
              ),
            )
        : []
      ).map((r) => [r.linea ?? "", r.costo]),
    );

    const numero = await tomarCorrelativo(tx, {
      cajaId,
      tipo: "07",
      letra: original.tipoDocumento === "01" ? "F" : "B",
      ahora,
    });
    const devolucionId = randomUUID();
    await tx.insert(devolucion).values({
      id: devolucionId,
      ventaId: anticipoVenta.id,
      almacenId,
      fecha: ahora,
      motivo: "anticipo",
      tipo: "total",
      condicionesConfirmadas: false,
      saldoVenceEn: null,
      reembolsoMedioPago: datos.reembolso.medio,
      reembolsoMonto: anticipoVenta.total,
      reembolsoNumeroOperacion: datos.reembolso.medio === "efectivo" ? null : numeroOperacion,
      turnoCajaId: turno.id,
      baseImponible: anticipoVenta.baseImponible,
      igv: anticipoVenta.igv,
      total: anticipoVenta.total,
      createdBy: actor.id,
    });
    await tx.insert(devolucionLinea).values({
      devolucionId,
      ventaLineaId: lineaAnticipo.id,
      cantidad: 1,
      costoUnitario: "0",
      baseImponible: lineaAnticipo.baseImponible,
      igv: lineaAnticipo.igv,
      total: lineaAnticipo.total,
      createdAt: ahora,
    });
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
      baseImponible: original.baseImponible,
      igv: original.igv,
      total: original.total,
      createdBy: actor.id,
    });
    await tx.insert(comprobanteLinea).values({
      comprobanteId: notaCreditoId,
      skuId: null,
      descripcion: lineaComp.descripcion,
      unidadMedida: lineaComp.unidadMedida,
      cantidad: 1,
      valorUnitario: lineaComp.valorUnitario,
      precioUnitario: lineaComp.precioUnitario,
      afectacionIgv: lineaComp.afectacionIgv,
      baseImponible: lineaComp.baseImponible,
      igv: lineaComp.igv,
      total: lineaComp.total,
      createdAt: ahora,
    });

    if (prendas.length > 0) {
      await registrarMovimientos(tx, {
        actorId: actor.id,
        existencias,
        fecha: ahora,
        movimientos: prendas.flatMap((l): MovimientoARegistrar[] => {
          const skuId = l.skuId ?? "";
          const origen = { personalizacionLineaId: l.id };
          return [
            {
              almacenId: pz,
              skuId,
              pedido: { tipo: "salida_transferencia" as const, cantidad: l.cantidad },
              origen,
            },
            {
              almacenId,
              skuId,
              pedido: {
                tipo: "ingreso_transferencia" as const,
                cantidad: l.cantidad,
                costoUnitario: exigir(costoEntrada.get(l.id), "Falta el costo de entrada."),
              },
              origen,
            },
          ];
        }),
      });
    }

    await tx
      .update(pedidoPersonalizacion)
      .set({
        estado: nuevo,
        notaCreditoId,
        cerradoEn: ahora,
        cerradoPor: actor.id,
        motivoCierre: motivo,
        updatedAt: ahora,
      })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "cancelar",
      antes: p.estado,
      despues: nuevo,
      motivo,
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "pedido_personalizacion",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: {
        estado: nuevo,
        motivo,
        notaCredito: `${numero.serie}-${String(numero.correlativo)}`,
        reembolso: { medio: datos.reembolso.medio, monto: anticipoVenta.total },
      },
      ip,
    });
    return {
      devolucionId,
      notaCreditoId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      reembolso: anticipoVenta.total,
    };
  });
}

/**
 * PZ-31: el pedido `listo` hace 60 días o más se marca abandonado. Las prendas salen del almacén
 * «Personalización» con un movimiento de ajuste ligado a su línea; el adelanto no se devuelve.
 */
export async function abandonarPedidoPersonalizacion(
  actor: Actor,
  pedidoId: string,
  motivoTexto: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const motivo = exigirMotivo(motivoTexto);
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizar(actor, "personalizacion.cancelar", { localId: p.localId, ahora });
    const nuevo = validarTransicion(p.estado, "abandonar", {
      listoEn: p.listoEn ?? undefined,
      ahora,
    });
    const pz = await almacenPersonalizacion(tx, p.localId, actor.id);
    const prendas = (
      await tx
        .select()
        .from(pedidoPersonalizacionLinea)
        .where(eq(pedidoPersonalizacionLinea.pedidoId, p.id))
        .orderBy(asc(pedidoPersonalizacionLinea.orden))
    ).filter((l) => l.skuId !== null);
    if (prendas.length > 0) {
      const existencias = await bloquearExistencias(
        tx,
        prendas.map((l) => ({ almacenId: pz, skuId: l.skuId ?? "" })),
      );
      await registrarMovimientos(tx, {
        actorId: actor.id,
        existencias,
        fecha: ahora,
        movimientos: prendas.map((l) => ({
          almacenId: pz,
          skuId: l.skuId ?? "",
          pedido: { tipo: "ajuste_salida" as const, cantidad: l.cantidad },
          origen: { personalizacionLineaId: l.id },
        })),
      });
    }
    await tx
      .update(pedidoPersonalizacion)
      .set({
        estado: nuevo,
        cerradoEn: ahora,
        cerradoPor: actor.id,
        motivoCierre: motivo,
        updatedAt: ahora,
      })
      .where(eq(pedidoPersonalizacion.id, p.id));
    await registrarEvento(tx, {
      pedidoId: p.id,
      accion: "abandonar",
      antes: p.estado,
      despues: nuevo,
      motivo,
      actorId: actor.id,
      ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "pedido_personalizacion",
      entidadId: p.id,
      antes: { estado: p.estado },
      despues: { estado: nuevo, motivo },
      ip,
    });
  });
}
