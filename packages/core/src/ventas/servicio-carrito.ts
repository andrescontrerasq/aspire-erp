// Lo que la pantalla de venta consulta mientras se arma el carrito (docs/modulos/pos.md,
// secciones 4 y 5; entrega C2a). Nada de esto guarda: la venta se registra con `registrarVenta`,
// que vuelve a calcular todo. Aquí se usan las mismas funciones (`prepararLineas`,
// `requisitosDeLinea`), así lo que ve la caja y lo que se cobra salen de la misma cuenta.
// Nadie ve el costo en el POS: de la venta bajo costo solo se dice si hace falta aprobación.
import { obtenerDb } from "@aspire/db";
import {
  codigoBarras,
  color,
  existencia,
  numeroSerie,
  producto,
  sku,
  talla,
  usuario,
  usuarioLocal,
} from "@aspire/db/schema";
import { and, asc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import type { Ejecutor } from "../auditoria";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { buscarSkus } from "../catalogo/productos";
import type { OrigenPrecio } from "../catalogo/precios";
import { aplicarCuponALineas, documentoDeCupon, sinCupon } from "./servicio-cupon-venta";
import { porcentajeDescuento, type AprobacionDescuento } from "./descuentos";
import { repartirSinBolsas, sinBolsas, totalesVentaConBolsas } from "./bolsas";
import {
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
import { esquemaVenta } from "./servicio-venta";
import { ErrorDeNegocio } from "../errores";
import { normalizarSerie } from "../series/reglas";
import { canjeEnLineas } from "../puntos/reglas";
import { puntosParaCaja, type PuntosEnCaja } from "../puntos/servicio-caja";
import { prepararCanjeDeVenta, type CanjeDeVenta } from "../puntos/servicio-venta";

const esquemaCotizacion = esquemaVenta
  .pick({ clienteId: true, descuentoTotal: true, cupon: true, canjePuntosId: true })
  .extend({
    // El carrito vacío también se cotiza (la pantalla lo muestra en cero).
    lineas: z.array(esquemaVenta.shape.lineas.element).max(LIMITE_LINEAS_VENTA),
  });
export type DatosCotizacion = z.input<typeof esquemaCotizacion>;

export interface LineaCotizada {
  skuId: string;
  codigoSku: string;
  descripcion: string;
  cantidad: number;
  /** Lo que hay en el almacén de la tienda ahora (sin reservar: puede cambiar al cobrar). */
  stock: number;
  precioLista: string;
  origenPrecio: OrigenPrecio;
  precioUnitario: string;
  bruto: string;
  descuento: string;
  total: string;
  /** Porcentaje real del descuento sobre el bruto, con 2 decimales ("0.00" sin descuento). */
  porcentajeDescuento: string;
  /** Qué aprobación necesita el descuento de la línea, tal como está. */
  aprobacionDescuento: AprobacionDescuento;
  /** Si la línea queda bajo costo (requiere al admin). Nunca se dice el costo. */
  bajoCosto: boolean;
  /** Si el descuento de la línea es del cupón (no admite descuento manual, cupones.md P9). */
  conCupon: boolean;
  /** «Este producto no participa de la promoción» cuando el cupón la deja fuera por bajo costo. */
  avisoCupon: string | null;
  /** La parte del canje de puntos de la línea; `total` es antes del canje. */
  descuentoPuntos: string;
  /** Bolsa plástica: sin descuento, cupón ni puntos (bolsas.md, regla 5). */
  esBolsa: boolean;
  /** Su ICBPER, incluido en `total` y no en `bruto`; "0.00" si no es bolsa. */
  impuestoBolsas: string;
}

export interface Cotizacion {
  lineas: LineaCotizada[];
  /** El cupón aplicado, con lo que descuenta en total. */
  cupon: { codigo: string; descuento: string } | null;
  /** El canje de puntos reservado que se aplica al cobrar (puntos.md, regla 11). */
  canjePuntos: { id: string; puntos: number; monto: string } | null;
  /** Por qué el canje reservado ya no se puede aplicar a este carrito (por ejemplo, el tope). */
  avisoCanje: string | null;
  /** Los puntos del cliente; `null` con VARIOS o si el rol no los ve. */
  puntos: PuntosEnCaja | null;
  /** Total, base e IGV ya con el canje; `descuento` no lo incluye (va en `canjePuntos`). */
  total: string;
  descuento: string;
  baseImponible: string;
  igv: string;
  /** ICBPER de las bolsas plásticas, ya incluido en `total`. */
  impuestoBolsas: string;
}

/** Stock y costo promedio del almacén, sin bloquear (solo para mostrar). */
async function leerExistencias(
  db: Ejecutor,
  almacenId: string,
  skuIds: readonly string[],
): Promise<Map<string, { cantidad: number; costoPromedio: string | null }>> {
  if (skuIds.length === 0) return new Map();
  const filas = await db
    .select({
      skuId: existencia.skuId,
      cantidad: existencia.cantidad,
      costoPromedio: existencia.costoPromedio,
    })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), inArray(existencia.skuId, [...skuIds])));
  return new Map(filas.map((f) => [f.skuId, f]));
}

/**
 * Calcula el carrito de la caja del equipo como lo cobraría `registrarVenta`: precio por lista,
 * escala y cliente, montos con descuento e IGV, stock en la tienda y qué aprobaciones harían
 * falta. Lanza los mismos errores de negocio que la venta para un carrito que no se puede armar
 * (SKU que no se vende, sin precio, línea repetida, descuento inválido).
 */
export async function cotizarVenta(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosCotizacion,
): Promise<Cotizacion> {
  const entrada = esquemaCotizacion.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const { localId, almacenId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId, ahora });

  const cliente = await leerClienteParaVenta(db, entrada.clienteId);
  const skuIds = entrada.lineas.map((l) => l.skuId);
  const [skus, precios, existencias, codigos, politica, otraEncargada] = await Promise.all([
    leerSkusParaVenta(db, skuIds),
    leerPreciosVigentes(db, skuIds, cliente.listaPrecioId),
    leerExistencias(db, almacenId, skuIds),
    skuIds.length === 0
      ? Promise.resolve([])
      : db.select({ id: sku.id, codigo: sku.codigoSku }).from(sku).where(inArray(sku.id, skuIds)),
    leerPoliticaDescuento(db),
    hayOtraEncargada(db, localId, actor.id, ahora),
  ]);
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
    tarifaIcbper: await leerTarifaBolsas(db, skus, ahora),
    fecha: ahora,
  });
  // El cupón se calcula como al cobrar (con su candado, en una transacción corta que no guarda nada).
  const conCupon =
    entrada.cupon && preparadas.length > 0
      ? await db.transaction((tx) =>
          aplicarCuponALineas(tx, preparadas, {
            codigo: entrada.cupon ?? "",
            canal: "tienda",
            documento: documentoDeCupon(cliente.datos),
            ahora,
            almacenId,
            envio: null,
          }),
        )
      : null;
  const lineas = conCupon?.lineas ?? sinCupon(preparadas);
  const codigoDe = new Map(codigos.map((c) => [c.id, c.codigo]));
  // El canje reservado, validado como al cobrar (sin guardar nada). Si ya no entra en este carrito
  // (por ejemplo, quitaron un producto y pasa el tope), se avisa y no se aplica.
  let canje: CanjeDeVenta | null = null;
  let avisoCanje: string | null = null;
  if (entrada.canjePuntosId && lineas.length > 0) {
    const canjeId = entrada.canjePuntosId;
    try {
      canje = await db.transaction((tx) =>
        prepararCanjeDeVenta(tx, {
          canjeId,
          clienteId: cliente.idAprobacion,
          destino: { tipo: "caja" },
          productos: sinBolsas(lineas).map((l) => l.total),
          ahora,
        }),
      );
    } catch (error) {
      if (!(error instanceof ErrorDeNegocio)) throw error;
      avisoCanje = error.message;
    }
  }
  const montoCanje = canje?.monto ?? null;
  const canjeadas =
    montoCanje === null ? null : repartirSinBolsas(lineas, (p) => canjeEnLineas(p, montoCanje));
  const finales = lineas.map((l, i) => {
    const c = canjeadas?.[i];
    return c ? { ...l, ...c } : { ...l, descuentoPuntos: "0.00" };
  });
  const totales =
    finales.length === 0
      ? {
          total: "0.00",
          descuento: "0.00",
          baseImponible: "0.00",
          igv: "0.00",
          impuestoBolsas: "0.00",
        }
      : totalesVentaConBolsas(finales);
  const puntos = await puntosParaCaja(db, actor, {
    localId,
    clienteId: cliente.idAprobacion,
    productos: sinBolsas(lineas).map((l) => l.total),
    canjeId: canje?.id ?? null,
    ahora,
  });

  return {
    lineas: lineas.map((l, i) => {
      const e = existencias.get(l.skuId);
      const requisitos = requisitosDeLinea(l, {
        politica,
        hayOtraEncargada: otraEncargada,
        costoPromedio: e?.costoPromedio ?? null,
        cupon: l.cuponId && conCupon?.cupon ? conCupon.cupon : null,
      });
      return {
        skuId: l.skuId,
        codigoSku: codigoDe.get(l.skuId) ?? "",
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        stock: e?.cantidad ?? 0,
        precioLista: l.precioLista,
        origenPrecio: l.origenPrecio,
        precioUnitario: l.precioUnitario,
        bruto: l.bruto,
        descuento: l.descuento,
        total: l.total,
        porcentajeDescuento: porcentajeDescuento(l.bruto, l.descuento),
        aprobacionDescuento: requisitos.descuento,
        bajoCosto: requisitos.bajoCosto,
        conCupon: l.cuponId !== null,
        avisoCupon: l.avisoCupon,
        descuentoPuntos: canjeadas?.[i]?.descuentoPuntos ?? "0.00",
        esBolsa: l.esBolsa,
        impuestoBolsas: l.impuestoBolsas,
      };
    }),
    cupon: conCupon?.cupon
      ? { codigo: conCupon.cupon.codigo, descuento: conCupon.descuentoTotal }
      : null,
    canjePuntos: canje ? { id: canje.id, puntos: canje.puntos, monto: canje.monto } : null,
    avisoCanje,
    puntos,
    total: totales.total,
    descuento: totales.descuento,
    baseImponible: totales.baseImponible,
    igv: totales.igv,
    impuestoBolsas: totales.impuestoBolsas,
  };
}

export interface SkuParaVender {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  /** Precio de la lista base por unidad (sin escala ni lista del cliente). */
  precioBase: string | null;
  /** Stock en el almacén de la tienda de la caja. */
  stock: number;
  /** Se vende escaneando una serie por unidad (garantias.md 4.3). */
  controlaSerie: boolean;
}

export interface ResultadoBusquedaVenta {
  /**
   * El texto es un código de barras o de SKU exacto: la caja agrega el producto sin preguntar
   * (así funciona el lector).
   */
  porCodigo: boolean;
  resultados: SkuParaVender[];
  /**
   * El texto era la serie de una sola unidad `en_stock` en el almacén de la caja (garantias.md
   * 4.3): la caja agrega su SKU con esa serie.
   */
  serie?: string;
}

/**
 * Busca qué vender en la caja del equipo: un código de barras o de SKU exacto va directo a su
 * SKU; si no, por nombre o código de producto. Solo SKUs activos, con el stock de la tienda.
 */
export async function buscarParaVender(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  texto: string,
): Promise<ResultadoBusquedaVenta> {
  const db = obtenerDb();
  const { localId, almacenId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId });
  const t = texto.trim().slice(0, 100);
  if (t.length < 2) return { porCodigo: false, resultados: [] };

  let encontrados = await buscarSkus(actor, t);
  // La serie sola: si coincide con una única unidad en stock de esta tienda, va directo a su SKU.
  let serieEncontrada: string | undefined;
  if (encontrados.length === 0) {
    const serie = serieSiValida(t);
    const unidades = serie
      ? await db
          .select({ skuId: numeroSerie.skuId, codigoSku: sku.codigoSku })
          .from(numeroSerie)
          .innerJoin(sku, eq(sku.id, numeroSerie.skuId))
          .where(
            and(
              eq(numeroSerie.serie, serie),
              eq(numeroSerie.estado, "en_stock"),
              eq(numeroSerie.almacenId, almacenId),
            ),
          )
          .limit(2)
      : [];
    const [unica, otra] = unidades;
    if (serie && unica && !otra) {
      encontrados = (await buscarSkus(actor, unica.codigoSku)).filter((s) => s.id === unica.skuId);
      if (encontrados.length === 1) serieEncontrada = serie;
    }
  }
  const stock = await leerExistencias(
    db,
    almacenId,
    encontrados.map((s) => s.id),
  );
  const [porBarras] = await db
    .select({ skuId: codigoBarras.skuId })
    .from(codigoBarras)
    .where(eq(codigoBarras.codigo, t))
    .limit(1);
  const exacto =
    encontrados.length === 1 &&
    (serieEncontrada !== undefined ||
      porBarras?.skuId === encontrados[0]?.id ||
      encontrados[0]?.codigoSku.toUpperCase() === t.toUpperCase());

  return {
    porCodigo: exacto,
    ...(serieEncontrada ? { serie: serieEncontrada } : {}),
    resultados: encontrados.map((s) => ({
      skuId: s.id,
      codigoSku: s.codigoSku,
      producto: s.producto,
      talla: s.talla,
      color: s.color,
      precioBase: s.precioBase,
      stock: stock.get(s.id)?.cantidad ?? 0,
      controlaSerie: s.controlaSerie,
    })),
  };
}

/** El texto como serie, o `null` si no puede serlo (así una búsqueda por nombre no falla). */
function serieSiValida(texto: string): string | null {
  try {
    return normalizarSerie(texto);
  } catch {
    return null;
  }
}

export interface BolsasParaVender {
  /** Las bolsas plásticas a la venta, por nombre y talla. */
  bolsas: SkuParaVender[];
  /** El ICBPER de hoy por bolsa; `null` si no hay bolsas. */
  icbper: string | null;
}

/**
 * Para el botón «+ Bolsa plástica» de la caja (bolsas.md, regla 2): los SKU activos de productos
 * que pagan ICBPER, con precio en la lista base.
 */
export async function listarBolsasParaVender(
  actor: Actor,
  tokenEquipo: string | null | undefined,
): Promise<BolsasParaVender> {
  const db = obtenerDb();
  const ahora = new Date();
  const { localId, almacenId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId, ahora });
  const filas = await db
    .select({
      skuId: sku.id,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(and(eq(producto.pagaIcbper, true), eq(producto.activo, true), eq(sku.activo, true)))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(sku.codigoSku));
  const ids = filas.map((f) => f.skuId);
  const [precios, stock, skus] = await Promise.all([
    leerPreciosVigentes(db, ids, null),
    leerExistencias(db, almacenId, ids),
    leerSkusParaVenta(db, ids),
  ]);
  const bolsas = filas.flatMap((f) => {
    const p = precios.find(
      (x) => x.skuId === f.skuId && x.cantidadMinima === 1 && x.vigenteDesde <= ahora,
    );
    return p
      ? [
          {
            ...f,
            precioBase: p.precio,
            stock: stock.get(f.skuId)?.cantidad ?? 0,
            // Una bolsa que paga ICBPER no puede controlar serie (garantias.md 4.1).
            controlaSerie: false,
          },
        ]
      : [];
  });
  return {
    bolsas,
    icbper: bolsas.length > 0 ? await leerTarifaBolsas(db, skus, ahora) : null,
  };
}

export interface QuienAtiende {
  id: string;
  nombre: string;
}

/**
 * Para el campo «Atendió»: los usuarios activos y vigentes de la tienda de la caja que pueden
 * vender (encargadas y vendedoras con ese local). Quien cobra va primero. La venta lo vuelve a
 * validar con `vendedoraQueAtendio`.
 */
export async function listarQuienesAtienden(
  actor: Actor,
  tokenEquipo: string | null | undefined,
): Promise<QuienAtiende[]> {
  const db = obtenerDb();
  const ahora = new Date();
  const { localId } = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId, ahora });
  const filas = await db
    .select({ id: usuario.id, nombre: usuario.name })
    .from(usuario)
    .innerJoin(usuarioLocal, eq(usuarioLocal.usuarioId, usuario.id))
    .where(
      and(
        eq(usuarioLocal.localId, localId),
        inArray(usuario.rol, ["encargada", "vendedora"]),
        eq(usuario.activo, true),
        or(isNull(usuario.vigenteHasta), gte(usuario.vigenteHasta, diaEnLima(ahora))),
      ),
    )
    .orderBy(asc(usuario.name));
  const [quienCobra] = await db
    .select({ id: usuario.id, nombre: usuario.name })
    .from(usuario)
    .where(eq(usuario.id, actor.id));
  const otros = filas.filter((f) => f.id !== actor.id);
  return quienCobra ? [quienCobra, ...otros] : otros;
}
