// Las lecturas del formulario de pedido por mensaje, entrega C1b de
// docs/modulos/pedidos-mensaje.md (sección 12): disponible por almacén, cotización y almacenes
// de origen. Solo leen y nunca muestran costos.
import { obtenerDb } from "@aspire/db";
import { almacen, existencia, local } from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ErrorNoAutorizado, localesPermitidos, type Actor, type Accion } from "../acceso/permisos";
import { esBajoCosto } from "../ventas/aprobaciones";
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
import { aplicarCuponALineas, documentoDeCupon, sinCupon } from "../ventas/servicio-cupon-venta";
import { totalesPedido, validarLineasPedido } from "./reglas";
import { reservasActivasPorAlmacenSku } from "./reservas";

/** El actor puede hacer la acción en al menos una tienda; si no, `ErrorNoAutorizado`. */
function exigirAcceso(actor: Actor, accion: Accion): "todos" | readonly string[] {
  const locales = localesPermitidos(actor, accion);
  if (locales !== "todos" && locales.length === 0) throw new ErrorNoAutorizado(accion, "rol");
  return locales;
}

// --- Disponible por almacén --------------------------------------------------------------

export interface DisponibleEnAlmacen {
  skuId: string;
  almacenId: string;
  almacenNombre: string;
  localCodigo: string;
  existencia: number;
  /** Lo apartado por pedidos que esperan pago y no vencieron, y por guías de remisión vivas. */
  reservado: number;
  disponible: number;
}

/**
 * Por cada SKU y cada almacén normal: existencia menos lo apartado. Para que quien arma el
 * pedido elija de dónde sale. Sin costos. Lo autoriza `stock.ver`.
 */
export async function disponiblePorAlmacen(
  actor: Actor,
  skuIds: readonly string[],
  opciones: { ahora?: Date } = {},
): Promise<DisponibleEnAlmacen[]> {
  exigirAcceso(actor, "stock.ver");
  const ids = [...new Set(z.array(z.uuid()).max(LIMITE_LINEAS_VENTA).parse(skuIds))];
  if (ids.length === 0) return [];
  const db = obtenerDb();
  const almacenes = await db
    .select({ id: almacen.id, nombre: almacen.nombre, localCodigo: local.codigo })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(and(eq(almacen.activo, true), eq(almacen.tipo, "normal"), eq(local.activo, true)))
    .orderBy(asc(local.codigo), asc(almacen.nombre));
  const filas = await db
    .select({
      almacenId: existencia.almacenId,
      skuId: existencia.skuId,
      cantidad: existencia.cantidad,
    })
    .from(existencia)
    .where(inArray(existencia.skuId, ids));
  const enMano = new Map(filas.map((f) => [`${f.almacenId}:${f.skuId}`, f.cantidad]));
  const reservas = await db.transaction((tx) =>
    reservasActivasPorAlmacenSku(tx, ids, opciones.ahora ?? new Date()),
  );
  return ids.flatMap((skuId) =>
    almacenes.map((a) => {
      const tiene = enMano.get(`${a.id}:${skuId}`) ?? 0;
      const reservado = reservas.get(`${a.id}:${skuId}`) ?? 0;
      return {
        skuId,
        almacenId: a.id,
        almacenNombre: a.nombre,
        localCodigo: a.localCodigo,
        existencia: tiene,
        reservado,
        disponible: Math.max(0, tiene - reservado),
      };
    }),
  );
}

// --- Cotización --------------------------------------------------------------------------

const esquemaLineaCotizadaDePedido = z
  .object({
    skuId: z.uuid(),
    cantidad: z.number().int().positive().max(9999),
    descuento: esquemaDescuento.nullish(),
  })
  .extend(esquemaMotivoDescuento.shape);

const esquemaCotizacion = z.object({
  clienteId: z.uuid().nullable(),
  /** Con IGV incluido; 0 en un recojo. */
  costoEnvio: esquemaMontoVenta,
  /** Si se conoce, también se avisa de una venta bajo costo. */
  almacenOrigenId: z.uuid().optional(),
  lineas: z.array(esquemaLineaCotizadaDePedido).max(LIMITE_LINEAS_VENTA),
  /** El cupón y la entrega (el envío gratis no vale en un recojo). */
  cupon: z.string().trim().min(1).max(60).nullish(),
  entrega: z.enum(["despacho", "recojo"]).optional(),
});
export type DatosCotizacionDePedido = z.input<typeof esquemaCotizacion>;

export interface LineaCotizadaDePedido {
  skuId: string;
  cantidad: number;
  descripcion: string;
  precioUnitario: string;
  descuento: string;
  total: string;
  /** Un descuento sobre el tope o una venta bajo costo: no se envía a pago sin aprobación. */
  requiereAprobacion: boolean;
  /** El descuento de la línea es del cupón (no admite descuento manual, cupones.md P9). */
  conCupon: boolean;
  /** «Este producto no participa de la promoción» cuando el cupón la deja fuera por bajo costo. */
  avisoCupon: string | null;
}

export interface PedidoCotizado {
  lineas: LineaCotizadaDePedido[];
  /** El cupón aplicado y lo que descuenta (productos más envío). */
  cupon: { codigo: string; descuento: string } | null;
  /** El cupón no se aplica y no gasta uso: «Tu envío ya es gratis» (P7). */
  avisoCupon: string | null;
  totales: {
    productos: string;
    envio: string;
    /** El costo del envío antes del cupón. */
    envioBruto: string;
    /** Descuento del envío por un cupón de envío gratis. */
    descuentoEnvio: string;
    baseImponible: string;
    igv: string;
    total: string;
  };
}

/**
 * Lo que valdría el pedido, con las mismas reglas que `crearPedido` y sin guardar nada: sirve con
 * el formulario a medio llenar (sin datos de entrega). Lanza `SIN_LINEAS`, `SKU_REPETIDO` y los de
 * precio y descuento.
 */
export async function cotizarPedido(
  actor: Actor,
  datos: DatosCotizacionDePedido,
): Promise<PedidoCotizado> {
  exigirAcceso(actor, "pedidos.crear");
  const entrada = esquemaCotizacion.parse(datos);
  validarLineasPedido(entrada.lineas);
  const db = obtenerDb();
  const ahora = new Date();
  const comprador = entrada.clienteId ? await leerClienteParaVenta(db, entrada.clienteId) : null;
  const skuIds = entrada.lineas.map((l) => l.skuId);
  const skus = await leerSkusParaVenta(db, skuIds);
  const precios = await leerPreciosVigentes(db, skuIds, comprador?.listaPrecioId ?? null);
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
  // El cupón se calcula como al guardar (en una transacción corta que no guarda nada).
  const conCupon = entrada.cupon
    ? await db.transaction((tx) =>
        aplicarCuponALineas(tx, preparadas, {
          codigo: entrada.cupon ?? "",
          canal: "chat",
          documento: documentoDeCupon(comprador?.datos ?? null),
          ahora,
          almacenId: entrada.almacenOrigenId ?? "",
          envio: { entrega: entrada.entrega ?? "despacho", costo: entrada.costoEnvio },
        }),
      )
    : null;
  const lineas = conCupon?.lineas ?? sinCupon(preparadas);
  const totales = totalesPedido(lineas, entrada.costoEnvio, {
    envioGratis: conCupon?.envio != null,
  });

  // Para avisar de una venta bajo costo hace falta el costo, que no sale de aquí.
  const costos = new Map<string, string>();
  if (entrada.almacenOrigenId) {
    const filas = await db
      .select({ skuId: existencia.skuId, costo: existencia.costoPromedio })
      .from(existencia)
      .where(
        and(eq(existencia.almacenId, entrada.almacenOrigenId), inArray(existencia.skuId, skuIds)),
      );
    for (const f of filas) if (f.costo !== null) costos.set(f.skuId, f.costo);
  }
  const politica = await leerPoliticaDescuento(db);
  return {
    lineas: lineas.map((l) => {
      const costoPromedio = costos.get(l.skuId) ?? null;
      const requisitos = requisitosDeLinea(l, {
        politica,
        // La aprobación del pedido es remota: la da una encargada (o el admin si es más alto).
        hayOtraEncargada: true,
        costoPromedio,
        cupon: l.cuponId && conCupon?.cupon ? conCupon.cupon : null,
      });
      return {
        skuId: l.skuId,
        cantidad: l.cantidad,
        descripcion: l.descripcion,
        precioUnitario: l.precioUnitario,
        descuento: l.descuento,
        total: l.total,
        requiereAprobacion:
          requisitos.descuento !== "ninguna" ||
          (l.cuponId === null &&
            costoPromedio !== null &&
            esBajoCosto({ valorUnitario: l.valorUnitario, costoPromedio })) ||
          requisitos.bajoCosto,
        conCupon: l.cuponId !== null,
        avisoCupon: l.avisoCupon,
      };
    }),
    cupon: conCupon?.cupon
      ? { codigo: conCupon.cupon.codigo, descuento: conCupon.descuentoTotal }
      : null,
    avisoCupon: conCupon?.aviso ?? null,
    totales: {
      productos: totales.productos.total,
      envio: totales.envio.total,
      envioBruto: totales.envio.bruto,
      descuentoEnvio: totales.envio.descuento,
      baseImponible: totales.baseImponible,
      igv: totales.igv,
      total: totales.total,
    },
  };
}

// --- Almacenes ---------------------------------------------------------------------------

export interface OrigenDePedido {
  id: string;
  nombre: string;
  /** Código del local. */
  local: string;
  localId: string;
}

export interface TiendaParaRecojo {
  localId: string;
  codigo: string;
  nombre: string;
  /** El stock de un recojo sale del almacén de la tienda. */
  almacenId: string;
}

/**
 * De dónde puede salir el stock (la encargada, solo de su tienda) y las tiendas donde se puede
 * recoger. Sin el almacén de tránsito ni el local virtual. Lo autoriza `pedidos.crear`.
 */
export async function almacenesParaPedido(
  actor: Actor,
): Promise<{ origenes: OrigenDePedido[]; tiendas: TiendaParaRecojo[] }> {
  const alcance = exigirAcceso(actor, "pedidos.crear");
  const filas = await obtenerDb()
    .select({
      id: almacen.id,
      nombre: almacen.nombre,
      local: local.codigo,
      localId: local.id,
      localNombre: local.nombre,
      tipoLocal: local.tipo,
    })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(and(eq(almacen.activo, true), eq(almacen.tipo, "normal"), eq(local.activo, true)))
    .orderBy(asc(local.codigo), asc(almacen.nombre));
  const permitidas = filas.filter(
    (f) => f.tipoLocal !== "virtual" && (alcance === "todos" || alcance.includes(f.localId)),
  );
  return {
    origenes: permitidas.map((f) => ({
      id: f.id,
      nombre: f.nombre,
      local: f.local,
      localId: f.localId,
    })),
    tiendas: permitidas
      .filter((f) => f.tipoLocal === "tienda")
      .map((f) => ({
        localId: f.localId,
        codigo: f.local,
        nombre: f.localNombre,
        almacenId: f.id,
      })),
  };
}
