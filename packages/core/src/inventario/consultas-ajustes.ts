// Consultas de ajustes (docs/modulos/inventario.md, sección 6): lista y detalle con el efecto
// de aprobar. Ve los ajustes quien puede crearlos o aprobarlos, en los locales que le tocan.
import { obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  ajusteLinea,
  ajusteLineaSerie,
  almacen,
  color,
  existencia,
  local,
  producto,
  registroAuditoria,
  sku,
  talla,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, localesPermitidos, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { aTexto, monto, multiplicar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { EstadoAjuste, MotivoAjuste } from "./ajustes";

const MAX_AJUSTES = 100;

/** Locales cuyos ajustes ve el actor: los que puede ajustar o aprobar. */
function alcanceAjustes(actor: Actor): "todos" | string[] {
  const ajustar = localesPermitidos(actor, "inventario.ajustar");
  const aprobar = localesPermitidos(actor, "inventario.aprobar_ajuste");
  if (ajustar === "todos" || aprobar === "todos") return "todos";
  const locales = [...new Set([...ajustar, ...aprobar])];
  // Sin ningún local: el error de permisos estándar.
  if (locales.length === 0) autorizar(actor, "inventario.ajustar");
  return locales;
}

/** Condición sobre el almacén del ajuste (el de tránsito, sin local, solo con alcance total). */
function filtroAlcance(alcance: "todos" | string[]): SQL | undefined {
  return alcance === "todos" ? undefined : inArray(almacen.localId, alcance);
}

/** Si el actor puede aprobar o rechazar este ajuste (otra persona, admin u operaciones). */
function puedeRevisar(
  actor: Actor,
  aj: { estado: EstadoAjuste; createdBy: string; localId: string | null },
) {
  if (aj.estado !== "borrador" || aj.createdBy === actor.id) return false;
  const alcance = localesPermitidos(actor, "inventario.aprobar_ajuste");
  return alcance === "todos" || (aj.localId !== null && alcance.includes(aj.localId));
}

export const esquemaFiltrosAjustes = z.object({
  estado: z.enum(["borrador", "aprobado", "rechazado"]).nullable().catch("borrador"),
  almacenId: z.uuid().nullable().catch(null),
});
export type FiltrosAjustes = z.infer<typeof esquemaFiltrosAjustes>;

export interface AjusteListado {
  id: string;
  numero: string;
  almacen: { nombre: string; local: string | null };
  motivo: MotivoAjuste;
  estado: EstadoAjuste;
  lineas: number;
  creadoPor: string;
  creadoEn: Date;
  aprobadoPor: string | null;
  aprobadoEn: Date | null;
  puedeRevisar: boolean;
}

const creador = alias(usuario, "creador");
const aprobador = alias(usuario, "aprobador");

export async function listarAjustes(
  actor: Actor,
  entrada: FiltrosAjustes,
): Promise<AjusteListado[]> {
  const alcance = alcanceAjustes(actor);
  const filtros = esquemaFiltrosAjustes.parse(entrada);
  const db = obtenerDb();
  const filas = await db
    .select({
      id: ajusteInventario.id,
      numero: ajusteInventario.numero,
      almacenNombre: almacen.nombre,
      local: local.codigo,
      localId: almacen.localId,
      motivo: ajusteInventario.motivo,
      estado: ajusteInventario.estado,
      createdBy: ajusteInventario.createdBy,
      creadoPor: creador.name,
      creadoEn: ajusteInventario.createdAt,
      aprobadoPor: aprobador.name,
      aprobadoEn: ajusteInventario.aprobadoEn,
    })
    .from(ajusteInventario)
    .innerJoin(almacen, eq(almacen.id, ajusteInventario.almacenId))
    .leftJoin(local, eq(local.id, almacen.localId))
    .innerJoin(creador, eq(creador.id, ajusteInventario.createdBy))
    .leftJoin(aprobador, eq(aprobador.id, ajusteInventario.aprobadoPor))
    .where(
      and(
        filtroAlcance(alcance),
        filtros.estado ? eq(ajusteInventario.estado, filtros.estado) : undefined,
        filtros.almacenId ? eq(ajusteInventario.almacenId, filtros.almacenId) : undefined,
      ),
    )
    .orderBy(desc(ajusteInventario.createdAt))
    .limit(MAX_AJUSTES);

  const conteo = filas.length
    ? await db
        .select({ ajusteId: ajusteLinea.ajusteId })
        .from(ajusteLinea)
        .where(
          inArray(
            ajusteLinea.ajusteId,
            filas.map((f) => f.id),
          ),
        )
    : [];
  const lineasPorAjuste = new Map<string, number>();
  for (const l of conteo)
    lineasPorAjuste.set(l.ajusteId, (lineasPorAjuste.get(l.ajusteId) ?? 0) + 1);

  return filas.map((f) => ({
    id: f.id,
    numero: f.numero,
    almacen: { nombre: f.almacenNombre, local: f.local },
    motivo: f.motivo,
    estado: f.estado,
    lineas: lineasPorAjuste.get(f.id) ?? 0,
    creadoPor: f.creadoPor,
    creadoEn: f.creadoEn,
    aprobadoPor: f.aprobadoPor,
    aprobadoEn: f.aprobadoEn,
    puedeRevisar: puedeRevisar(actor, f),
  }));
}

export interface LineaAjusteVista {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  /** En borrador: el stock de ahora. Aprobado: el que había al aprobar. */
  cantidadSistema: number;
  cantidadContada: number | null;
  /** En borrador de un conteo es la diferencia con el stock de ahora. */
  diferencia: number;
  /** Costo y efecto en soles, solo con `costos.ver` (sin IGV). */
  costoUnitario: string | null;
  costoEstimado: boolean;
  efectoSoles: string | null;
  /**
   * Series de la línea (garantias.md 4.3 y 4.5): las que entran, las que salen y, en una toma, las
   * que figuran en otro almacén (impiden aprobar).
   */
  series: { serie: string; sentido: "entra" | "sale" | "otro_lugar" }[];
}

export interface AjusteDetalle {
  id: string;
  numero: string;
  almacen: { id: string; nombre: string; local: string | null };
  motivo: MotivoAjuste;
  estado: EstadoAjuste;
  observacion: string | null;
  creadoPor: string;
  creadoEn: Date;
  aprobadoPor: string | null;
  aprobadoEn: Date | null;
  rechazo: { por: string | null; en: Date; motivo: string | null } | null;
  lineas: LineaAjusteVista[];
  conCostos: boolean;
  /** Suma del efecto en soles (con signo), solo con `costos.ver`. */
  efectoTotal: string | null;
  puedeRevisar: boolean;
}

export async function obtenerAjuste(actor: Actor, ajusteId: string): Promise<AjusteDetalle> {
  const alcance = alcanceAjustes(actor);
  const id = z.uuid().parse(ajusteId);
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver");
  const db = obtenerDb();

  const [aj] = await db
    .select({
      id: ajusteInventario.id,
      numero: ajusteInventario.numero,
      almacenId: almacen.id,
      almacenNombre: almacen.nombre,
      local: local.codigo,
      localId: almacen.localId,
      motivo: ajusteInventario.motivo,
      estado: ajusteInventario.estado,
      observacion: ajusteInventario.observacion,
      createdBy: ajusteInventario.createdBy,
      creadoPor: creador.name,
      creadoEn: ajusteInventario.createdAt,
      aprobadoPor: aprobador.name,
      aprobadoEn: ajusteInventario.aprobadoEn,
    })
    .from(ajusteInventario)
    .innerJoin(almacen, eq(almacen.id, ajusteInventario.almacenId))
    .leftJoin(local, eq(local.id, almacen.localId))
    .innerJoin(creador, eq(creador.id, ajusteInventario.createdBy))
    .leftJoin(aprobador, eq(aprobador.id, ajusteInventario.aprobadoPor))
    .where(and(eq(ajusteInventario.id, id), filtroAlcance(alcance)));
  if (!aj) throw new ErrorDeNegocio("AJUSTE_NO_EXISTE", "El ajuste no existe.");

  const lineas = await db
    .select({
      id: ajusteLinea.id,
      skuId: ajusteLinea.skuId,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      tallaOrden: talla.orden,
      color: color.nombre,
      cantidadSistema: ajusteLinea.cantidadSistema,
      cantidadContada: ajusteLinea.cantidadContada,
      diferencia: ajusteLinea.diferencia,
      costoUnitario: ajusteLinea.costoUnitario,
      costoEstimado: ajusteLinea.costoEstimado,
      stockAhora: existencia.cantidad,
      promedioAhora: existencia.costoPromedio,
    })
    .from(ajusteLinea)
    .innerJoin(sku, eq(sku.id, ajusteLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .leftJoin(
      existencia,
      and(eq(existencia.skuId, ajusteLinea.skuId), eq(existencia.almacenId, aj.almacenId)),
    )
    .where(eq(ajusteLinea.ajusteId, aj.id))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre));

  let rechazo: AjusteDetalle["rechazo"] = null;
  if (aj.estado === "rechazado") {
    const [r] = await db
      .select({
        por: usuario.name,
        en: registroAuditoria.fecha,
        despues: registroAuditoria.despues,
      })
      .from(registroAuditoria)
      .leftJoin(usuario, eq(usuario.id, registroAuditoria.usuarioId))
      .where(
        and(
          eq(registroAuditoria.entidad, "ajuste_inventario"),
          eq(registroAuditoria.entidadId, aj.id),
          eq(registroAuditoria.accion, "anular"),
        ),
      )
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    if (r) {
      const motivo = z.object({ motivo: z.string() }).safeParse(r.despues);
      rechazo = { por: r.por, en: r.en, motivo: motivo.success ? motivo.data.motivo : null };
    }
  }

  const seriesPorLinea = new Map<string, LineaAjusteVista["series"]>();
  if (lineas.length > 0) {
    const filas = await db
      .select({
        lineaId: ajusteLineaSerie.ajusteLineaId,
        serie: ajusteLineaSerie.serie,
        sentido: ajusteLineaSerie.sentido,
      })
      .from(ajusteLineaSerie)
      .where(
        inArray(
          ajusteLineaSerie.ajusteLineaId,
          lineas.map((l) => l.id),
        ),
      )
      .orderBy(asc(ajusteLineaSerie.serie));
    for (const f of filas) {
      const lista = seriesPorLinea.get(f.lineaId) ?? [];
      lista.push({ serie: f.serie, sentido: f.sentido });
      seriesPorLinea.set(f.lineaId, lista);
    }
  }

  const pendiente = aj.estado === "borrador";
  const vistas: LineaAjusteVista[] = lineas.map((l) => {
    const sistema = pendiente ? (l.stockAhora ?? 0) : (l.cantidadSistema ?? 0);
    const diferencia =
      aj.motivo === "conteo" && pendiente
        ? (l.cantidadContada ?? 0) - sistema
        : aj.motivo === "inventario_inicial"
          ? (l.cantidadContada ?? 0)
          : (l.diferencia ?? 0);
    // El costo del efecto: el del documento (inventario inicial) o el promedio vigente.
    const costo = l.costoUnitario ?? l.promedioAhora;
    return {
      skuId: l.skuId,
      codigoSku: l.codigoSku,
      producto: l.producto,
      talla: l.talla,
      color: l.color,
      cantidadSistema: sistema,
      cantidadContada: l.cantidadContada,
      diferencia,
      costoUnitario: conCostos ? costo : null,
      costoEstimado: l.costoEstimado,
      efectoSoles:
        conCostos && costo !== null
          ? aTexto(multiplicar(monto(String(diferencia)), monto(costo)))
          : null,
      series: seriesPorLinea.get(l.id) ?? [],
    };
  });
  const efectos = vistas.map((v) => v.efectoSoles);
  const efectoTotal =
    conCostos && efectos.every((e): e is string => e !== null)
      ? aTexto(efectos.reduce((t, e) => t.plus(monto(e)), monto("0")))
      : null;

  return {
    id: aj.id,
    numero: aj.numero,
    almacen: { id: aj.almacenId, nombre: aj.almacenNombre, local: aj.local },
    motivo: aj.motivo,
    estado: aj.estado,
    observacion: aj.observacion,
    creadoPor: aj.creadoPor,
    creadoEn: aj.creadoEn,
    aprobadoPor: aj.aprobadoPor,
    aprobadoEn: aj.aprobadoEn,
    rechazo,
    lineas: vistas,
    conCostos,
    efectoTotal,
    puedeRevisar: puedeRevisar(actor, aj),
  };
}

/** Almacenes donde el actor puede crear un ajuste a mano (no el de tránsito). */
export async function almacenesParaAjustar(
  actor: Actor,
): Promise<{ id: string; nombre: string; local: string | null }[]> {
  // Sin ningún local permitido: el error de permisos estándar.
  if (!puedeEnAlgunLocal(actor, "inventario.ajustar")) autorizar(actor, "inventario.ajustar");
  const alcance = localesPermitidos(actor, "inventario.ajustar");
  return obtenerDb()
    .select({ id: almacen.id, nombre: almacen.nombre, local: local.codigo })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(
      and(
        eq(almacen.activo, true),
        eq(almacen.tipo, "normal"),
        alcance === "todos" ? undefined : inArray(almacen.localId, alcance),
      ),
    )
    .orderBy(asc(local.codigo));
}
