import {
  listarCategorias,
  listarMarcas,
  listarProductos,
  miniaturasDeProductos,
  permisosCatalogo,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Productos" };

const esquemaFiltros = z.object({
  texto: z.string().trim().max(80).nullable().catch(null),
  categoriaId: z.uuid().nullable().catch(null),
  marcaId: z.uuid().nullable().catch(null),
  estado: z.enum(["activos", "inactivos"]).nullable().catch("activos"),
  sinFoto: z.boolean().catch(false),
  enLiquidacion: z.boolean().catch(false),
});

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

export default async function PaginaProductos({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "catalogo.ver")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltros.parse({
    texto: valor(crudo.texto),
    categoriaId: valor(crudo.categoriaId),
    marcaId: valor(crudo.marcaId),
    estado: crudo.estado === undefined ? "activos" : valor(crudo.estado),
    sinFoto: valor(crudo.foto) === "sin",
    enLiquidacion: valor(crudo.liquidacion) === "si",
  });
  const [productos, categorias, marcas] = await Promise.all([
    listarProductos(actor, filtros),
    listarCategorias(actor),
    listarMarcas(actor),
  ]);
  const { gestiona } = permisosCatalogo(actor);
  const miniaturas = await miniaturasDeProductos(
    actor,
    productos.map((p) => p.id),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Productos</h1>
        {gestiona && (
          <div className="flex flex-wrap gap-2">
            <Link
              href="/catalogo/productos/importar"
              className={variantesBoton({ variant: "outline" })}
            >
              Importar desde Excel
            </Link>
            <Link href="/catalogo/productos/nuevo" className={variantesBoton()}>
              Nuevo producto
            </Link>
          </div>
        )}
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
                  {"  "}
                  {h.nombre}
                </option>
              )),
            ])}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Marca</span>
          <Selector name="marcaId" defaultValue={filtros.marcaId ?? ""} className="w-40">
            <option value="">Todas</option>
            {marcas.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-36">
            <option value="activos">Activos</option>
            <option value="inactivos">Inactivos</option>
            <option value="">Todos</option>
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Fotos</span>
          <Selector name="foto" defaultValue={filtros.sinFoto ? "sin" : ""} className="w-36">
            <option value="">Todas</option>
            <option value="sin">Sin foto</option>
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Liquidación</span>
          <Selector
            name="liquidacion"
            defaultValue={filtros.enLiquidacion ? "si" : ""}
            className="w-40"
          >
            <option value="">Todos</option>
            <option value="si">En liquidación</option>
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="w-14 px-4 py-3 font-semibold">
                <span className="sr-only">Foto</span>
              </th>
              <th className="px-4 py-3 font-semibold">Código</th>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 font-semibold">Categoría</th>
              <th className="px-4 py-3 font-semibold">Marca</th>
              <th className="px-4 py-3 text-right font-semibold">SKUs</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {productos.map((p) => (
              <tr
                key={p.id}
                className="border-b last:border-0"
                data-testid={`producto-${p.codigo}`}
              >
                <td className="px-4 py-2">
                  {miniaturas.has(p.id) ? (
                    // `<img>` y no `next/image`: la ruta pide sesión (ver productos/[id]/fotos.tsx).
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/catalogo/fotos/${miniaturas.get(p.id) ?? ""}?miniatura=1`}
                      alt={`Foto de ${p.nombre}`}
                      width={40}
                      height={40}
                      loading="lazy"
                      className="size-10 rounded bg-secondary object-contain"
                    />
                  ) : (
                    <span
                      className="flex size-10 items-center justify-center rounded border border-dashed text-[10px] text-muted-foreground"
                      title="Sin foto"
                    >
                      —
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 font-medium">
                  <Link
                    href={`/catalogo/productos/${p.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {p.codigo}
                  </Link>
                </td>
                <td className="px-4 py-3">{p.nombre}</td>
                <td className="px-4 py-3">{p.categoria}</td>
                <td className="px-4 py-3">{p.marca ?? "—"}</td>
                <td className="px-4 py-3 text-right">{p.skus}</td>
                <td className="px-4 py-3">
                  <span className="flex flex-wrap items-center gap-2">
                    {p.activo ? "Activo" : "Inactivo"}
                    {p.publicadoWeb && (
                      <span
                        className="rounded bg-aspire-lavanda px-1.5 py-0.5 text-xs font-semibold text-aspire-azul"
                        title="Publicado en la tienda web"
                        data-testid="insignia-web"
                      >
                        Web
                      </span>
                    )}
                    {p.enLiquidacion && (
                      <span
                        className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-900"
                        title="En liquidación: ningún cupón le aplica"
                        data-testid="insignia-liquidacion"
                      >
                        Liquidación
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
            {productos.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No hay productos con esos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
