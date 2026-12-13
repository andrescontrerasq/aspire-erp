import {
  consultarStock,
  esquemaFiltrosStock,
  listarAlmacenes,
  listarCategorias,
  marcasBajoMinimo,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Stock" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

export default async function PaginaStock({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "stock.ver")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltrosStock.parse({
    texto: valor(crudo.texto),
    categoriaId: valor(crudo.categoriaId),
    // El formulario manda «todos» cuando se desmarca; sin parámetro, solo con stock.
    soloConStock: valor(crudo.todos) !== "1",
  });
  const verCategorias = puedeEnAlgunLocal(actor, "catalogo.ver");
  const [vista, todos, categorias] = await Promise.all([
    consultarStock(actor, filtros),
    listarAlmacenes(actor),
    verCategorias ? listarCategorias(actor) : Promise.resolve([]),
  ]);
  // «Bajo mínimo» (inventario.md 16.5): sin costos, para quien ya ve el stock.
  const bajoMinimo = new Set(
    (
      await marcasBajoMinimo(
        actor,
        vista.filas.map((f) => f.skuId),
      )
    ).map((m) => `${m.almacenId}:${m.skuId}`),
  );

  // El kardex se abre en el almacén de la tienda activa (o del local propio, o el primero).
  const { activa } = await tiendaActiva(actor);
  const propio =
    todos.find((a) => a.tipo === "normal" && activa !== null && a.localId === activa.id) ??
    todos.find(
      (a) => a.tipo === "normal" && a.localId !== null && actor.locales.includes(a.localId),
    );
  // Columnas: los almacenes con stock en estos resultados y siempre el propio.
  const conStock = new Set(vista.filas.flatMap((f) => Object.keys(f.cantidades)));
  // La tienda activa va primero, para no buscarla entre las demás.
  const almacenes = todos
    .filter((a) => conStock.has(a.id) || a.id === propio?.id)
    .sort((a, b) => Number(b.id === propio?.id) - Number(a.id === propio?.id));
  const almacenPorDefecto = propio ?? almacenes[0] ?? todos[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Stock</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Unidades por almacén y en tránsito. Toca una cantidad para ver su kardex.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Buscar</span>
          <Input
            name="texto"
            defaultValue={filtros.texto ?? ""}
            placeholder="Nombre, código o código de barras"
            className="w-72"
          />
        </label>
        {verCategorias && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Categoría</span>
            <Selector name="categoriaId" defaultValue={filtros.categoriaId ?? ""} className="w-48">
              <option value="">Todas</option>
              {categorias.flatMap((c) => [
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>,
                ...c.hijas.map((h) => (
                  <option key={h.id} value={h.id}>
                    {"  "}
                    {h.nombre}
                  </option>
                )),
              ])}
            </Selector>
          </label>
        )}
        <label className="flex h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="todos"
            value="1"
            defaultChecked={!filtros.soloConStock}
            className="size-4"
          />
          Incluir SKUs sin stock
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">SKU</th>
              <th className="px-4 py-3 font-semibold">Producto</th>
              <th className="px-4 py-3 font-semibold">Talla</th>
              <th className="px-4 py-3 font-semibold">Color</th>
              {almacenes.map((a) => (
                <th
                  key={a.id}
                  className="px-4 py-3 text-right font-semibold"
                  title={a.nombre}
                  scope="col"
                >
                  {a.tipo === "transito" ? "En tránsito" : (a.local ?? a.nombre)}
                </th>
              ))}
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {vista.filas.map((f) => (
              <tr
                key={f.skuId}
                className="border-b last:border-0"
                data-testid={`stock-${f.codigoSku}`}
              >
                <td className="whitespace-nowrap px-4 py-3 font-medium">
                  {almacenPorDefecto ? (
                    <Link
                      href={`/inventario/kardex?skuId=${f.skuId}&almacenId=${almacenPorDefecto.id}`}
                      className="text-aspire-indigo hover:underline"
                    >
                      {f.codigoSku}
                    </Link>
                  ) : (
                    f.codigoSku
                  )}
                  {!f.activo && (
                    <span className="ml-2 text-xs text-muted-foreground">(inactivo)</span>
                  )}
                </td>
                <td className="px-4 py-3">{f.producto}</td>
                <td className="px-4 py-3">{f.talla ?? "—"}</td>
                <td className="px-4 py-3">{f.color ?? "—"}</td>
                {almacenes.map((a) => {
                  const cantidad = f.cantidades[a.id] ?? 0;
                  const nombre = a.tipo === "transito" ? "En tránsito" : (a.local ?? a.nombre);
                  return (
                    <td
                      key={a.id}
                      className="px-4 py-3 text-right tabular-nums"
                      data-testid={`stock-${f.codigoSku}-${a.local ?? "TRANSITO"}`}
                    >
                      <Link
                        href={`/inventario/kardex?skuId=${f.skuId}&almacenId=${a.id}`}
                        aria-label={`Kardex de ${f.codigoSku} en ${nombre}: ${cantidad}`}
                        className={
                          cantidad > 0
                            ? "font-semibold hover:underline"
                            : "text-muted-foreground hover:underline"
                        }
                      >
                        {cantidad > 0 ? cantidad : "—"}
                      </Link>
                      {bajoMinimo.has(`${a.id}:${f.skuId}`) && (
                        <span
                          className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive"
                          data-testid={`bajo-minimo-${f.codigoSku}-${a.local ?? "TRANSITO"}`}
                        >
                          Bajo mínimo
                        </span>
                      )}
                    </td>
                  );
                })}
                <td className="px-4 py-3 text-right font-semibold tabular-nums">{f.total}</td>
              </tr>
            ))}
            {vista.filas.length === 0 && (
              <tr>
                <td
                  colSpan={5 + almacenes.length}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  {filtros.soloConStock
                    ? "No hay SKUs con stock con esos filtros."
                    : "No hay SKUs con esos filtros."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {vista.hayMas && (
        <p className="text-sm text-muted-foreground">
          Se muestran los primeros 200 SKUs. Busca por nombre o código para ver los demás.
        </p>
      )}
    </div>
  );
}
