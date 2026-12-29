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
import type { Tx } from "../catalogo/productos";
import { lineasParaCupon, validarCuponEnTransaccion } from "../cupones/servicio";
import type { DocumentoCupon } from "../cupones/tipos";
import { ErrorDeNegocio } from "../errores";
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import {
  agruparLineas,
  decodificarCursor,
  elegirOrigenDelPedido,
  recojoPorTienda,
  type AlmacenParaPedido,
  type LineaDePedido,
} from "./origen";
import { disponibleWeb, nivelDeDisponible, type NivelDisponibilidad } from "./reglas";
import { tiendasDeRecojo, vendeEnWeb } from "./servicio-locales";

export interface LineaDisponibilidad {
  skuId: string;
  /** Precio con IGV desde 1 unidad, de la lista base (punto 3), como texto. */
  precio: string;
  nivel: NivelDisponibilidad;
  /** Solo con cupón: el descuento de la línea (por todas sus unidades) y si participa. */
  descuento?: string;
  participaCupon?: boolean;
}

export interface ResultadoDisponibilidad {
  lineas: LineaDisponibilidad[];
  cabeEnUnAlmacen: boolean;
  /** Por tienda activa, si tiene el pedido completo para recogerlo (sin cantidades). */
  recojo: { localId: string; disponible: boolean }[];
  /** Solo con cupón. El envío gratis se aplica al crear el pedido, si el envío no es ya gratis. */
  cupon?: { tipo: "descuento" | "envio_gratis"; descuento: string };
}

/** Un cupón para probar en el carrito (pedido-web.md, sección 7.6; tienda.md 9.4). */
export interface CuponParaProbar {
  codigo: string;
  /** El documento de la clienta, si la tienda ya lo tiene; sin él no se mide el límite por documento. */
  documento: DocumentoCupon | null;
}

/**
 * Consulta para el carrito: precio vigente y nivel por línea, y si el pedido completo cabe en un
 * solo almacén. No reserva nada. Un SKU que no se vende por la web (no existe, inactivo, producto
 * sin publicar o sin precio base) es `SKU_NO_DISPONIBLE`.
 */
/**
 * Precio de lista base desde 1 unidad (punto 3) de cada SKU que se vende por la web. Un SKU que no
 * existe, está inactivo, es de un producto sin publicar o no tiene precio base es
 * `SKU_NO_DISPONIBLE`.
 */
export async function preciosWeb(tx: Tx, skuIds: readonly string[]): Promise<Map<string, string>> {
  const vendibles = await tx
    .select({ id: sku.id })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(
      and(
        inArray(sku.id, [...skuIds]),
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
        inArray(precio.skuId, [...skuIds]),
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
  return precioDe;
}

/** Un almacén que vende por la web, con el disponible y el costo promedio de cada SKU pedido. */
export interface AlmacenWeb extends AlmacenParaPedido {
  disponiblePorSku: Map<string, number>;
  /** Sin IGV, 6 decimales. Solo se llena con `conCosto` (nunca sale de `core`). */
  costoPorSku: Map<string, string>;
}

/** Los almacenes que venden por la web, con su tipo (`vendeEnWeb`). */
export async function almacenesWeb(
  tx: Tx,
): Promise<{ almacenId: string; tipo: "central" | "tienda"; localId: string | null }[]> {
  const filas = await tx
    .select({ almacenId: almacen.id, localId: almacen.localId, tipoLocal: local.tipo })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(vendeEnWeb);
  return filas.map((f) => ({
    almacenId: f.almacenId,
    localId: f.localId,
    tipo: f.tipoLocal === "almacen" ? ("central" as const) : ("tienda" as const),
  }));
}

/**
 * Disponible (existencia − reservas activas) de los SKU en los almacenes que venden por la web.
 * Con `conCosto` lee también el costo promedio (lo necesita el cupón para el bajo costo).
 */
export async function disponiblesWeb(
  tx: Tx,
  skuIds: readonly string[],
  ahora: Date,
  opciones: { conCosto?: boolean; almacenIds?: readonly string[] } = {},
): Promise<AlmacenWeb[]> {
  const reservas = await reservasActivasPorAlmacenSku(tx, skuIds, ahora);
  const base = await almacenesWeb(tx);
  const elegidos = opciones.almacenIds
    ? base.filter((a) => opciones.almacenIds?.includes(a.almacenId))
    : base;
  const almacenes = new Map<string, AlmacenWeb>(
    elegidos.map((a) => [
      a.almacenId,
      { almacenId: a.almacenId, tipo: a.tipo, disponiblePorSku: new Map(), costoPorSku: new Map() },
    ]),
  );
  if (almacenes.size === 0 || skuIds.length === 0) return [...almacenes.values()];
  const condicion = and(
    inArray(existencia.skuId, [...skuIds]),
    inArray(existencia.almacenId, [...almacenes.keys()]),
  );
  const filas = opciones.conCosto
    ? await tx
        .select({
          almacenId: existencia.almacenId,
          skuId: existencia.skuId,
          cantidad: existencia.cantidad,
          costo: existencia.costoPromedio,
        })
        .from(existencia)
        .where(condicion)
    : (
        await tx
          .select({
            almacenId: existencia.almacenId,
            skuId: existencia.skuId,
            cantidad: existencia.cantidad,
          })
          .from(existencia)
          .where(condicion)
      ).map((f) => ({ ...f, costo: null }));
  for (const f of filas) {
    const a = almacenes.get(f.almacenId);
    if (!a) continue;
    const reservado = reservas.get(`${f.almacenId}:${f.skuId}`) ?? 0;
    a.disponiblePorSku.set(f.skuId, Math.max(0, f.cantidad - reservado));
    if (f.costo !== null) a.costoPorSku.set(f.skuId, f.costo);
  }
  return [...almacenes.values()];
}

/** El nivel web de cada SKU con los disponibles de todos los almacenes (sección 4.6). */
export function nivelesWeb(
  skuIds: readonly string[],
  almacenes: readonly AlmacenParaPedido[],
  unidadGuardada: number,
): Map<string, NivelDisponibilidad> {
  return new Map(
    skuIds.map((skuId) => [
      skuId,
      nivelDeDisponible(
        disponibleWeb(
          almacenes.map((a) => ({ tipo: a.tipo, disponible: a.disponiblePorSku.get(skuId) ?? 0 })),
          unidadGuardada,
        ),
      ),
    ]),
  );
}

/**
 * Consulta para el carrito: precio vigente y nivel por línea, y si el pedido completo cabe en un
 * solo almacén. No reserva nada. Un SKU que no se vende por la web (no existe, inactivo, producto
 * sin publicar o sin precio base) es `SKU_NO_DISPONIBLE`.
 */
export async function consultarDisponibilidad(
  entrada: readonly LineaDePedido[],
  opciones: { ahora?: Date; cupon?: CuponParaProbar } = {},
): Promise<ResultadoDisponibilidad> {
  const ahora = opciones.ahora ?? new Date();
  const pedido = agruparLineas(entrada);
  const skuIds = pedido.map((l) => l.skuId);

  return obtenerDb().transaction(async (tx) => {
    const precioDe = await preciosWeb(tx, skuIds);
    const [empresaFila] = await tx.select({ unidades: empresa.unidadesGuardadasWeb }).from(empresa);
    const unidadGuardada = empresaFila?.unidades ?? 1;
    const lista = await disponiblesWeb(tx, skuIds, ahora);
    const niveles = nivelesWeb(skuIds, lista, unidadGuardada);
    const lineas = skuIds.map((skuId) => ({
      skuId,
      precio: precioDe.get(skuId) as string,
      nivel: niveles.get(skuId) as NivelDisponibilidad,
    }));
    const origen = elegirOrigenDelPedido(pedido, lista, unidadGuardada);
    const recojo = recojoPorTienda(pedido, await tiendasDeRecojo(tx), lista, unidadGuardada);
    if (!opciones.cupon) return { lineas, cabeEnUnAlmacen: origen.ok, recojo };

    // Con cupón: el mismo cálculo que al crear el pedido, sin reservar uso ni tomar su candado.
    // El costo que decide el bajo costo es el del almacén de salida; sin uno, no se mide (el
    // pedido igual no se podría crear). Un cupón que no vale es `CUPON_*` (422 cupon_invalido).
    const almacenCosto = origen.ok ? origen.almacenId : "";
    const paraCupon = await lineasParaCupon(
      tx,
      pedido.map((l) => ({
        skuId: l.skuId,
        cantidad: l.cantidad,
        precioUnitario: precioDe.get(l.skuId) as string,
        afectacionIgv: "10" as const,
        almacenId: almacenCosto,
        descuentoManual: null,
      })),
    );
    const { cupon, resultado } = await validarCuponEnTransaccion(tx, {
      codigo: opciones.cupon.codigo,
      canal: "web",
      ahora,
      documento: opciones.cupon.documento,
      lineas: paraCupon,
      // El envío real se conoce al crear el pedido (con el destino): aquí un envío cualquiera
      // solo deja revisar las reglas del cupón de envío gratis (vigencia, usos, mínimo).
      envio: { entrega: "despacho", costo: "0.01" },
      vistaPrevia: true,
    });
    if (cupon.tipo === "envio_gratis" || !resultado.aplicado) {
      return {
        lineas: lineas.map((l) => ({ ...l, descuento: "0.00", participaCupon: false })),
        cabeEnUnAlmacen: origen.ok,
        recojo,
        cupon: { tipo: "envio_gratis", descuento: "0.00" },
      };
    }
    return {
      lineas: lineas.map((l, i) => {
        const r = resultado.lineas[i];
        return r?.participa
          ? { ...l, descuento: r.montos.descuento, participaCupon: true }
          : { ...l, descuento: "0.00", participaCupon: false };
      }),
      cabeEnUnAlmacen: origen.ok,
      recojo,
      cupon: { tipo: "descuento", descuento: resultado.descuentoTotal },
    };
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
 * vigente se omite. Tampoco sale un `pedido_anonimizado` pendiente: puede estar retenido porque la
 * tienda aún no lo reconoce (`clientes.md` 14.8), y el publicador lo envía al encenderlo.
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
      and not (vigentes.tipo = 'pedido_anonimizado' and vigentes.estado = 'pendiente')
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
