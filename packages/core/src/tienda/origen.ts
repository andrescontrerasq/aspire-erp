// Origen de un pedido web y cursor de la instantánea (docs/modulos/tienda.md, secciones 4.6, 5.3 y
// 8; punto 5 de la sección 14). Funciones puras: sin base de datos ni HTTP.

export interface LineaDePedido {
  skuId: string;
  cantidad: number;
}

export interface AlmacenParaPedido {
  almacenId: string;
  tipo: "central" | "tienda";
  /** Existencia − reservas activas, por SKU. Un SKU ausente cuenta como 0. */
  disponiblePorSku: ReadonlyMap<string, number>;
}

export type OrigenDelPedido =
  { ok: true; almacenId: string } | { ok: false; motivo: "sin_stock" | "sin_almacen_unico" };

/** Suma las cantidades del mismo SKU, conservando el orden de aparición. */
export function agruparLineas(lineas: readonly LineaDePedido[]): LineaDePedido[] {
  const porSku = new Map<string, number>();
  for (const l of lineas) porSku.set(l.skuId, (porSku.get(l.skuId) ?? 0) + l.cantidad);
  return [...porSku].map(([skuId, cantidad]) => ({ skuId, cantidad }));
}

function ofrecido(a: AlmacenParaPedido, skuId: string, unidadGuardada: number): number {
  const disponible = Math.max(0, a.disponiblePorSku.get(skuId) ?? 0);
  // El central ofrece todo; cada tienda se guarda la unidad del exhibidor (sección 4.6).
  return a.tipo === "central" ? disponible : Math.max(0, disponible - unidadGuardada);
}

/**
 * De qué almacén sale el pedido: el central si tiene todo; si no, la tienda que tenga todo (la que
 * ofrece más unidades del pedido; en empate, la de menor id). Con `soloAlmacenId` (recojo) solo
 * cuenta ese almacén y, si no alcanza, es `sin_stock`.
 */
export function elegirOrigenDelPedido(
  lineas: readonly LineaDePedido[],
  almacenes: readonly AlmacenParaPedido[],
  unidadGuardada: number,
  opciones: { soloAlmacenId?: string } = {},
): OrigenDelPedido {
  if (lineas.length === 0) throw new Error("El pedido no tiene líneas.");
  for (const l of lineas) {
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1) {
      throw new Error("La cantidad de cada línea debe ser un entero mayor que cero.");
    }
  }
  const pedido = agruparLineas(lineas);
  const tieneTodo = (a: AlmacenParaPedido) =>
    pedido.every((l) => ofrecido(a, l.skuId, unidadGuardada) >= l.cantidad);

  if (opciones.soloAlmacenId !== undefined) {
    const a = almacenes.find((x) => x.almacenId === opciones.soloAlmacenId);
    return a && tieneTodo(a)
      ? { ok: true, almacenId: a.almacenId }
      : { ok: false, motivo: "sin_stock" };
  }

  const centrales = almacenes.filter((a) => a.tipo === "central" && tieneTodo(a));
  const central = [...centrales].sort((a, b) => (a.almacenId < b.almacenId ? -1 : 1))[0];
  if (central) return { ok: true, almacenId: central.almacenId };

  const unidades = (a: AlmacenParaPedido) =>
    pedido.reduce((s, l) => s + ofrecido(a, l.skuId, unidadGuardada), 0);
  const tiendas = almacenes
    .filter((a) => a.tipo === "tienda" && tieneTodo(a))
    .sort((a, b) => unidades(b) - unidades(a) || (a.almacenId < b.almacenId ? -1 : 1));
  if (tiendas[0]) return { ok: true, almacenId: tiendas[0].almacenId };

  const entreTodos = pedido.every(
    (l) => almacenes.reduce((s, a) => s + ofrecido(a, l.skuId, unidadGuardada), 0) >= l.cantidad,
  );
  return { ok: false, motivo: entreTodos ? "sin_almacen_unico" : "sin_stock" };
}

export interface TiendaDeRecojo {
  localId: string;
  almacenId: string;
}

/**
 * En qué tiendas se puede recoger el pedido completo (recojo-tienda.md, R2): sí o no, nunca
 * cuántas unidades hay. Usa la misma regla que al crear el pedido.
 */
export function recojoPorTienda(
  lineas: readonly LineaDePedido[],
  tiendas: readonly TiendaDeRecojo[],
  almacenes: readonly AlmacenParaPedido[],
  unidadGuardada: number,
): { localId: string; disponible: boolean }[] {
  return tiendas.map((t) => ({
    localId: t.localId,
    disponible: elegirOrigenDelPedido(lineas, almacenes, unidadGuardada, {
      soloAlmacenId: t.almacenId,
    }).ok,
  }));
}

/** El cursor de la instantánea es la `version` del último evento entregado. */
export function decodificarCursor(cursor: string | null | undefined): string {
  if (cursor === undefined || cursor === null) return "0";
  if (!/^\d+$/.test(cursor)) throw new Error("Cursor inválido.");
  return cursor;
}
