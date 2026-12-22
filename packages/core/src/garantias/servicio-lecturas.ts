// Plazos, bandeja, avisos y costo de la garantía (docs/modulos/garantias.md 5, 6.4, 6.5, 7 y 8).
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  garantiaCaso,
  garantiaUnidad,
  marca,
  producto,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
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
import { veDatosDelCliente } from "./servicio-casos";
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
  return filas.map(({ caso: c, nombre }) => {
    const ve = veDatosDelCliente(actor, c.localId, ahora);
    return {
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
