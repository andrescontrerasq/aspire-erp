import { listarListas, listarProductos, puedeEnAlgunLocal } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { SelectorLista, elegirLista } from "./selector-lista";

export const metadata: Metadata = { title: "Precios" };

function uno(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function PaginaPrecios({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "precios.gestionar")) return <SinPermiso />;

  const crudo = await searchParams;
  const listas = await listarListas(actor);
  const lista = elegirLista(listas, uno(crudo.lista));
  const texto = uno(crudo.texto)?.trim().slice(0, 80) ?? "";
  const productos = await listarProductos(actor, { texto: texto || null, estado: "activos" });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Precios</h1>
        <div className="flex gap-2">
          <Link href="/catalogo/listas" className={variantesBoton({ variant: "outline" })}>
            Listas de precio
          </Link>
          <Link href="/catalogo/precios/masivo" className={variantesBoton({ variant: "outline" })}>
            Cambio masivo
          </Link>
        </div>
      </div>

      <SelectorLista listas={listas} actual={lista.id} />

      <form className="flex flex-wrap items-end gap-3" aria-label="Buscar producto">
        <input type="hidden" name="lista" value={lista.id} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Producto</span>
          <Input
            name="texto"
            defaultValue={texto}
            placeholder="Nombre, código o código de barras"
            className="w-72"
          />
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Código</th>
              <th className="px-4 py-3 font-semibold">Producto</th>
              <th className="px-4 py-3 font-semibold">Categoría</th>
              <th className="px-4 py-3 text-right font-semibold">SKUs</th>
            </tr>
          </thead>
          <tbody>
            {productos.map((p) => (
              <tr key={p.id} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium">
                  <Link
                    href={`/catalogo/precios/${p.id}?lista=${lista.id}`}
                    className="text-aspire-indigo hover:underline"
                    data-testid={`precios-${p.codigo}`}
                  >
                    {p.codigo}
                  </Link>
                </td>
                <td className="px-4 py-3">{p.nombre}</td>
                <td className="px-4 py-3">{p.categoria}</td>
                <td className="px-4 py-3 text-right">{p.skus}</td>
              </tr>
            ))}
            {productos.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                  No hay productos con esa búsqueda.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
