// Lo que comparten la venta y las aprobaciones (docs/modulos/pos.md, sección 5): leer los SKUs,
// precios, cliente y topes, y calcular las líneas con las reglas puras de la entrega A. El
// servidor siempre recalcula: el precio y los montos nunca vienen del navegador.
import {
  cliente,
  color,
  listaPrecio,
  politicaDescuento,
  precio,
  producto,
  sku,
  talla,
  usuario,
  usuarioLocal,
  NUMERO_DOCUMENTO_VARIOS,
} from "@aspire/db/schema";
import { and, eq, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import { diaEnLima } from "../acceso/vigencia";
import type { Ejecutor } from "../auditoria";
import { elegirPrecio, type OrigenPrecio, type PrecioVigente } from "../catalogo/precios";
import { aTexto, comparar, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { leerTarifasIcbper } from "../catalogo/bolsas-servicio";
import { esBajoCosto } from "./aprobaciones";
import { calcularLineaBolsa, repartirSinBolsas, tarifaIcbperVigente } from "./bolsas";
import type { ClienteDeVenta } from "./comprobante";
import { repartirDescuentoTotal } from "./descuento-total";
import {
  aprobacionDescuento,
  MOTIVOS_DESCUENTO,
  type AprobacionDescuento,
  type MotivoDescuento,
  type PoliticaDescuento,
} from "./descuentos";
import {
  calcularLineaVenta,
  techoADecimos,
  type AfectacionIgvVenta,
  type DescuentoPedido,
  type LineaVentaCalculada,
} from "./montos";

export const LIMITE_LINEAS_VENTA = 200;

const esquemaMonto = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, "Escribe un monto válido, por ejemplo 59.90.");

export const esquemaMotivoDescuento = z.object({
  motivo: z.enum(MOTIVOS_DESCUENTO).nullish(),
  motivoTexto: z.string().trim().max(200).nullish(),
});

export const esquemaDescuento = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("monto"), valor: esquemaMonto }),
  z.object({
    tipo: z.literal("porcentaje"),
    valor: z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d{1,2})?$/, "Escribe un porcentaje válido, por ejemplo 5."),
  }),
]);

export const esquemaMontoVenta = esquemaMonto;

/** Una línea del carrito tal como la manda la caja. */
export interface LineaPedida {
  skuId: string;
  cantidad: number;
  descuento: DescuentoPedido | null;
  motivo: MotivoDescuento | null;
  motivoTexto: string | null;
}

/** El descuento sobre el total de la venta («te dejo las tres en S/ 200»). */
export interface DescuentoTotalPedido {
  total: string;
  motivo: MotivoDescuento | null;
  motivoTexto: string | null;
}

export interface SkuParaVenta {
  skuId: string;
  descripcion: string;
  unidadMedida: "NIU" | "ZZ";
  afectacionIgv: AfectacionIgvVenta;
  admiteCambio: boolean;
  /** Bolsa plástica: paga ICBPER y solo se vende en la caja (bolsas.md). */
  esBolsa: boolean;
  vendible: boolean;
}

export interface LineaPreparada extends LineaVentaCalculada {
  skuId: string;
  cantidad: number;
  descripcion: string;
  unidadMedida: "NIU" | "ZZ";
  afectacionIgv: AfectacionIgvVenta;
  precioLista: string;
  origenPrecio: OrigenPrecio;
  precioUnitario: string;
  motivo: MotivoDescuento | null;
  motivoTexto: string | null;
  esBolsa: boolean;
  /** ICBPER de la línea, incluido en `total`; "0.00" si no es bolsa. */
  impuestoBolsas: string;
}

export interface ClienteParaVenta {
  id: string;
  /** `null` si es VARIOS (así lo guarda la aprobación). */
  idAprobacion: string | null;
  listaPrecioId: string | null;
  datos: ClienteDeVenta;
}

/** SKUs con su descripción para el comprobante. `vendible`: SKU y producto activos. */
export async function leerSkusParaVenta(
  db: Ejecutor,
  skuIds: readonly string[],
): Promise<Map<string, SkuParaVenta>> {
  if (skuIds.length === 0) return new Map();
  const filas = await db
    .select({
      skuId: sku.id,
      nombre: producto.nombre,
      talla: talla.codigo,
      color: color.nombre,
      unidadMedida: producto.unidadMedida,
      afectacionIgv: producto.afectacionIgv,
      admiteCambio: producto.admiteCambio,
      esBolsa: producto.pagaIcbper,
      skuActivo: sku.activo,
      productoActivo: producto.activo,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(inArray(sku.id, [...skuIds]));
  return new Map(
    filas.map((f) => [
      f.skuId,
      {
        skuId: f.skuId,
        descripcion: [f.nombre, f.talla, f.color].filter(Boolean).join(" "),
        unidadMedida: f.unidadMedida,
        afectacionIgv: f.afectacionIgv,
        admiteCambio: f.admiteCambio,
        esBolsa: f.esBolsa,
        vendible: f.skuActivo && f.productoActivo,
      },
    ]),
  );
}

/**
 * La tarifa del ICBPER que rige ese día, o `null` si ninguno de los productos es una bolsa (así
 * una venta normal no depende de ella).
 */
export async function leerTarifaBolsas(
  db: Ejecutor,
  skus: ReadonlyMap<string, SkuParaVenta>,
  fecha: Date,
): Promise<string | null> {
  if (![...skus.values()].some((s) => s.esBolsa)) return null;
  return tarifaIcbperVigente(await leerTarifasIcbper(db), fecha);
}

/** Precios vigentes de la lista base y, si hay, de la lista del cliente. */
export async function leerPreciosVigentes(
  db: Ejecutor,
  skuIds: readonly string[],
  listaClienteId: string | null,
): Promise<PrecioVigente[]> {
  if (skuIds.length === 0) return [];
  const filas = await db
    .select({
      listaId: precio.listaPrecioId,
      tipoLista: listaPrecio.tipo,
      skuId: precio.skuId,
      cantidadMinima: precio.cantidadMinima,
      precio: precio.precio,
      vigenteDesde: precio.vigenteDesde,
      vigenteHasta: precio.vigenteHasta,
    })
    .from(precio)
    .innerJoin(listaPrecio, eq(listaPrecio.id, precio.listaPrecioId))
    .where(
      and(
        inArray(precio.skuId, [...skuIds]),
        isNull(precio.vigenteHasta),
        eq(listaPrecio.activo, true),
        listaClienteId === null
          ? eq(listaPrecio.tipo, "base")
          : or(eq(listaPrecio.tipo, "base"), eq(listaPrecio.id, listaClienteId)),
      ),
    );
  return filas.map(({ tipoLista, ...f }) => ({ ...f, esBase: tipoLista === "base" }));
}

/** El cliente de la venta (VARIOS si no se elige). Debe estar activo. */
export async function leerClienteParaVenta(
  db: Ejecutor,
  clienteId: string | null,
): Promise<ClienteParaVenta> {
  const [fila] = await db
    .select({
      id: cliente.id,
      tipoDocumento: cliente.tipoDocumento,
      numeroDocumento: cliente.numeroDocumento,
      nombre: cliente.nombre,
      direccion: cliente.direccion,
      listaPrecioId: cliente.listaPrecioId,
      activo: cliente.activo,
    })
    .from(cliente)
    .where(
      clienteId === null
        ? and(eq(cliente.tipoDocumento, "0"), eq(cliente.numeroDocumento, NUMERO_DOCUMENTO_VARIOS))
        : eq(cliente.id, clienteId),
    );
  if (!fila) {
    if (clienteId === null) throw new Error("Falta el cliente VARIOS: corre pnpm db:seed.");
    throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  }
  if (!fila.activo) {
    throw new ErrorDeNegocio("CLIENTE_INACTIVO", "Ese cliente está desactivado.");
  }
  const esVarios = fila.tipoDocumento === "0";
  return {
    id: fila.id,
    idAprobacion: esVarios ? null : fila.id,
    listaPrecioId: fila.listaPrecioId,
    datos: {
      tipoDocumento: fila.tipoDocumento,
      numeroDocumento: fila.numeroDocumento,
      nombre: fila.nombre,
      direccion: fila.direccion,
    },
  };
}

/** Topes de `politica_descuento` (vendedora y encargada; el admin no tiene tope). */
export async function leerPoliticaDescuento(db: Ejecutor): Promise<PoliticaDescuento> {
  const filas = await db
    .select({ rol: politicaDescuento.rol, tope: politicaDescuento.porcentajeMaximo })
    .from(politicaDescuento);
  const tope = (rol: string) => filas.find((f) => f.rol === rol)?.tope;
  const topeVendedora = tope("vendedora");
  const topeEncargada = tope("encargada");
  if (!topeVendedora || !topeEncargada) {
    throw new Error("Faltan los topes de descuento: corre pnpm db:seed.");
  }
  return { topeVendedora, topeEncargada };
}

/** Si en la tienda hay otra encargada activa y vigente, con PIN, que pueda aprobar. */
export async function hayOtraEncargada(
  db: Ejecutor,
  localId: string,
  vendedorId: string,
  ahora: Date,
): Promise<boolean> {
  const filas = await db
    .select({ id: usuario.id })
    .from(usuario)
    .innerJoin(usuarioLocal, eq(usuarioLocal.usuarioId, usuario.id))
    .where(
      and(
        eq(usuarioLocal.localId, localId),
        eq(usuario.rol, "encargada"),
        eq(usuario.activo, true),
        isNotNull(usuario.pinAprobacionHash),
        ne(usuario.id, vendedorId),
        or(isNull(usuario.vigenteHasta), gte(usuario.vigenteHasta, diaEnLima(ahora))),
      ),
    )
    .limit(1);
  return filas.length > 0;
}

function motivoDeLinea(
  descuento: string,
  motivo: MotivoDescuento | null,
  motivoTexto: string | null,
): { motivo: MotivoDescuento | null; motivoTexto: string | null } {
  if (comparar(monto(descuento), monto("0")) === 0) return { motivo: null, motivoTexto: null };
  if (!motivo) {
    throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Elige el motivo del descuento.");
  }
  if (motivo === "otro" && !motivoTexto) {
    throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Escribe el motivo del descuento.");
  }
  return { motivo, motivoTexto: motivoTexto || null };
}

/**
 * Calcula las líneas: precio por lista y escala (y lista del cliente), montos con descuento
 * por línea o repartido desde el total. Lanza `ErrorDeNegocio` si un SKU se repite, no se
 * vende, no tiene precio, o el descuento no es válido.
 *
 * La bolsa plástica suma el ICBPER a su total y no admite descuento (bolsas.md, reglas 3 y 5): el
 * descuento sobre el total se reparte entre los demás productos, y `descuentoTotal.total` sigue
 * siendo lo que paga el cliente, bolsas incluidas.
 */
export function prepararLineas(datos: {
  pedidas: readonly LineaPedida[];
  skus: ReadonlyMap<string, SkuParaVenta>;
  precios: readonly PrecioVigente[];
  listaClienteId: string | null;
  descuentoTotal: DescuentoTotalPedido | null;
  /** `null` = aquí no se venden bolsas plásticas: chat, web y personalización (BO-P3). */
  tarifaIcbper: string | null;
  fecha: Date;
}): LineaPreparada[] {
  const vistos = new Set<string>();
  const base = datos.pedidas.map((p) => {
    if (vistos.has(p.skuId)) {
      throw new ErrorDeNegocio(
        "LINEA_REPETIDA",
        "Un producto aparece en dos líneas: súmalo en una sola.",
      );
    }
    vistos.add(p.skuId);
    const s = datos.skus.get(p.skuId);
    if (!s?.vendible) {
      throw new ErrorDeNegocio("SKU_NO_VENDIBLE", "Un producto del carrito no está a la venta.");
    }
    if (s.esBolsa && datos.tarifaIcbper === null) {
      throw new ErrorDeNegocio(
        "BOLSA_SOLO_EN_CAJA",
        "La bolsa plástica solo se vende en la caja: este pedido sale en caja o papel.",
      );
    }
    if (s.esBolsa && p.descuento) {
      throw new ErrorDeNegocio("BOLSA_SIN_DESCUENTO", "La bolsa plástica no lleva descuento.");
    }
    if (datos.descuentoTotal && p.descuento) {
      throw new ErrorDeNegocio(
        "DESCUENTO_DOBLE",
        "El descuento sobre el total reemplaza los descuentos por línea.",
      );
    }
    const elegido = elegirPrecio({
      precios: datos.precios,
      skuId: p.skuId,
      cantidad: p.cantidad,
      listaClienteId: datos.listaClienteId,
      fecha: datos.fecha,
    });
    return { pedida: p, sku: s, elegido };
  });

  const sinDescuento = base.map(({ pedida, sku: s, elegido }) => {
    const linea = { cantidad: pedida.cantidad, precioUnitario: elegido.precioUnitario };
    return s.esBolsa
      ? {
          ...calcularLineaBolsa({
            ...linea,
            tarifaIcbper: exigir(datos.tarifaIcbper, "Falta la tarifa del ICBPER."),
          }),
          esBolsa: true,
        }
      : {
          ...calcularLineaVenta({ ...linea, afectacionIgv: s.afectacionIgv, descuento: null }),
          impuestoBolsas: "0.00",
          esBolsa: false,
        };
  });
  const totalPedido = datos.descuentoTotal?.total ?? null;
  const reparto =
    totalPedido === null
      ? null
      : repartirSinBolsas(sinDescuento, (productos) => {
          const bolsas = sinDescuento.filter((l) => l.esBolsa).map((l) => monto(l.total));
          const deProductos = restar(monto(totalPedido), sumar(monto("0"), ...bolsas));
          return repartirDescuentoTotal(productos, aTexto(deProductos)).lineas;
        });

  return base.map(({ pedida, sku: s, elegido }, i) => {
    const previa = exigir(sinDescuento[i], "Falta el cálculo de una línea.");
    const { bruto } = previa;
    const totalReparto = reparto?.[i]?.total;
    const descuento: DescuentoPedido | null =
      totalReparto !== undefined
        ? comparar(monto(totalReparto), monto(bruto)) === 0
          ? null
          : { tipo: "monto", valor: aTexto(restar(monto(bruto), monto(totalReparto))) }
        : pedida.descuento;
    const montos = previa.esBolsa
      ? previa
      : {
          ...calcularLineaVenta({
            cantidad: pedida.cantidad,
            precioUnitario: elegido.precioUnitario,
            afectacionIgv: s.afectacionIgv,
            descuento,
          }),
          impuestoBolsas: "0.00",
          esBolsa: false,
        };
    const motivo = datos.descuentoTotal
      ? motivoDeLinea(
          montos.descuento,
          datos.descuentoTotal.motivo,
          datos.descuentoTotal.motivoTexto,
        )
      : motivoDeLinea(montos.descuento, pedida.motivo, pedida.motivoTexto);
    return {
      ...montos,
      skuId: pedida.skuId,
      cantidad: pedida.cantidad,
      descripcion: s.descripcion,
      unidadMedida: s.unidadMedida,
      afectacionIgv: s.afectacionIgv,
      precioLista: elegido.precioLista,
      origenPrecio: elegido.origen,
      precioUnitario: elegido.precioUnitario,
      ...motivo,
    };
  });
}

/**
 * Una línea calculada desde su total final (para pedir una aprobación). El total debe ser
 * múltiplo de S/ 0.10, mayor que cero y no mayor que el bruto. El de una bolsa plástica es
 * siempre su precio más el ICBPER (`BOLSA_SIN_DESCUENTO`).
 */
export function prepararLineaConTotal(datos: {
  skuId: string;
  cantidad: number;
  total: string;
  motivo: MotivoDescuento | null;
  motivoTexto: string | null;
  skus: ReadonlyMap<string, SkuParaVenta>;
  precios: readonly PrecioVigente[];
  listaClienteId: string | null;
  tarifaIcbper: string | null;
  fecha: Date;
}): LineaPreparada {
  const total = monto(datos.total);
  if (comparar(monto(techoADecimos(datos.total)), total) !== 0) {
    throw new ErrorDeNegocio(
      "TOTAL_INVALIDO",
      "El total de la línea debe ser múltiplo de S/ 0.10.",
    );
  }
  const [sinDescuento] = prepararLineas({
    pedidas: [
      {
        skuId: datos.skuId,
        cantidad: datos.cantidad,
        descuento: null,
        motivo: null,
        motivoTexto: null,
      },
    ],
    skus: datos.skus,
    precios: datos.precios,
    listaClienteId: datos.listaClienteId,
    descuentoTotal: null,
    tarifaIcbper: datos.tarifaIcbper,
    fecha: datos.fecha,
  });
  if (!sinDescuento) throw new Error("Línea sin calcular.");
  if (sinDescuento.esBolsa) {
    if (comparar(total, monto(sinDescuento.total)) !== 0) {
      throw new ErrorDeNegocio("BOLSA_SIN_DESCUENTO", "La bolsa plástica no lleva descuento.");
    }
    return sinDescuento;
  }
  if (comparar(total, monto(sinDescuento.bruto)) > 0) {
    throw new ErrorDeNegocio("TOTAL_INVALIDO", "El total de la línea no puede pasar su precio.");
  }
  const [linea] = prepararLineas({
    pedidas: [
      {
        skuId: datos.skuId,
        cantidad: datos.cantidad,
        descuento:
          comparar(total, monto(sinDescuento.bruto)) === 0
            ? null
            : { tipo: "monto", valor: aTexto(restar(monto(sinDescuento.bruto), total)) },
        motivo: datos.motivo,
        motivoTexto: datos.motivoTexto,
      },
    ],
    skus: datos.skus,
    precios: datos.precios,
    listaClienteId: datos.listaClienteId,
    descuentoTotal: null,
    tarifaIcbper: datos.tarifaIcbper,
    fecha: datos.fecha,
  });
  if (!linea) throw new Error("Línea sin calcular.");
  return linea;
}

/** Qué aprobaciones necesita una línea ya calculada. */
export interface RequisitosLinea {
  descuento: AprobacionDescuento;
  bajoCosto: boolean;
}

export function requisitosDeLinea(
  linea: Pick<LineaPreparada, "bruto" | "descuento" | "valorUnitario">,
  contexto: {
    politica: PoliticaDescuento;
    hayOtraEncargada: boolean;
    costoPromedio: string | null;
    /**
     * Si el descuento de la línea es de un cupón: no pide aprobación de tope (lo aprobó quien creó
     * el cupón, cupones.md CU-66) y, si un `admin` aprobó el cupón bajo costo, tampoco de bajo costo.
     */
    cupon?: { aprobadoBajoCosto: boolean } | null;
  },
): RequisitosLinea {
  const conDescuento = comparar(monto(linea.descuento), monto("0")) > 0;
  if (contexto.cupon) {
    return {
      descuento: "ninguna",
      bajoCosto:
        !contexto.cupon.aprobadoBajoCosto &&
        contexto.costoPromedio !== null &&
        esBajoCosto({ valorUnitario: linea.valorUnitario, costoPromedio: contexto.costoPromedio }),
    };
  }
  return {
    descuento: conDescuento
      ? aprobacionDescuento({
          bruto: linea.bruto,
          descuento: linea.descuento,
          politica: contexto.politica,
          hayOtraEncargada: contexto.hayOtraEncargada,
        })
      : "ninguna",
    bajoCosto:
      contexto.costoPromedio !== null &&
      esBajoCosto({ valorUnitario: linea.valorUnitario, costoPromedio: contexto.costoPromedio }),
  };
}
