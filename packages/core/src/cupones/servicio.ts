// Servicios de cupones (docs/modulos/cupones.md, secciones 5 y 6; tienda.md 9).
// Gestión (`cupones.gestionar`: admin y gerente), aprobación bajo costo (`ventas.aprobar_bajo_costo`)
// y el uso en una transacción: candado sobre la fila del cupón, validación, cálculo y registro.
import { obtenerDb } from "@aspire/db";
import { categoria, cupon, cuponUso, marca, usuario } from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { aTexto, monto, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { insertarPorColumna } from "../errores/insertar-por-columna";
import { validarQueNoSeaQuienPide } from "../ventas/descuentos";
import type { AfectacionIgvVenta } from "../ventas/montos";
import {
  cambioPierdeAprobacion,
  decidirEstadoAlGuardar,
  productosBajoCostoAlGuardar,
  validarDatosCupon,
  type DatosCupon,
  type ProductoParaBajoCosto,
} from "./alta";
import { documentosUnidosA } from "../clientes/documentos-unidos";
import { aplicarCupon } from "./calculo";
import {
  ALCANCES_CUPON,
  TIPOS_CUPON,
  type CanalCupon,
  type CuponParaUso,
  type DocumentoCupon,
  type EnvioParaCupon,
  type EstadoCupon,
  type LineaParaCupon,
  type ResultadoCupon,
  type UsoCupon,
} from "./tipos";
import { estadoUso, limitesVigencia, normalizarCodigoCupon, validarUsoCupon } from "./uso";

type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MONTO = /^\d+(\.\d{1,2})?$/;

/** Lo que manda el formulario. Las fechas son días de Lima, ambos inclusive. */
export const esquemaCupon = z.object({
  codigo: z.string().trim().min(1).max(60),
  descripcion: z.string().trim().max(500).default(""),
  tipo: z.enum(TIPOS_CUPON),
  valor: z.string().trim().regex(MONTO).nullable(),
  alcance: z.enum(ALCANCES_CUPON),
  categoriaId: z.uuid().nullable(),
  marcaId: z.uuid().nullable(),
  canalWeb: z.boolean(),
  canalTienda: z.boolean(),
  canalChat: z.boolean(),
  vigenteDesde: z.string().regex(FECHA).nullable(),
  vigenteHasta: z.string().regex(FECHA).nullable(),
  usosMaximos: z.number().int().positive().nullable(),
  usosPorDocumento: z.number().int().positive().nullable(),
  compraMinima: z.string().trim().regex(MONTO).nullable(),
  topeDescuento: z.string().trim().regex(MONTO).nullable(),
});
export type EntradaCupon = z.input<typeof esquemaCupon>;

export interface ResultadoGuardarCupon {
  id: string;
  estado: EstadoCupon;
  /** Los SKU que el cupón dejaría bajo costo (el aviso «Deja productos bajo costo»). */
  skusBajoCosto: string[];
}

function aDatos(entrada: EntradaCupon): DatosCupon {
  const e = esquemaCupon.parse(entrada);
  return validarDatosCupon({
    ...e,
    ...limitesVigencia(e.vigenteDesde, e.vigenteHasta),
  });
}

export function filaACupon(fila: typeof cupon.$inferSelect): CuponParaUso {
  return {
    id: fila.id,
    codigo: fila.codigo,
    estado: fila.estado,
    tipo: fila.tipo,
    valor: fila.valor,
    alcance: fila.alcance,
    categoriaId: fila.categoriaId,
    marcaId: fila.marcaId,
    canalWeb: fila.canalWeb,
    canalTienda: fila.canalTienda,
    canalChat: fila.canalChat,
    vigenteDesde: fila.vigenteDesde,
    vigenteHasta: fila.vigenteHasta,
    usosMaximos: fila.usosMaximos,
    usosPorDocumento: fila.usosPorDocumento,
    compraMinima: fila.compraMinima,
    topeDescuento: fila.topeDescuento,
    aprobadoBajoCosto: fila.aprobadoBajoCostoPor !== null,
  };
}

/** Lo que queda en la auditoría: las reglas del cupón, sin columnas técnicas. */
function paraAuditoria(d: DatosCupon | CuponParaUso) {
  return {
    codigo: d.codigo,
    tipo: d.tipo,
    valor: d.valor,
    alcance: d.alcance,
    categoriaId: d.categoriaId,
    marcaId: d.marcaId,
    canales: { web: d.canalWeb, tienda: d.canalTienda, chat: d.canalChat },
    vigenteDesde: d.vigenteDesde?.toISOString() ?? null,
    vigenteHasta: d.vigenteHasta?.toISOString() ?? null,
    usosMaximos: d.usosMaximos,
    usosPorDocumento: d.usosPorDocumento,
    compraMinima: d.compraMinima,
    topeDescuento: d.topeDescuento,
  };
}

/**
 * Los SKU activos del alcance (categoría con sus subcategorías, marca o todo), a precio de lista
 * base vigente (cantidad mínima 1) y con el mayor costo promedio entre los almacenes con stock
 * (P11). Un SKU sin stock en ningún almacén no se mide.
 */
async function productosDelAlcance(tx: Ejecutor, d: DatosCupon): Promise<ProductoParaBajoCosto[]> {
  if (d.tipo === "envio_gratis") return [];
  const filtro =
    d.alcance === "categoria"
      ? sql`AND p.categoria_id IN (
          WITH RECURSIVE arbol AS (
            SELECT id FROM erp.categoria WHERE id = ${d.categoriaId}
            UNION ALL
            SELECT c.id FROM erp.categoria c JOIN arbol a ON c.padre_id = a.id
          ) SELECT id FROM arbol)`
      : d.alcance === "marca"
        ? sql`AND p.marca_id = ${d.marcaId}`
        : sql``;
  const filas = await tx.execute<{
    id: string;
    precio: string;
    afectacion: AfectacionIgvVenta;
    costo: string;
    en_liquidacion: boolean;
  }>(sql`
    SELECT s.id, pr.precio::text AS precio, p.afectacion_igv AS afectacion,
           max(e.costo_promedio)::text AS costo, p.en_liquidacion
      FROM erp.sku s
      JOIN erp.producto p ON p.id = s.producto_id
      JOIN erp.precio pr ON pr.sku_id = s.id AND pr.cantidad_minima = 1 AND pr.vigente_hasta IS NULL
      JOIN erp.lista_precio lp ON lp.id = pr.lista_precio_id AND lp.tipo = 'base'
      JOIN erp.existencia e ON e.sku_id = s.id AND e.cantidad > 0
     WHERE s.activo AND p.activo ${filtro}
     GROUP BY s.id, pr.precio, p.afectacion_igv, p.en_liquidacion`);
  return filas.map((f) => ({
    id: f.id,
    precioLista: f.precio,
    afectacionIgv: f.afectacion,
    costo: f.costo,
    enLiquidacion: f.en_liquidacion,
  }));
}

async function insertarOChocar<T>(accion: () => Promise<T>): Promise<T> {
  try {
    return await accion();
  } catch (error) {
    if (esUnicoDuplicado(error, "cupon_codigo_unico")) {
      throw new ErrorDeNegocio("CUPON_CODIGO_DUPLICADO", "Ya existe un cupón con ese código.");
    }
    throw error;
  }
}

/**
 * Crea un cupón. Si deja productos bajo costo: guardado por un `admin` cuenta como su aprobación;
 * por un `gerente`, queda por aprobar (tienda.md 9.3; CU-57 a CU-59).
 */
export async function crearCupon(
  actor: Actor,
  entrada: EntradaCupon,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<ResultadoGuardarCupon> {
  autorizar(actor, "cupones.gestionar", { ahora });
  const datos = aDatos(entrada);
  return obtenerDb().transaction(async (tx) => {
    const skusBajoCosto = productosBajoCostoAlGuardar({
      tipo: datos.tipo,
      valor: datos.valor,
      productos: await productosDelAlcance(tx, datos),
    });
    const decision = decidirEstadoAlGuardar({
      actor,
      ahora,
      hayBajoCosto: skusBajoCosto.length > 0,
    });
    const [fila] = await insertarOChocar(() =>
      tx
        .insert(cupon)
        .values({
          ...datos,
          estado: decision.estado,
          aprobadoBajoCostoPor: decision.aprobadoBajoCostoPor,
          aprobadoBajoCostoEn: decision.aprobadoBajoCostoPor ? ahora : null,
          createdBy: actor.id,
        })
        .returning({ id: cupon.id }),
    );
    if (!fila) throw new Error("No se pudo crear el cupón.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "cupon",
      entidadId: fila.id,
      despues: { ...paraAuditoria(datos), estado: decision.estado, skusBajoCosto },
      ip,
    });
    return { id: fila.id, estado: decision.estado, skusBajoCosto };
  });
}

async function bloquearCupon(tx: Tx, id: string): Promise<typeof cupon.$inferSelect> {
  const [fila] = await tx.select().from(cupon).where(eq(cupon.id, id)).for("update");
  if (!fila) throw new ErrorDeNegocio("CUPON_NO_EXISTE", "El cupón no existe.");
  return fila;
}

/**
 * Edita un cupón. Cambiar el tipo, el valor o el alcance pierde la aprobación de bajo costo y se
 * vuelve a revisar (P12); un cupón desactivado sigue desactivado.
 */
export async function editarCupon(
  actor: Actor,
  id: string,
  entrada: EntradaCupon,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<ResultadoGuardarCupon> {
  autorizar(actor, "cupones.gestionar", { ahora });
  const datos = aDatos(entrada);
  return obtenerDb().transaction(async (tx) => {
    const filaAntes = await bloquearCupon(tx, id);
    const antes = filaACupon(filaAntes);
    const skusBajoCosto = productosBajoCostoAlGuardar({
      tipo: datos.tipo,
      valor: datos.valor,
      productos: await productosDelAlcance(tx, datos),
    });

    let estado: EstadoCupon = antes.estado;
    let aprobadoPor = filaAntes.aprobadoBajoCostoPor;
    let aprobadoEn = filaAntes.aprobadoBajoCostoEn;
    if (cambioPierdeAprobacion(antes, datos) || antes.estado === "por_aprobar") {
      const decision = decidirEstadoAlGuardar({
        actor,
        ahora,
        hayBajoCosto: skusBajoCosto.length > 0,
      });
      aprobadoPor = decision.aprobadoBajoCostoPor;
      aprobadoEn = aprobadoPor ? ahora : null;
      if (antes.estado !== "desactivado") estado = decision.estado;
    }

    await insertarOChocar(() =>
      tx
        .update(cupon)
        .set({
          ...datos,
          estado,
          aprobadoBajoCostoPor: aprobadoPor,
          aprobadoBajoCostoEn: aprobadoEn,
          updatedAt: ahora,
        })
        .where(eq(cupon.id, id)),
    );
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "cupon",
      entidadId: id,
      antes: { ...paraAuditoria(antes), estado: antes.estado },
      despues: { ...paraAuditoria(datos), estado, skusBajoCosto },
      ip,
    });
    return { id, estado, skusBajoCosto };
  });
}

/** Desactiva un cupón (no se borra). Los usos ya registrados se quedan. */
export async function desactivarCupon(
  actor: Actor,
  id: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "cupones.gestionar", { ahora });
  await obtenerDb().transaction(async (tx) => {
    const antes = await bloquearCupon(tx, id);
    if (antes.estado === "desactivado") return;
    await tx.update(cupon).set({ estado: "desactivado", updatedAt: ahora }).where(eq(cupon.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "desactivar",
      entidad: "cupon",
      entidadId: id,
      antes: { estado: antes.estado },
      despues: { estado: "desactivado" },
      ip,
    });
  });
}

async function resolverPorAprobar(
  actor: Actor,
  id: string,
  aprobar: boolean,
  ip: string | null,
  ahora: Date,
): Promise<void> {
  autorizar(actor, "ventas.aprobar_bajo_costo", { ahora });
  await obtenerDb().transaction(async (tx) => {
    const antes = await bloquearCupon(tx, id);
    if (antes.estado !== "por_aprobar") {
      throw new ErrorDeNegocio("CUPON_NO_POR_APROBAR", "Este cupón no espera aprobación.");
    }
    validarQueNoSeaQuienPide(actor.id, antes.createdBy);
    await tx
      .update(cupon)
      .set(
        aprobar
          ? {
              estado: "activo",
              aprobadoBajoCostoPor: actor.id,
              aprobadoBajoCostoEn: ahora,
              updatedAt: ahora,
            }
          : { estado: "desactivado", updatedAt: ahora },
      )
      .where(eq(cupon.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: aprobar ? "aprobar" : "rechazar",
      entidad: "cupon",
      entidadId: id,
      antes: { estado: "por_aprobar" },
      despues: { estado: aprobar ? "activo" : "desactivado" },
      ip,
    });
  });
}

/** Un `admin` aprueba el cupón bajo costo que guardó un `gerente` (CU-58). */
export function aprobarCuponBajoCosto(
  actor: Actor,
  id: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  return resolverPorAprobar(actor, id, true, ip, ahora);
}

/** Si el `admin` lo rechaza, el cupón queda desactivado (CU-58). */
export function rechazarCuponBajoCosto(
  actor: Actor,
  id: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  return resolverPorAprobar(actor, id, false, ip, ahora);
}

export interface FilaCupon {
  id: string;
  codigo: string;
  descripcion: string;
  tipo: CuponParaUso["tipo"];
  valor: string | null;
  alcance: CuponParaUso["alcance"];
  /** Nombre de la categoría o la marca del alcance; nulo si es todo el pedido. */
  alcanceNombre: string | null;
  canalWeb: boolean;
  canalTienda: boolean;
  canalChat: boolean;
  estado: EstadoCupon;
  vigenteDesde: Date | null;
  vigenteHasta: Date | null;
  usosMaximos: number | null;
  /** Consumidos más reservados vigentes. */
  usos: number;
  /** Lo que costaron los usos consumidos. */
  descuentoConsumido: string;
}

/** Los cupones con sus usos (para la lista y la decisión: qué cupón vende y a qué costo). */
export async function listarCupones(
  actor: Actor,
  filtro: { estado?: EstadoCupon } = {},
  ahora: Date = new Date(),
): Promise<FilaCupon[]> {
  autorizar(actor, "cupones.gestionar", { ahora });
  const db = obtenerDb();
  const cupones = (
    await db
      .select({ c: cupon, categoriaNombre: categoria.nombre, marcaNombre: marca.nombre })
      .from(cupon)
      .leftJoin(categoria, eq(categoria.id, cupon.categoriaId))
      .leftJoin(marca, eq(marca.id, cupon.marcaId))
      .where(filtro.estado ? eq(cupon.estado, filtro.estado) : undefined)
      .orderBy(desc(cupon.createdAt))
  ).map((f) => ({ ...f.c, alcanceNombre: f.categoriaNombre ?? f.marcaNombre }));
  if (cupones.length === 0) return [];
  const usos = await db
    .select({
      cuponId: cuponUso.cuponId,
      estado: cuponUso.estado,
      venceEn: cuponUso.venceEn,
      descuentoTotal: cuponUso.descuentoTotal,
    })
    .from(cuponUso)
    .where(
      and(
        inArray(
          cuponUso.cuponId,
          cupones.map((c) => c.id),
        ),
        ne(cuponUso.estado, "liberado"),
      ),
    );
  return cupones.map((c) => {
    const suyos = usos.filter(
      (u) =>
        u.cuponId === c.id &&
        estadoUso(
          { estado: u.estado, venceEn: u.venceEn, tipoDocumento: null, numeroDocumento: null },
          ahora,
        ) !== "liberado",
    );
    return {
      id: c.id,
      codigo: c.codigo,
      descripcion: c.descripcion,
      tipo: c.tipo,
      valor: c.valor,
      alcance: c.alcance,
      alcanceNombre: c.alcanceNombre,
      canalWeb: c.canalWeb,
      canalTienda: c.canalTienda,
      canalChat: c.canalChat,
      estado: c.estado,
      vigenteDesde: c.vigenteDesde,
      vigenteHasta: c.vigenteHasta,
      usosMaximos: c.usosMaximos,
      usos: suyos.length,
      descuentoConsumido: aTexto(
        sumar(...suyos.filter((u) => u.estado === "consumido").map((u) => monto(u.descuentoTotal))),
      ),
    };
  });
}

export interface CuponPorAprobar {
  id: string;
  codigo: string;
  descripcion: string;
  tipo: CuponParaUso["tipo"];
  valor: string | null;
  alcance: CuponParaUso["alcance"];
  /** Nombre de la categoría o la marca; nulo si es todo el pedido. */
  alcanceNombre: string | null;
  creadoPorId: string;
  creadoPor: string;
  creadoEn: Date;
}

/** Los cupones que esperan la aprobación de bajo costo de un `admin` («Por aprobar»). */
export async function listarCuponesPorAprobar(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<CuponPorAprobar[]> {
  autorizar(actor, "ventas.aprobar_bajo_costo", { ahora });
  const filas = await obtenerDb()
    .select({
      id: cupon.id,
      codigo: cupon.codigo,
      descripcion: cupon.descripcion,
      tipo: cupon.tipo,
      valor: cupon.valor,
      alcance: cupon.alcance,
      categoriaNombre: categoria.nombre,
      marcaNombre: marca.nombre,
      creadoPorId: cupon.createdBy,
      creadoPor: usuario.name,
      creadoEn: cupon.createdAt,
    })
    .from(cupon)
    .innerJoin(usuario, eq(usuario.id, cupon.createdBy))
    .leftJoin(categoria, eq(categoria.id, cupon.categoriaId))
    .leftJoin(marca, eq(marca.id, cupon.marcaId))
    .where(eq(cupon.estado, "por_aprobar"))
    .orderBy(asc(cupon.createdAt));
  return filas.map(({ categoriaNombre, marcaNombre, ...f }) => ({
    ...f,
    alcanceNombre: categoriaNombre ?? marcaNombre,
  }));
}

// ── Uso en una transacción ──────────────────────────────────────────────────

/** Una línea del carrito o pedido, como la conoce la caja, el chat o la web. */
export interface LineaDeVentaParaCupon {
  skuId: string;
  cantidad: number;
  /** Con IGV. */
  precioUnitario: string;
  afectacionIgv: AfectacionIgvVenta;
  /** El almacén de salida: su costo promedio decide el bajo costo. */
  almacenId: string;
  descuentoManual: { motivo: string } | null;
}

/**
 * Completa las líneas con lo que el cupón necesita: la categoría con todas sus categorías padre
 * (P5), la marca, la casilla «En liquidación» y el costo promedio del almacén de salida.
 */
export async function lineasParaCupon(
  tx: Ejecutor,
  lineas: readonly LineaDeVentaParaCupon[],
): Promise<LineaParaCupon[]> {
  if (lineas.length === 0) return [];
  const skus = [...new Set(lineas.map((l) => l.skuId))];
  const filas = await tx.execute<{
    sku_id: string;
    marca_id: string | null;
    en_liquidacion: boolean;
    paga_icbper: boolean;
    categorias: string[];
  }>(sql`
    WITH RECURSIVE arbol AS (
      SELECT s.id AS sku_id, c.id AS categoria_id, c.padre_id
        FROM erp.sku s
        JOIN erp.producto p ON p.id = s.producto_id
        JOIN erp.categoria c ON c.id = p.categoria_id
       WHERE s.id IN ${skus}
      UNION ALL
      SELECT a.sku_id, c.id, c.padre_id
        FROM arbol a JOIN erp.categoria c ON c.id = a.padre_id
    )
    SELECT s.id AS sku_id, p.marca_id, p.en_liquidacion, p.paga_icbper,
           array_agg(a.categoria_id::text) AS categorias
      FROM erp.sku s
      JOIN erp.producto p ON p.id = s.producto_id
      JOIN arbol a ON a.sku_id = s.id
     GROUP BY s.id, p.marca_id, p.en_liquidacion, p.paga_icbper`);
  const costos = await tx.execute<{ sku_id: string; almacen_id: string; costo: string }>(sql`
    SELECT sku_id, almacen_id, costo_promedio::text AS costo
      FROM erp.existencia
     WHERE sku_id IN ${skus}`);
  return lineas.map((l) => {
    const p = filas.find((f) => f.sku_id === l.skuId);
    if (!p) throw new ErrorDeNegocio("SKU_NO_EXISTE", "Un producto del pedido no existe.");
    const costo = costos.find((c) => c.sku_id === l.skuId && c.almacen_id === l.almacenId);
    return {
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      afectacionIgv: l.afectacionIgv,
      categorias: p.categorias,
      marcaId: p.marca_id,
      enLiquidacion: p.en_liquidacion,
      esBolsa: p.paga_icbper,
      descuentoManual: l.descuentoManual,
      costoPromedio: costo?.costo ?? "0",
    };
  });
}

export interface PedidoDeCupon {
  codigo: string;
  canal: CanalCupon;
  ahora: Date;
  /** `null` = «VARIOS». */
  documento: DocumentoCupon | null;
  lineas: readonly LineaParaCupon[];
  envio: EnvioParaCupon | null;
  /** Al reabrir un pedido por chat, su propio uso no cuenta contra los límites. */
  excluirPedidoMensajeId?: string;
  /**
   * Para probar el cupón en el carrito de la web (`POST /v1/disponibilidad`, pedido-web.md 7.6):
   * no toma el candado del cupón (no reserva nada) y, sin documento, no mide el límite por
   * documento; eso se revisa al crear el pedido, con el documento de la clienta.
   */
  vistaPrevia?: boolean;
}

export interface CuponValidado {
  cupon: CuponParaUso;
  /** El `admin` que aprobó que el cupón deje productos bajo costo (para la línea de la venta). */
  aprobadoBajoCostoPor: string | null;
  resultado: ResultadoCupon;
}

/** Código y aprobación de bajo costo de un cupón ya elegido (pedido por chat). */
export async function leerCupon(
  tx: Ejecutor,
  id: string,
): Promise<{ id: string; codigo: string; aprobadoBajoCostoPor: string | null }> {
  const [fila] = await tx
    .select({
      id: cupon.id,
      codigo: cupon.codigo,
      aprobadoBajoCostoPor: cupon.aprobadoBajoCostoPor,
    })
    .from(cupon)
    .where(eq(cupon.id, id));
  if (!fila) throw new ErrorDeNegocio("CUPON_NO_EXISTE", "El cupón no existe.");
  return fila;
}

/**
 * Valida y calcula un cupón **dentro** de la transacción del cobro o del pedido. Toma un candado
 * sobre la fila del cupón (`FOR UPDATE`) antes de contar sus usos: dos compras con el último uso
 * se esperan y gana una (CU-50, CU-51; ADR 0010). El candado dura hasta el fin de la transacción,
 * así que el uso se registra después en la misma (`registrarUsoCupon`).
 */
export async function validarCuponEnTransaccion(
  tx: Tx,
  pedido: PedidoDeCupon,
): Promise<CuponValidado> {
  const codigo = normalizarCodigoCupon(pedido.codigo);
  const consulta = tx.select().from(cupon).where(eq(cupon.codigo, codigo));
  const [fila] = pedido.vistaPrevia ? await consulta : await consulta.for("update");
  const datos = fila ? filaACupon(fila) : null;
  const usos: UsoCupon[] = datos
    ? (
        await tx
          .select({
            estado: cuponUso.estado,
            venceEn: cuponUso.venceEn,
            tipoDocumento: cuponUso.tipoDocumento,
            numeroDocumento: cuponUso.numeroDocumento,
            pedidoMensajeId: cuponUso.pedidoMensajeId,
          })
          .from(cuponUso)
          .where(and(eq(cuponUso.cuponId, datos.id), ne(cuponUso.estado, "liberado")))
      ).filter(
        (u) =>
          pedido.excluirPedidoMensajeId === undefined ||
          u.pedidoMensajeId !== pedido.excluirPedidoMensajeId,
      )
    : [];
  const sinLimitePorDocumento = pedido.vistaPrevia === true && pedido.documento === null;
  // Las fichas unidas a la del cliente cuentan como suyas (clientes.md, F17, FC-14).
  const documentosUnidos =
    datos?.usosPorDocumento != null && pedido.documento
      ? await documentosUnidosA(tx, pedido.documento)
      : [];
  validarUsoCupon({
    documentosUnidos,
    cupon: datos && sinLimitePorDocumento ? { ...datos, usosPorDocumento: null } : datos,
    canal: pedido.canal,
    ahora: pedido.ahora,
    documento: pedido.documento,
    usos,
  });
  if (!datos) throw new Error("inalcanzable: validarUsoCupon rechaza un cupón inexistente");
  const resultado = aplicarCupon({
    cupon: datos,
    canal: pedido.canal,
    lineas: pedido.lineas,
    envio: pedido.envio,
  });
  return { cupon: datos, aprobadoBajoCostoPor: fila?.aprobadoBajoCostoPor ?? null, resultado };
}

export interface UsoARegistrar {
  cuponId: string;
  canal: CanalCupon;
  documento: DocumentoCupon | null;
  clienteId: string | null;
  ventaId?: string;
  pedidoMensajeId?: string;
  pedidoWebId?: string;
  /** `consumido` en caja (en el cobro) y en la web al pagar; `reservado` al enviar a pago. */
  estado: "consumido" | "reservado";
  /** Obligatorio si es reservado: el vencimiento de la reserva del pedido. */
  venceEn?: Date;
  descuentoTotal: string;
  actorId: string | null;
  ahora: Date;
}

/** Registra el uso en la misma transacción que la venta o el pedido (CU-67, CU-68). */
export async function registrarUsoCupon(tx: Tx, uso: UsoARegistrar): Promise<string> {
  if (uso.estado === "reservado" && uso.venceEn === undefined) {
    throw new Error("Un uso reservado necesita su vencimiento.");
  }
  // Por columna: la API de la tienda también registra usos (pedido web) y no elige id ni fechas.
  const [fila] = await insertarPorColumna(
    tx,
    cuponUso,
    [
      {
        cuponId: uso.cuponId,
        canal: uso.canal,
        tipoDocumento: uso.documento?.tipo.trim() ?? null,
        numeroDocumento: uso.documento?.numero.trim() ?? null,
        clienteId: uso.clienteId,
        ventaId: uso.ventaId ?? null,
        pedidoMensajeId: uso.pedidoMensajeId ?? null,
        pedidoWebId: uso.pedidoWebId ?? null,
        estado: uso.estado,
        venceEn: uso.estado === "reservado" ? (uso.venceEn ?? null) : null,
        consumidoEn: uso.estado === "consumido" ? uso.ahora : null,
        descuentoTotal: uso.descuentoTotal,
        createdBy: uso.actorId,
      },
    ],
    ["id"],
  );
  if (!fila) throw new Error("No se pudo registrar el uso del cupón.");
  return String(fila.id);
}

/**
 * Al confirmar el pago de un pedido por chat: su uso reservado pasa a consumido, aunque el cupón
 * haya vencido entretanto (CU-39, P13). Si el pedido no tenía cupón, no hace nada.
 */
export async function consumirUsoDePedido(
  tx: Tx,
  pedidoMensajeId: string,
  ventaId: string | null,
  ahora: Date,
): Promise<void> {
  await tx
    .update(cuponUso)
    .set({ estado: "consumido", consumidoEn: ahora, ventaId })
    .where(and(eq(cuponUso.pedidoMensajeId, pedidoMensajeId), eq(cuponUso.estado, "reservado")));
}

/** Si el pedido vence o se cancela, su uso se libera (CU-46, CU-68). */
export async function liberarUsoDePedido(
  tx: Tx,
  pedidoMensajeId: string,
  ahora: Date,
): Promise<void> {
  await tx
    .update(cuponUso)
    .set({ estado: "liberado", liberadoEn: ahora })
    .where(and(eq(cuponUso.pedidoMensajeId, pedidoMensajeId), eq(cuponUso.estado, "reservado")));
}

/** Si el pedido web vence o se cancela, su uso se libera (pedido-web.md, regla 6 y 12). */
export async function liberarUsoDePedidoWeb(
  tx: Tx,
  pedidoWebIds: readonly string[],
  ahora: Date,
): Promise<void> {
  if (pedidoWebIds.length === 0) return;
  await tx
    .update(cuponUso)
    .set({ estado: "liberado", liberadoEn: ahora })
    .where(and(inArray(cuponUso.pedidoWebId, [...pedidoWebIds]), eq(cuponUso.estado, "reservado")));
}

/**
 * Una venta anulada el mismo día (comunicación de baja) devuelve el uso: la compra no existió.
 * Una devolución con nota de crédito no lo devuelve (P14).
 */
export async function liberarUsoDeVentaAnulada(
  tx: Tx,
  ventaId: string,
  ahora: Date,
): Promise<void> {
  await tx
    .update(cuponUso)
    .set({ estado: "liberado", liberadoEn: ahora, consumidoEn: null })
    .where(and(eq(cuponUso.ventaId, ventaId), eq(cuponUso.estado, "consumido")));
}
