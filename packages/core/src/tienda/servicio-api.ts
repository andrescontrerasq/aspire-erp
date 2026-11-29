// Lecturas que sirve la API a la tienda (docs/modulos/tienda.md, secciones 5.2 y 8; entrega W1c2).
//
// Corren en el proceso de `apps/api`, con el rol `aspire_api` (solo lectura, por columna; migración
// 0027): aquí solo se leen las columnas que ese rol tiene otorgadas. Nunca se lee ni se devuelve un
// costo, una cantidad ni el almacén de origen (sección 7).
import { esquemaEvento, type Evento } from "@aspire/contratos";
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  empresa,
  existencia,
  listaPrecio,
  local,
  precio,
  producto,
  sku,
} from "@aspire/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { ErrorDeNegocio } from "../errores";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import {
  agruparLineas,
  decodificarCursor,
  elegirOrigenDelPedido,
  type AlmacenParaPedido,
  type LineaDePedido,
} from "./origen";
import { disponibleWeb, nivelDeDisponible, type NivelDisponibilidad } from "./reglas";

export interface LineaDisponibilidad {
  skuId: string;
  /** Precio con IGV desde 1 unidad, de la lista base (punto 3), como texto. */
  precio: string;
  nivel: NivelDisponibilidad;
}

export interface ResultadoDisponibilidad {
  lineas: LineaDisponibilidad[];
  cabeEnUnAlmacen: boolean;
}

/**
 * Consulta para el carrito: precio vigente y nivel por línea, y si el pedido completo cabe en un
 * solo almacén. No reserva nada. Un SKU que no se vende por la web (no existe, inactivo, producto
 * sin publicar o sin precio base) es `SKU_NO_DISPONIBLE`.
 */
export async function consultarDisponibilidad(
  entrada: readonly LineaDePedido[],
  opciones: { ahora?: Date } = {},
): Promise<ResultadoDisponibilidad> {
  const ahora = opciones.ahora ?? new Date();
  const pedido = agruparLineas(entrada);
  const skuIds = pedido.map((l) => l.skuId);

  return obtenerDb().transaction(async (tx) => {
    const vendibles = await tx
      .select({ id: sku.id })
      .from(sku)
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(
        and(
          inArray(sku.id, skuIds),
          eq(sku.activo, true),
          eq(producto.activo, true),
          eq(producto.publicadoWeb, true),
        ),
      );
    const precios = await tx
      .select({ skuId: precio.skuId, precio: precio.precio })
      .from(precio)
      .innerJoin(listaPrecio, eq(listaPrecio.id, precio.listaPrecioId))
      .where(
        and(
          inArray(precio.skuId, skuIds),
          eq(listaPrecio.tipo, "base"),
          eq(precio.cantidadMinima, 1),
          isNull(precio.vigenteHasta),
        ),
      );
    const vendible = new Set(vendibles.map((v) => v.id));
    const precioDe = new Map(precios.map((p) => [p.skuId, p.precio]));
    for (const id of skuIds) {
      if (!vendible.has(id) || !precioDe.has(id)) {
        throw new ErrorDeNegocio("SKU_NO_DISPONIBLE", "Este producto no se vende por la web.");
      }
    }

    const [empresaFila] = await tx.select({ unidades: empresa.unidadesGuardadasWeb }).from(empresa);
    const unidadGuardada = empresaFila?.unidades ?? 1;
    const reservas = await reservasActivasPorAlmacenSku(tx, skuIds, ahora);
    const filas = await tx
      .select({
        almacenId: existencia.almacenId,
        skuId: existencia.skuId,
        cantidad: existencia.cantidad,
        tipoLocal: local.tipo,
      })
      .from(existencia)
      .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
      .innerJoin(local, eq(local.id, almacen.localId))
      // El almacén de tránsito y el local virtual no venden por la web.
      .where(
        and(
          inArray(existencia.skuId, skuIds),
          eq(almacen.tipo, "normal"),
          inArray(local.tipo, ["almacen", "tienda"]),
        ),
      );

    const almacenes = new Map<
      string,
      AlmacenParaPedido & { disponiblePorSku: Map<string, number> }
    >();
    for (const f of filas) {
      const a = almacenes.get(f.almacenId) ?? {
        almacenId: f.almacenId,
        tipo: f.tipoLocal === "almacen" ? ("central" as const) : ("tienda" as const),
        disponiblePorSku: new Map<string, number>(),
      };
      const reservado = reservas.get(`${f.almacenId}:${f.skuId}`) ?? 0;
      a.disponiblePorSku.set(f.skuId, Math.max(0, f.cantidad - reservado));
      almacenes.set(f.almacenId, a);
    }
    const lista = [...almacenes.values()];

    const lineas = skuIds.map((skuId) => ({
      skuId,
      precio: precioDe.get(skuId) as string,
      nivel: nivelDeDisponible(
        disponibleWeb(
          lista.map((a) => ({ tipo: a.tipo, disponible: a.disponiblePorSku.get(skuId) ?? 0 })),
          unidadGuardada,
        ),
      ),
    }));
    const origen = elegirOrigenDelPedido(pedido, lista, unidadGuardada);
    return { lineas, cabeEnUnAlmacen: origen.ok };
  });
}

export const LIMITE_INSTANTANEA = { porDefecto: 200, maximo: 500 } as const;

export interface PaginaInstantanea {
  items: Evento[];
  /** Cursor de la página siguiente; `null` en la última. */
  siguiente: string | null;
}

/**
 * Página de la reconciliación nocturna: el último evento de cada entidad (el estado vigente y su
 * `version`), en orden de `version`. Sale del outbox porque es lo único con el contrato completo;
 * por eso `depurar` conserva el último evento de cada entidad. Un evento que ya no pasa el esquema
 * vigente se omite.
 */
export async function paginaInstantanea(
  opciones: { cursor?: string | null; limite?: number } = {},
): Promise<PaginaInstantanea> {
  const desde = decodificarCursor(opciones.cursor);
  const limite = Math.min(
    Math.max(1, Math.trunc(opciones.limite ?? LIMITE_INSTANTANEA.porDefecto)),
    LIMITE_INSTANTANEA.maximo,
  );

  const filas = await obtenerDb().execute<{
    id: string;
    tipo: string;
    entidad_id: string;
    version: string;
    esquema: number;
    datos: unknown;
    created_at: Date | string;
  }>(sql`
    select id, tipo, entidad_id, version::text as version, esquema, datos, created_at
    from (
      select distinct on (tipo, entidad_id) *
      from erp.outbox
      order by tipo, entidad_id, version desc
    ) vigentes
    where vigentes.version > ${desde}::bigint
    order by vigentes.version
    limit ${limite + 1}
  `);

  const todas = [...filas];
  const hayMas = todas.length > limite;
  const pagina = todas.slice(0, limite);
  const items: Evento[] = [];
  for (const f of pagina) {
    const sobre = esquemaEvento.safeParse({
      id: f.id,
      tipo: f.tipo,
      entidad_id: f.entidad_id,
      version: f.version,
      ocurrido_en: new Date(f.created_at).toISOString(),
      esquema: f.esquema,
      datos: f.datos,
    });
    if (sobre.success) items.push(sobre.data);
  }
  const ultima = pagina[pagina.length - 1];
  return { items, siguiente: hayMas && ultima ? ultima.version : null };
}
