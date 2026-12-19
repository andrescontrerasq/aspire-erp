import {
  type AlmacenVista,
  consultarStock,
  esquemaFiltrosStock,
  type FilaStock,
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

interface GrupoProducto {
  productoId: string;
  producto: string;
  filas: FilaStock[];
}

/** Las filas vienen ordenadas por producto: se agrupan sin cambiar el orden. */
function agruparPorProducto(filas: readonly FilaStock[]): GrupoProducto[] {
  const grupos: GrupoProducto[] = [];
  const porId = new Map<string, GrupoProducto>();
  for (const f of filas) {
    let g = porId.get(f.productoId);
    if (!g) {
      g = { productoId: f.productoId, producto: f.producto, filas: [] };
      porId.set(f.productoId, g);
      grupos.push(g);
    }
    g.filas.push(f);
  }
  return grupos;
}

function sumaEn(filas: readonly FilaStock[], almacenId: string): number {
  return filas.reduce((n, f) => n + (f.cantidades[almacenId] ?? 0), 0);
}

/** «Tienda 1» en vez de «TDA1»; el de tránsito, «En tránsito». */
function nombreAlmacen(a: AlmacenVista): string {
  if (a.tipo === "transito") return "En tránsito";
  return a.localNombre ?? a.local ?? a.nombre;
}

/** Valores en el orden en que aparecen (las tallas ya vienen en su orden del catálogo). */
function unicos(valores: readonly string[]): string[] {
  return [...new Set(valores)];
}

function TarjetaProducto({
  grupo,
  propio,
  almacenes,
  bajoMinimo,
}: {
  grupo: GrupoProducto;
  propio: AlmacenVista | null;
  almacenes: readonly AlmacenVista[];
  bajoMinimo: ReadonlySet<string>;
}) {
  const SIN = "Única";
  const tallas = unicos(grupo.filas.map((f) => f.talla ?? SIN));
  const colores = unicos(grupo.filas.map((f) => f.color ?? SIN));
  const celda = new Map(grupo.filas.map((f) => [`${f.color ?? SIN}|${f.talla ?? SIN}`, f]));
  const cantidadDe = (f: FilaStock) => (propio ? (f.cantidades[propio.id] ?? 0) : f.total);
  const otros = almacenes
    .filter((a) => a.id !== propio?.id)
    .map((a) => ({ almacen: a, cantidad: sumaEn(grupo.filas, a.id) }))
    .filter((o) => o.cantidad > 0);
  const totalPropio = grupo.filas.reduce((n, f) => n + cantidadDe(f), 0);
  const hayBajo =
    propio !== null && grupo.filas.some((f) => bajoMinimo.has(`${propio.id}:${f.skuId}`));

  return (
    <section
      aria-label={grupo.producto}
      className="rounded-xl border bg-card p-4"
      data-testid={`tarjeta-stock-${grupo.productoId}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold text-aspire-azul">{grupo.producto}</h2>
        <p className="shrink-0 text-sm tabular-nums">
          <span className="font-bold">{totalPropio}</span>{" "}
          <span className="text-muted-foreground">
            {propio ? `en ${nombreAlmacen(propio)}` : "en total"}
          </span>
        </p>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground">
              <th className="py-1 pr-2 text-left font-medium">
                <span className="sr-only">Color</span>
              </th>
              {tallas.map((t) => (
                <th key={t} scope="col" className="min-w-10 px-1 py-1 text-center font-semibold">
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {colores.map((c) => (
              <tr key={c} className="border-t">
                <th scope="row" className="py-2 pr-2 text-left font-medium">
                  {c}
                </th>
                {tallas.map((t) => {
                  const f = celda.get(`${c}|${t}`);
                  if (!f) {
                    return (
                      <td key={t} className="px-1 py-2 text-center text-muted-foreground/50">
                        ·
                      </td>
                    );
                  }
                  const cantidad = cantidadDe(f);
                  const bajo = propio !== null && bajoMinimo.has(`${propio.id}:${f.skuId}`);
                  const contenido = (
                    <span
                      className={
                        bajo
                          ? "font-bold text-destructive"
                          : cantidad > 0
                            ? "font-bold"
                            : "text-muted-foreground"
                      }
                    >
                      {cantidad > 0 ? cantidad : "0"}
                    </span>
                  );
                  return (
                    <td key={t} className="px-1 py-2 text-center tabular-nums">
                      {propio ? (
                        <Link
                          href={`/inventario/kardex?skuId=${f.skuId}&almacenId=${propio.id}`}
                          aria-label={`${grupo.producto} ${t} ${c}: ${cantidad} en ${nombreAlmacen(propio)}${bajo ? ", bajo mínimo" : ""}`}
                          className="inline-block min-w-8 rounded-md py-1 hover:bg-secondary"
                        >
                          {contenido}
                        </Link>
                      ) : (
                        contenido
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hayBajo && <p className="mt-2 text-xs text-destructive">En rojo: bajo el mínimo.</p>}
      {otros.length > 0 && (
        <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">
          {propio ? "En otros: " : "Por almacén: "}
          {otros.map((o, i) => (
            <span key={o.almacen.id}>
              {i > 0 && " · "}
              {nombreAlmacen(o.almacen)} <span className="font-semibold">{o.cantidad}</span>
            </span>
          ))}
        </p>
      )}
    </section>
  );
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
  const grupos = agruparPorProducto(vista.filas);
  const sinResultados = filtros.soloConStock
    ? "No hay SKUs con stock con esos filtros."
    : "No hay SKUs con esos filtros.";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Stock</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Unidades por almacén y en tránsito. Toca una cantidad para ver su kardex.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex w-full flex-col gap-1 text-sm sm:w-auto">
          <span className="font-semibold">Buscar</span>
          <Input
            name="texto"
            defaultValue={filtros.texto ?? ""}
            placeholder="Nombre, código o código de barras"
            className="w-full sm:w-72"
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

      {vista.filas.length === 0 && (
        <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          {sinResultados}
        </p>
      )}

      {/* Escritorio: una fila por SKU, agrupadas bajo su producto (diseño D3). */}
      <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">SKU</th>
              <th className="px-4 py-3 font-semibold">Talla</th>
              <th className="px-4 py-3 font-semibold">Color</th>
              {almacenes.map((a) => (
                <th
                  key={a.id}
                  className="px-4 py-3 text-right font-semibold"
                  title={a.local ? `${a.local} · ${a.nombre}` : a.nombre}
                  scope="col"
                >
                  {nombreAlmacen(a)}
                </th>
              ))}
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          {grupos.map((g) => (
            <tbody key={g.productoId} className="border-b last:border-0">
              <tr className="bg-secondary/60" data-testid={`stock-producto-${g.productoId}`}>
                <th
                  scope="rowgroup"
                  colSpan={3}
                  className="px-4 py-2 text-left font-semibold text-aspire-azul"
                >
                  {g.producto}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {g.filas.length === 1 ? "1 SKU" : `${g.filas.length} SKUs`}
                  </span>
                </th>
                {almacenes.map((a) => (
                  <td
                    key={a.id}
                    className="px-4 py-2 text-right text-xs font-semibold tabular-nums text-muted-foreground"
                  >
                    {sumaEn(g.filas, a.id) || "—"}
                  </td>
                ))}
                <td className="px-4 py-2 text-right text-xs font-semibold tabular-nums text-muted-foreground">
                  {g.filas.reduce((n, f) => n + f.total, 0)}
                </td>
              </tr>
              {g.filas.map((f) => (
                <tr
                  key={f.skuId}
                  className="border-t border-border/60"
                  data-testid={`stock-${f.codigoSku}`}
                >
                  <td className="whitespace-nowrap py-3 pr-4 pl-8 font-medium">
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
                  <td className="px-4 py-3">{f.talla ?? "—"}</td>
                  <td className="px-4 py-3">{f.color ?? "—"}</td>
                  {almacenes.map((a) => {
                    const cantidad = f.cantidades[a.id] ?? 0;
                    const codigo = a.tipo === "transito" ? "En tránsito" : (a.local ?? a.nombre);
                    return (
                      <td
                        key={a.id}
                        className="px-4 py-3 text-right tabular-nums"
                        data-testid={`stock-${f.codigoSku}-${a.local ?? "TRANSITO"}`}
                      >
                        <Link
                          href={`/inventario/kardex?skuId=${f.skuId}&almacenId=${a.id}`}
                          aria-label={`Kardex de ${f.codigoSku} en ${codigo}: ${cantidad}`}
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
            </tbody>
          ))}
        </table>
      </div>

      {/*
        Celular: una tarjeta por producto con la grilla talla × color del almacén propio (o el
        total si no tiene tienda), y debajo cuánto hay en los demás (diseño D3). Las cantidades
        abren el kardex, como en escritorio.
      */}
      <div className="space-y-3 md:hidden">
        {grupos.map((g) => (
          <TarjetaProducto
            key={g.productoId}
            grupo={g}
            propio={propio ?? null}
            almacenes={almacenes}
            bajoMinimo={bajoMinimo}
          />
        ))}
      </div>
      {vista.hayMas && (
        <p className="text-sm text-muted-foreground">
          Se muestran los primeros 200 SKUs. Busca por nombre o código para ver los demás.
        </p>
      )}
    </div>
  );
}
