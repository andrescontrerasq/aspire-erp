// Plazos, bandeja, avisos y costo de la garantía (docs/modulos/garantias.md 5, 6.4, 6.5, 7 y 8).
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  color,
  comprobante,
  garantiaCaso,
  garantiaEvento,
  garantiaUnidad,
  local,
  marca,
  numeroSerie,
  producto,
  proveedor,
  sku,
  talla,
  usuario,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Actor,
} from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { diaEnLima } from "../acceso/vigencia";
import { veDatosDelCliente, verCaso, type CasoVisto } from "./servicio-casos";
import {
  costoDelCaso,
  sinRecoger,
  unidadOlvidada,
  validarPlazoMeses,
  type DestinoUnidad,
  type EstadoCaso,
} from "./reglas";

// ─── Plazos (sección 5) ──────────────────────────────────────────────────────

const meses = z.number().int().nullable();

/** Plazo de garantía de una marca (`garantias.plazos`). */
export async function fijarPlazoMarca(
  actor: Actor,
  marcaId: string,
  garantiaMeses: number | null,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "garantias.plazos");
  const valor = meses.parse(garantiaMeses);
  validarPlazoMeses(valor);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ garantiaMeses: marca.garantiaMeses })
      .from(marca)
      .where(eq(marca.id, z.uuid().parse(marcaId)))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("MARCA_NO_EXISTE", "Esa marca no existe.");
    await tx
      .update(marca)
      .set({ garantiaMeses: valor, updatedAt: new Date() })
      .where(eq(marca.id, marcaId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "marca",
      entidadId: marcaId,
      antes,
      despues: { garantiaMeses: valor },
      ip,
    });
  });
}

/** Plazos de un producto: el suyo (manda sobre la marca) y el del proveedor (solo informa). */
export async function fijarPlazosProducto(
  actor: Actor,
  productoId: string,
  plazos: { garantiaMeses: number | null; garantiaProveedorMeses: number | null },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "garantias.plazos");
  const datos = z.object({ garantiaMeses: meses, garantiaProveedorMeses: meses }).parse(plazos);
  validarPlazoMeses(datos.garantiaMeses);
  validarPlazoMeses(datos.garantiaProveedorMeses);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({
        garantiaMeses: producto.garantiaMeses,
        garantiaProveedorMeses: producto.garantiaProveedorMeses,
      })
      .from(producto)
      .where(eq(producto.id, z.uuid().parse(productoId)))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
    await tx
      .update(producto)
      .set({ ...datos, updatedAt: new Date() })
      .where(eq(producto.id, productoId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "producto",
      entidadId: productoId,
      antes,
      despues: datos,
      ip,
    });
  });
}

/** Los plazos de cada marca (pantalla de marcas; lectura del catálogo). */
export async function plazosGarantiaMarcas(
  actor: Actor,
): Promise<{ id: string; nombre: string; garantiaMeses: number | null }[]> {
  autorizar(actor, "catalogo.ver");
  return obtenerDb()
    .select({ id: marca.id, nombre: marca.nombre, garantiaMeses: marca.garantiaMeses })
    .from(marca)
    .orderBy(asc(marca.nombre));
}

/** Los plazos de un producto, con el de su marca, para ver cuál manda (sección 5). */
export async function plazosGarantiaProducto(
  actor: Actor,
  productoId: string,
): Promise<{
  garantiaMeses: number | null;
  garantiaProveedorMeses: number | null;
  marcaNombre: string | null;
  marcaMeses: number | null;
}> {
  autorizar(actor, "catalogo.ver");
  const [f] = await obtenerDb()
    .select({
      garantiaMeses: producto.garantiaMeses,
      garantiaProveedorMeses: producto.garantiaProveedorMeses,
      marcaNombre: marca.nombre,
      marcaMeses: marca.garantiaMeses,
    })
    .from(producto)
    .leftJoin(marca, eq(marca.id, producto.marcaId))
    .where(eq(producto.id, z.uuid().parse(productoId)));
  if (!f) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
  return f;
}

// ─── Costo de un caso (sección 7) ────────────────────────────────────────────

type FilaCaso = typeof garantiaCaso.$inferSelect;

/** El destino de la unidad para el costo: con el cliente si nunca entró a la empresa. */
export function destinoParaCosto(c: {
  unidadDestino: FilaCaso["unidadDestino"];
  notaProveedorMonto: string | null;
}): DestinoUnidad {
  switch (c.unidadDestino) {
    case null:
      return { destino: "con_el_cliente" };
    case "nota_credito_proveedor":
      return { destino: "nota_credito_proveedor", montoNota: c.notaProveedorMonto ?? "0" };
    case "danado":
    case "en_garantia":
    case "repuesta":
      return { destino: c.unidadDestino };
  }
}

/** Costo de un caso con el costo de su línea de venta (una sola definición: `costoDelCaso`). */
export function costoDeFila(c: FilaCaso, costoUnitario: string) {
  return costoDelCaso({
    costoUnitario,
    cantidad: c.cantidad,
    unidad: destinoParaCosto(c),
    reparacion:
      c.costoReparacion && c.pagaReparacion
        ? { monto: c.costoReparacion, paga: c.pagaReparacion }
        : null,
  });
}

// ─── Bandeja y avisos (secciones 6.4, 6.5 y 8) ───────────────────────────────

export const esquemaFiltrosGarantias = z.object({
  estado: z.enum(["recibido", "en_proveedor", "respondido", "cerrado", "anulado"]).optional(),
  localId: z.uuid().optional(),
  proveedorId: z.uuid().optional(),
});

export interface CasoEnBandeja {
  id: string;
  numero: string;
  localId: string;
  estado: EstadoCaso;
  skuId: string;
  proveedorId: string | null;
  recibidoEn: Date;
  /** Solo para quien recibe o resuelve en esa tienda (11.3). */
  clienteNombre: string | null;
  clienteTelefono: string | null;
  unidadOlvidada: boolean;
  sinRecoger: boolean;
  /** Para mostrar la fila (10.5d). */
  productoNombre: string;
  serie: string | null;
  proveedorNombre: string | null;
  localNombre: string;
  comprobante: string | null;
  /** Días de calendario (Lima) desde que se recibió; si está cerrado o anulado, 0. */
  diasAbierto: number;
  cantidad: number;
}

/**
 * Bandeja de casos (sección 8) con los avisos: unidad en el almacén de garantía sin proveedor a
 * los 60 días (GS-P11) y respondido sin recoger a los 90 (GS-P12).
 */
export async function bandejaGarantias(
  actor: Actor,
  filtros: z.input<typeof esquemaFiltrosGarantias> = {},
  ahora: Date = new Date(),
): Promise<CasoEnBandeja[]> {
  const f = esquemaFiltrosGarantias.parse(filtros);
  if (f.localId) autorizar(actor, "garantias.ver", { localId: f.localId, ahora });
  else if (!puedeEnAlgunLocal(actor, "garantias.ver", ahora)) {
    throw new ErrorNoAutorizado("garantias.ver", "rol");
  }
  const locales = localesPermitidos(actor, "garantias.ver", ahora);
  const condiciones: SQL[] = [];
  if (f.estado) condiciones.push(eq(garantiaCaso.estado, f.estado));
  if (f.localId) condiciones.push(eq(garantiaCaso.localId, f.localId));
  if (f.proveedorId) condiciones.push(eq(garantiaCaso.proveedorId, f.proveedorId));
  if (locales !== "todos") {
    if (locales.length === 0) return [];
    condiciones.push(inArray(garantiaCaso.localId, [...locales]));
  }
  const filas = await obtenerDb()
    .select({ caso: garantiaCaso, nombre: cliente.nombre })
    .from(garantiaCaso)
    .leftJoin(cliente, eq(cliente.id, garantiaCaso.clienteId))
    .where(and(...condiciones))
    .orderBy(desc(garantiaCaso.createdAt))
    .limit(500);
  const nombres = await nombresDeCasos(filas.map((f) => f.caso));
  return filas.map(({ caso: c, nombre }) => {
    const ve = veDatosDelCliente(actor, c.localId, ahora);
    const n = nombres.get(c.id);
    return {
      productoNombre: n?.producto ?? "",
      serie: n?.serie ?? null,
      proveedorNombre: n?.proveedor ?? null,
      localNombre: n?.local ?? "",
      comprobante: n?.comprobante ?? null,
      cantidad: c.cantidad,
      diasAbierto: diasAbierto(c, ahora),
      id: c.id,
      numero: c.numero,
      localId: c.localId,
      estado: c.estado,
      skuId: c.skuId,
      proveedorId: c.proveedorId,
      recibidoEn: c.createdAt,
      clienteNombre: ve ? (nombre ?? c.contactoNombre) : null,
      clienteTelefono: ve ? c.contactoTelefono : null,
      unidadOlvidada:
        c.unidadDestino === "en_garantia" &&
        c.unidadEnGarantiaDesde !== null &&
        unidadOlvidada({
          ingreso: c.unidadEnGarantiaDesde,
          ahora,
          conCasoEnProveedor: c.proveedorId !== null,
        }),
      sinRecoger:
        c.respondidoEn !== null &&
        sinRecoger({ estado: c.estado, respuesta: c.respuesta, respondido: c.respondidoEn, ahora }),
    };
  });
}

/**
 * Pendientes de operaciones (GS-P11): unidades en el almacén de garantía sin proveedor desde hace
 * 60 días o más, en las tiendas que ve quien pregunta: las de un caso y las de una devolución por
 * falla del POS (GS-42).
 */
export async function unidadesOlvidadas(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<
  {
    origen: "caso" | "devolucion";
    /** El caso o la fila de `garantia_unidad`. */
    id: string;
    numero: string | null;
    localId: string;
    desde: Date;
  }[]
> {
  const locales = localesPermitidos(actor, "garantias.gestionar", ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("garantias.gestionar", "rol");
  }
  const casos = await obtenerDb()
    .select({
      id: garantiaCaso.id,
      numero: garantiaCaso.numero,
      localId: garantiaCaso.localId,
      desde: garantiaCaso.unidadEnGarantiaDesde,
    })
    .from(garantiaCaso)
    .where(
      and(
        eq(garantiaCaso.unidadDestino, "en_garantia"),
        isNull(garantiaCaso.proveedorId),
        ...(locales === "todos" ? [] : [inArray(garantiaCaso.localId, [...locales])]),
      ),
    );
  const devueltas = await obtenerDb()
    .select({
      id: garantiaUnidad.id,
      localId: garantiaUnidad.localId,
      desde: garantiaUnidad.unidadEnGarantiaDesde,
    })
    .from(garantiaUnidad)
    .where(
      and(
        eq(garantiaUnidad.unidadDestino, "en_garantia"),
        isNull(garantiaUnidad.proveedorId),
        ...(locales === "todos" ? [] : [inArray(garantiaUnidad.localId, [...locales])]),
      ),
    );
  const olvidada = (desde: Date | null): desde is Date =>
    desde !== null && unidadOlvidada({ ingreso: desde, ahora, conCasoEnProveedor: false });
  return [
    ...casos.flatMap((f) =>
      olvidada(f.desde)
        ? [
            {
              origen: "caso" as const,
              id: f.id,
              numero: f.numero,
              localId: f.localId,
              desde: f.desde,
            },
          ]
        : [],
    ),
    ...devueltas.flatMap((f) =>
      olvidada(f.desde)
        ? [
            {
              origen: "devolucion" as const,
              id: f.id,
              numero: null,
              localId: f.localId,
              desde: f.desde,
            },
          ]
        : [],
    ),
  ];
}

/** El costo de un caso (sección 7), para quien ve costos. */
export async function costoDeCaso(actor: Actor, casoId: string, ahora: Date = new Date()) {
  autorizar(actor, "costos.ver", { ahora });
  const [f] = await obtenerDb()
    .select({ caso: garantiaCaso, costoUnitario: ventaLinea.costoUnitario })
    .from(garantiaCaso)
    .innerJoin(ventaLinea, eq(ventaLinea.id, garantiaCaso.ventaLineaId))
    .where(eq(garantiaCaso.id, z.uuid().parse(casoId)));
  if (!f) throw new ErrorDeNegocio("CASO_NO_EXISTE", "Ese caso de garantía no existe.");
  return costoDeFila(f.caso, f.costoUnitario);
}

/** GS-42: el costo de la unidad de una devolución por falla, con la misma definición (sección 7). */
export function costoDeUnidadDevuelta(u: typeof garantiaUnidad.$inferSelect) {
  return costoDelCaso({
    costoUnitario: u.costoUnitario,
    cantidad: u.cantidad,
    unidad: destinoParaCosto(u),
    reparacion: null,
  });
}

// ─── Nombres para mostrar (10.5d): lecturas, sin reglas ──────────────────────

/** Nombre del producto con su talla y color, por SKU. */
async function etiquetasDeSku(skuIds: string[]): Promise<Map<string, string>> {
  const r = new Map<string, string>();
  if (skuIds.length === 0) return r;
  const filas = await obtenerDb()
    .select({
      id: sku.id,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(inArray(sku.id, skuIds));
  for (const f of filas) {
    const variante = [f.talla, f.color].filter((x): x is string => !!x).join(" · ");
    r.set(f.id, variante ? `${f.producto} (${variante})` : f.producto);
  }
  return r;
}

function diasAbierto(c: FilaCaso, ahora: Date): number {
  if (c.estado === "cerrado" || c.estado === "anulado") return 0;
  const a = Date.parse(`${diaEnLima(c.createdAt)}T00:00:00Z`);
  const b = Date.parse(`${diaEnLima(ahora)}T00:00:00Z`);
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

interface NombresDeCaso {
  producto: string;
  serie: string | null;
  proveedor: string | null;
  local: string;
  comprobante: string | null;
}

async function nombresDeCasos(casos: FilaCaso[]): Promise<Map<string, NombresDeCaso>> {
  const r = new Map<string, NombresDeCaso>();
  if (casos.length === 0) return r;
  const db = obtenerDb();
  const etiquetas = await etiquetasDeSku([...new Set(casos.map((c) => c.skuId))]);
  const serieIds = [...new Set(casos.flatMap((c) => (c.numeroSerieId ? [c.numeroSerieId] : [])))];
  const series = serieIds.length
    ? await db
        .select({ id: numeroSerie.id, serie: numeroSerie.serie })
        .from(numeroSerie)
        .where(inArray(numeroSerie.id, serieIds))
    : [];
  const provIds = [...new Set(casos.flatMap((c) => (c.proveedorId ? [c.proveedorId] : [])))];
  const provs = provIds.length
    ? await db
        .select({ id: proveedor.id, nombre: proveedor.razonSocial })
        .from(proveedor)
        .where(inArray(proveedor.id, provIds))
    : [];
  const locales = await db
    .select({ id: local.id, nombre: local.nombre })
    .from(local)
    .where(inArray(local.id, [...new Set(casos.map((c) => c.localId))]));
  const docs = await db
    .select({
      ventaId: comprobante.ventaId,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
    })
    .from(comprobante)
    .where(
      and(
        inArray(comprobante.ventaId, [...new Set(casos.map((c) => c.ventaId))]),
        inArray(comprobante.tipoDocumento, ["01", "03"]),
      ),
    );
  for (const c of casos) {
    const d = docs.find((x) => x.ventaId === c.ventaId);
    r.set(c.id, {
      producto: etiquetas.get(c.skuId) ?? "",
      serie: series.find((x) => x.id === c.numeroSerieId)?.serie ?? null,
      proveedor: provs.find((x) => x.id === c.proveedorId)?.nombre ?? null,
      local: locales.find((x) => x.id === c.localId)?.nombre ?? "",
      comprobante: d ? `${d.serie}-${String(d.correlativo)}` : null,
    });
  }
  return r;
}

export interface DetalleCaso extends CasoVisto, NombresDeCaso {
  eventos: {
    accion: string;
    estadoNuevo: EstadoCaso;
    detalle: string | null;
    usuario: string;
    fecha: Date;
  }[];
  diasAbierto: number;
  /** Solo con `costos.ver` (sección 7, una sola definición). Nulo para los demás. */
  costo: ReturnType<typeof costoDeFila> | null;
}

/**
 * Un caso con sus nombres y su historial (10.5d). Parte de `verCaso`: operaciones y compras no
 * reciben el nombre ni el teléfono del cliente (11.3). El costo, solo con `costos.ver`.
 */
export async function detalleCasoGarantia(
  actor: Actor,
  casoId: string,
  ahora: Date = new Date(),
): Promise<DetalleCaso> {
  const caso = await verCaso(actor, casoId, ahora);
  const nombres = (await nombresDeCasos([caso])).get(caso.id);
  const eventos = await obtenerDb()
    .select({
      accion: garantiaEvento.accion,
      estadoNuevo: garantiaEvento.estadoNuevo,
      detalle: garantiaEvento.detalle,
      usuario: usuario.name,
      fecha: garantiaEvento.fecha,
    })
    .from(garantiaEvento)
    .innerJoin(usuario, eq(usuario.id, garantiaEvento.usuarioId))
    .where(eq(garantiaEvento.casoId, caso.id))
    .orderBy(asc(garantiaEvento.fecha));
  let costo: DetalleCaso["costo"] = null;
  if (puedeVerCostos(actor, ahora)) {
    const [l] = await obtenerDb()
      .select({ costoUnitario: ventaLinea.costoUnitario })
      .from(ventaLinea)
      .where(eq(ventaLinea.id, caso.ventaLineaId));
    if (l) costo = costoDeFila(caso, l.costoUnitario);
  }
  return {
    ...caso,
    producto: nombres?.producto ?? "",
    serie: nombres?.serie ?? null,
    proveedor: nombres?.proveedor ?? null,
    local: nombres?.local ?? "",
    comprobante: nombres?.comprobante ?? null,
    eventos,
    diasAbierto: diasAbierto(caso, ahora),
    costo,
  };
}

function puedeVerCostos(actor: Actor, ahora: Date): boolean {
  try {
    autorizar(actor, "costos.ver", { ahora });
    return true;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return false;
    throw error;
  }
}

// ─── Unidades en el almacén de garantía (6.4, GS-P11 y GS-42) ────────────────

export interface UnidadEnAlmacenGarantia {
  origen: "caso" | "devolucion";
  /** El caso o la fila de `garantia_unidad`: lo que se pasa a `liquidarUnidad` o `liquidarUnidadDevuelta`. */
  id: string;
  numero: string | null;
  localId: string;
  localNombre: string;
  skuId: string;
  productoNombre: string;
  serie: string | null;
  cantidad: number;
  desde: Date;
  proveedorId: string | null;
  proveedorNombre: string | null;
  /** «Olvidada» a los 60 días sin proveedor (GS-P11). */
  olvidada: boolean;
  /** Costo de la unidad que sigue sin respuesta (sección 7). Nulo sin `costos.ver`. */
  costoEnRiesgo: string | null;
}

/**
 * Las unidades que siguen en el almacén de garantía (`unidadDestino = en_garantia`), de un caso o
 * de una devolución por falla del POS (GS-42), en las tiendas de quien pregunta (`garantias.gestionar`).
 */
export async function unidadesEnAlmacenGarantia(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<UnidadEnAlmacenGarantia[]> {
  const locales = localesPermitidos(actor, "garantias.gestionar", ahora);
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorNoAutorizado("garantias.gestionar", "rol");
  }
  const verCostos = puedeVerCostos(actor, ahora);
  const db = obtenerDb();
  const filtroLocal = (col: typeof garantiaCaso.localId | typeof garantiaUnidad.localId) =>
    locales === "todos" ? [] : [inArray(col, [...locales])];
  const casos = await db
    .select({ caso: garantiaCaso, costoUnitario: ventaLinea.costoUnitario })
    .from(garantiaCaso)
    .innerJoin(ventaLinea, eq(ventaLinea.id, garantiaCaso.ventaLineaId))
    .where(
      and(eq(garantiaCaso.unidadDestino, "en_garantia"), ...filtroLocal(garantiaCaso.localId)),
    );
  const devueltas = await db
    .select()
    .from(garantiaUnidad)
    .where(
      and(eq(garantiaUnidad.unidadDestino, "en_garantia"), ...filtroLocal(garantiaUnidad.localId)),
    );
  const etiquetas = await etiquetasDeSku([
    ...new Set([...casos.map((c) => c.caso.skuId), ...devueltas.map((d) => d.skuId)]),
  ]);
  const nombresCaso = await nombresDeCasos(casos.map((c) => c.caso));
  const idsLocal = [
    ...new Set([...casos.map((c) => c.caso.localId), ...devueltas.map((d) => d.localId)]),
  ];
  const locs = idsLocal.length
    ? await db
        .select({ id: local.id, nombre: local.nombre })
        .from(local)
        .where(inArray(local.id, idsLocal))
    : [];
  const filas: UnidadEnAlmacenGarantia[] = [];
  for (const { caso: c, costoUnitario } of casos) {
    const desde = c.unidadEnGarantiaDesde ?? c.cerradoEn ?? c.updatedAt;
    filas.push({
      origen: "caso",
      id: c.id,
      numero: c.numero,
      localId: c.localId,
      localNombre: nombresCaso.get(c.id)?.local ?? "",
      skuId: c.skuId,
      productoNombre: etiquetas.get(c.skuId) ?? "",
      serie: nombresCaso.get(c.id)?.serie ?? null,
      cantidad: c.cantidad,
      desde,
      proveedorId: c.proveedorId,
      proveedorNombre: nombresCaso.get(c.id)?.proveedor ?? null,
      olvidada: unidadOlvidada({
        ingreso: desde,
        ahora,
        conCasoEnProveedor: c.proveedorId !== null,
      }),
      costoEnRiesgo: verCostos
        ? costoDelCaso({
            costoUnitario,
            cantidad: c.cantidad,
            unidad: { destino: "en_garantia" },
            reparacion: null,
          }).enRiesgo
        : null,
    });
  }
  for (const u of devueltas) {
    filas.push({
      origen: "devolucion",
      id: u.id,
      numero: null,
      localId: u.localId,
      localNombre: locs.find((x) => x.id === u.localId)?.nombre ?? "",
      skuId: u.skuId,
      productoNombre: etiquetas.get(u.skuId) ?? "",
      serie: null,
      cantidad: u.cantidad,
      desde: u.unidadEnGarantiaDesde,
      proveedorId: u.proveedorId,
      proveedorNombre: null,
      olvidada: unidadOlvidada({
        ingreso: u.unidadEnGarantiaDesde,
        ahora,
        conCasoEnProveedor: u.proveedorId !== null,
      }),
      costoEnRiesgo: verCostos ? costoDeUnidadDevuelta(u).enRiesgo : null,
    });
  }
  return filas.sort((a, b) => a.desde.getTime() - b.desde.getTime());
}
