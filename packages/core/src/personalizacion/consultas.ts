// Lecturas de personalización para las pantallas (docs/modulos/personalizacion.md, sección 9):
// la bandeja por tienda y el detalle del pedido. Ven los pedidos quienes registran, gestionan o
// cancelan en esa tienda; el costo del sublimado, quien gestiona; el margen, quien tiene
// `costos.ver`.
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  color,
  local,
  pedidoPersonalizacion,
  pedidoPersonalizacionEvento,
  pedidoPersonalizacionLinea,
  personalizacionTarifa,
  producto,
  proveedor,
  sku,
  talla,
  usuario,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { ErrorNoAutorizado, localesPermitidos, type Accion, type Actor } from "../acceso/permisos";
import {
  ESTADOS_PERSONALIZACION,
  estaAtrasado,
  margenPedido,
  pideAvisoPorRecoger,
  saldoPedido,
  type EstadoPersonalizacion,
} from "./reglas";

const VER: readonly Accion[] = [
  "personalizacion.registrar",
  "personalizacion.gestionar",
  "personalizacion.cancelar",
];

/** Locales donde el actor ve pedidos de personalización (la unión de las tres acciones). */
export function localesPersonalizacion(actor: Actor, ahora = new Date()): "todos" | string[] {
  const ids = new Set<string>();
  for (const accion of VER) {
    const alcance = localesPermitidos(actor, accion, ahora);
    if (alcance === "todos") return "todos";
    for (const id of alcance) ids.add(id);
  }
  return [...ids];
}

function puedeEn(actor: Actor, accion: Accion, localId: string, ahora: Date): boolean {
  const alcance = localesPermitidos(actor, accion, ahora);
  return alcance === "todos" || alcance.includes(localId);
}

export const esquemaFiltrosPersonalizacion = z.object({
  /** Un estado, o «atrasados» y «por_recoger», o nada (los abiertos). */
  vista: z
    .union([z.enum(ESTADOS_PERSONALIZACION), z.enum(["abiertos", "atrasados", "por_recoger"])])
    .default("abiertos"),
  localId: z.uuid().nullish(),
  /** Número, nombre de la clienta o teléfono. */
  buscar: z.string().trim().max(80).nullish(),
});
export type FiltrosPersonalizacion = z.input<typeof esquemaFiltrosPersonalizacion>;

export interface PedidoPersonalizacionDeLaBandeja {
  id: string;
  numero: string;
  estado: EstadoPersonalizacion;
  local: string;
  clienta: string;
  telefono: string | null;
  fechaPrometida: string;
  total: string;
  adelanto: string;
  saldo: string;
  creadoEn: Date;
  listoEn: Date | null;
  atrasado: boolean;
  porRecoger: boolean;
}

const ABIERTOS: EstadoPersonalizacion[] = ["registrado", "en_taller", "listo"];

export async function listarPedidosPersonalizacion(
  actor: Actor,
  filtros: FiltrosPersonalizacion,
  ahora: Date = new Date(),
): Promise<PedidoPersonalizacionDeLaBandeja[]> {
  const f = esquemaFiltrosPersonalizacion.parse(filtros);
  const locales = localesPersonalizacion(actor, ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("personalizacion.registrar", "rol");
  }
  const condiciones: SQL[] = [];
  if (locales !== "todos") condiciones.push(inArray(pedidoPersonalizacion.localId, locales));
  if (f.localId) condiciones.push(eq(pedidoPersonalizacion.localId, f.localId));
  if (f.vista === "abiertos" || f.vista === "atrasados") {
    condiciones.push(inArray(pedidoPersonalizacion.estado, ABIERTOS));
  } else if (f.vista === "por_recoger") {
    condiciones.push(eq(pedidoPersonalizacion.estado, "listo"));
  } else {
    condiciones.push(eq(pedidoPersonalizacion.estado, f.vista));
  }
  if (f.buscar) {
    const patron = `%${f.buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const busqueda = or(
      ilike(pedidoPersonalizacion.numero, patron),
      ilike(cliente.nombre, patron),
      ilike(cliente.telefono, patron),
    );
    if (busqueda) condiciones.push(busqueda);
  }

  const filas = await obtenerDb()
    .select({
      id: pedidoPersonalizacion.id,
      numero: pedidoPersonalizacion.numero,
      estado: pedidoPersonalizacion.estado,
      local: local.codigo,
      clienta: cliente.nombre,
      telefono: cliente.telefono,
      fechaPrometida: pedidoPersonalizacion.fechaPrometida,
      total: pedidoPersonalizacion.total,
      adelanto: pedidoPersonalizacion.adelanto,
      creadoEn: pedidoPersonalizacion.createdAt,
      listoEn: pedidoPersonalizacion.listoEn,
    })
    .from(pedidoPersonalizacion)
    .innerJoin(cliente, eq(cliente.id, pedidoPersonalizacion.clienteId))
    .innerJoin(local, eq(local.id, pedidoPersonalizacion.localId))
    .where(and(...condiciones))
    .orderBy(asc(pedidoPersonalizacion.fechaPrometida), desc(pedidoPersonalizacion.createdAt))
    .limit(300);

  return filas
    .map((p) => ({
      ...p,
      saldo: saldoPedido(p.total, p.adelanto),
      atrasado: estaAtrasado(p.estado, p.fechaPrometida, ahora),
      porRecoger:
        p.estado === "listo" && p.listoEn !== null && pideAvisoPorRecoger(p.listoEn, ahora),
    }))
    .filter((p) =>
      f.vista === "atrasados" ? p.atrasado : f.vista === "por_recoger" ? p.porRecoger : true,
    );
}

export interface DetallePedidoPersonalizacion {
  id: string;
  numero: string;
  estado: EstadoPersonalizacion;
  localId: string;
  local: string;
  clienta: { id: string; nombre: string; telefono: string | null };
  atendio: string;
  fechaPrometida: string;
  total: string;
  adelanto: string;
  saldo: string;
  ventaAnticipoId: string;
  ventaFinalId: string | null;
  taller: { id: string; nombre: string } | null;
  enviadoEn: Date | null;
  listoEn: Date | null;
  entregadoEn: Date | null;
  cerradoEn: Date | null;
  motivoCierre: string | null;
  /** Solo con `personalizacion.gestionar`. */
  costo: {
    monto: string | null;
    conFactura: boolean | null;
    costoSinIgv: string | null;
    comprobante: string | null;
  } | null;
  /** Solo con `costos.ver` y el pedido entregado. */
  margen: string | null;
  atrasado: boolean;
  porRecoger: boolean;
  lineas: {
    tipo: "prenda_stock" | "prenda_cliente" | "servicio";
    descripcion: string;
    cantidad: number;
    precioUnitario: string | null;
    descuento: string | null;
    total: string | null;
    detalle: string | null;
  }[];
  eventos: {
    accion: string;
    estadoAnterior: EstadoPersonalizacion | null;
    estadoNuevo: EstadoPersonalizacion;
    motivo: string | null;
    usuario: string;
    fecha: Date;
  }[];
  /** Lo que el actor puede hacer en esta tienda. */
  puede: { registrar: boolean; gestionar: boolean; cancelar: boolean };
}

export async function verPedidoPersonalizacion(
  actor: Actor,
  pedidoId: string,
  ahora: Date = new Date(),
): Promise<DetallePedidoPersonalizacion | null> {
  const id = z.uuid().parse(pedidoId);
  const db = obtenerDb();
  const atiende = usuario;
  const [p] = await db
    .select({
      id: pedidoPersonalizacion.id,
      numero: pedidoPersonalizacion.numero,
      estado: pedidoPersonalizacion.estado,
      localId: pedidoPersonalizacion.localId,
      local: local.nombre,
      clienteId: cliente.id,
      clienta: cliente.nombre,
      telefono: cliente.telefono,
      atendio: atiende.name,
      fechaPrometida: pedidoPersonalizacion.fechaPrometida,
      total: pedidoPersonalizacion.total,
      adelanto: pedidoPersonalizacion.adelanto,
      ventaAnticipoId: pedidoPersonalizacion.ventaAnticipoId,
      ventaFinalId: pedidoPersonalizacion.ventaFinalId,
      tallerId: pedidoPersonalizacion.tallerId,
      taller: proveedor.razonSocial,
      enviadoEn: pedidoPersonalizacion.enviadoEn,
      listoEn: pedidoPersonalizacion.listoEn,
      entregadoEn: pedidoPersonalizacion.entregadoEn,
      cerradoEn: pedidoPersonalizacion.cerradoEn,
      motivoCierre: pedidoPersonalizacion.motivoCierre,
      costoMonto: pedidoPersonalizacion.costoSublimadoMonto,
      costoConFactura: pedidoPersonalizacion.costoConFactura,
      costoSinIgv: pedidoPersonalizacion.costoSublimado,
      tallerComprobante: pedidoPersonalizacion.tallerComprobante,
    })
    .from(pedidoPersonalizacion)
    .innerJoin(cliente, eq(cliente.id, pedidoPersonalizacion.clienteId))
    .innerJoin(local, eq(local.id, pedidoPersonalizacion.localId))
    .innerJoin(atiende, eq(atiende.id, pedidoPersonalizacion.atendioId))
    .leftJoin(proveedor, eq(proveedor.id, pedidoPersonalizacion.tallerId))
    .where(eq(pedidoPersonalizacion.id, id));
  if (!p) return null;
  const puede = {
    registrar: puedeEn(actor, "personalizacion.registrar", p.localId, ahora),
    gestionar: puedeEn(actor, "personalizacion.gestionar", p.localId, ahora),
    cancelar: puedeEn(actor, "personalizacion.cancelar", p.localId, ahora),
  };
  if (!puede.registrar && !puede.gestionar && !puede.cancelar) {
    throw new ErrorNoAutorizado("personalizacion.registrar", "local");
  }

  const [lineas, eventos] = await Promise.all([
    db
      .select({
        tipo: pedidoPersonalizacionLinea.tipo,
        descripcionPrenda: pedidoPersonalizacionLinea.descripcion,
        producto: producto.nombre,
        talla: talla.codigo,
        color: color.nombre,
        tarifa: personalizacionTarifa.nombre,
        cantidad: pedidoPersonalizacionLinea.cantidad,
        precioUnitario: pedidoPersonalizacionLinea.precioUnitario,
        descuento: pedidoPersonalizacionLinea.descuento,
        total: pedidoPersonalizacionLinea.total,
        detalle: pedidoPersonalizacionLinea.detalle,
      })
      .from(pedidoPersonalizacionLinea)
      .leftJoin(sku, eq(sku.id, pedidoPersonalizacionLinea.skuId))
      .leftJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(talla, eq(talla.id, sku.tallaId))
      .leftJoin(color, eq(color.id, sku.colorId))
      .leftJoin(
        personalizacionTarifa,
        eq(personalizacionTarifa.id, pedidoPersonalizacionLinea.tarifaId),
      )
      .where(eq(pedidoPersonalizacionLinea.pedidoId, id))
      .orderBy(asc(pedidoPersonalizacionLinea.orden)),
    db
      .select({
        accion: pedidoPersonalizacionEvento.accion,
        estadoAnterior: pedidoPersonalizacionEvento.estadoAnterior,
        estadoNuevo: pedidoPersonalizacionEvento.estadoNuevo,
        motivo: pedidoPersonalizacionEvento.motivo,
        usuario: usuario.name,
        fecha: pedidoPersonalizacionEvento.fecha,
      })
      .from(pedidoPersonalizacionEvento)
      .innerJoin(usuario, eq(usuario.id, pedidoPersonalizacionEvento.usuarioId))
      .where(eq(pedidoPersonalizacionEvento.pedidoId, id))
      .orderBy(asc(pedidoPersonalizacionEvento.fecha), asc(pedidoPersonalizacionEvento.id)),
  ]);

  let margen: string | null = null;
  const veCostos = localesPermitidos(actor, "costos.ver", ahora);
  if (p.ventaFinalId && (veCostos === "todos" || veCostos.length > 0)) {
    const [m] = await db
      .select({
        base: sql<string>`coalesce(sum(${ventaLinea.baseImponible}), 0)::text`,
        prendas: sql<string>`coalesce(sum(${ventaLinea.costoTotal}) filter (where ${ventaLinea.tipo} = 'producto'), 0)::text`,
        servicios: sql<string>`coalesce(sum(${ventaLinea.costoTotal}) filter (where ${ventaLinea.tipo} = 'servicio'), 0)::text`,
      })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, p.ventaFinalId));
    if (m) {
      margen = margenPedido({
        ventaSinIgv: m.base,
        costoPrendas: m.prendas,
        costoSublimado: m.servicios,
      });
    }
  }

  return {
    id: p.id,
    numero: p.numero,
    estado: p.estado,
    localId: p.localId,
    local: p.local,
    clienta: { id: p.clienteId, nombre: p.clienta, telefono: p.telefono },
    atendio: p.atendio,
    fechaPrometida: p.fechaPrometida,
    total: p.total,
    adelanto: p.adelanto,
    saldo: saldoPedido(p.total, p.adelanto),
    ventaAnticipoId: p.ventaAnticipoId,
    ventaFinalId: p.ventaFinalId,
    taller: p.tallerId ? { id: p.tallerId, nombre: p.taller ?? "—" } : null,
    enviadoEn: p.enviadoEn,
    listoEn: p.listoEn,
    entregadoEn: p.entregadoEn,
    cerradoEn: p.cerradoEn,
    motivoCierre: p.motivoCierre,
    costo: puede.gestionar
      ? {
          monto: p.costoMonto,
          conFactura: p.costoConFactura,
          costoSinIgv: p.costoSinIgv,
          comprobante: p.tallerComprobante,
        }
      : null,
    margen,
    atrasado: estaAtrasado(p.estado, p.fechaPrometida, ahora),
    porRecoger: p.estado === "listo" && p.listoEn !== null && pideAvisoPorRecoger(p.listoEn, ahora),
    lineas: lineas.map((l) => ({
      tipo: l.tipo,
      descripcion:
        l.tipo === "prenda_stock"
          ? [l.producto, l.talla, l.color].filter(Boolean).join(" ")
          : l.tipo === "servicio"
            ? (l.tarifa ?? "Servicio")
            : `Prenda de la clienta: ${l.descripcionPrenda ?? ""}`,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      descuento: l.descuento,
      total: l.total,
      detalle: l.detalle,
    })),
    eventos,
    puede,
  };
}

/** Talleres para «Enviar al taller»: los proveedores activos. */
export async function listarTalleres(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<{ id: string; nombre: string }[]> {
  const alcance = localesPermitidos(actor, "personalizacion.gestionar", ahora);
  if (alcance !== "todos" && alcance.length === 0) {
    throw new ErrorNoAutorizado("personalizacion.gestionar", "rol");
  }
  return obtenerDb()
    .select({ id: proveedor.id, nombre: proveedor.razonSocial })
    .from(proveedor)
    .where(eq(proveedor.activo, true))
    .orderBy(asc(proveedor.razonSocial));
}
