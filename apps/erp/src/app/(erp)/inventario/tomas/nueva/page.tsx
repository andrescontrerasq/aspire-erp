import {
  almacenesParaAjustar,
  listarCategorias,
  listarMarcas,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { nombreAlmacen } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAbrirToma } from "../acciones";

export const metadata: Metadata = { title: "Abrir toma" };

export default async function PaginaNuevaToma() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "inventario.ajustar")) return <SinPermiso />;
  const [almacenes, categorias, marcas] = await Promise.all([
    almacenesParaAjustar(actor),
    listarCategorias(actor),
    listarMarcas(actor),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/inventario/tomas" className="hover:underline">
            Tomas de inventario
          </Link>{" "}
          / Abrir
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Abrir toma</h1>
      </div>

      <FormularioAccion
        accion={accionAbrirToma}
        boton="Abrir toma"
        className="grid max-w-2xl gap-5"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Almacén</span>
            <Selector name="almacenId" aria-label="Almacén" defaultValue={almacenes[0]?.id}>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {nombreAlmacen(a)}
                </option>
              ))}
            </Selector>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Tipo</span>
            <Selector name="tipo" aria-label="Tipo" defaultValue="completa">
              <option value="completa">Completa (con la tienda cerrada)</option>
              <option value="ciclica">Cíclica (una parte del catálogo)</option>
              <option value="inicial">Inicial (primera vez en este almacén)</option>
            </Selector>
          </label>
        </div>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Zonas</span>
          <textarea
            name="zonas"
            rows={4}
            defaultValue={"Vitrina\nPared\nTrastienda"}
            className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <span className="text-muted-foreground">
            Una por línea. Cada zona la cuenta una persona.
          </span>
        </label>

        <fieldset className="space-y-3 rounded-xl border bg-card p-4">
          <legend className="px-1 text-sm font-semibold">Alcance (solo en la cíclica)</legend>
          <p className="text-sm text-muted-foreground">
            Entra todo lo que sea de alguna de las categorías o marcas marcadas. Una categoría
            incluye sus subcategorías.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1 text-sm">
              <p className="font-semibold">Categorías</p>
              {categorias.flatMap((c) => [
                <label key={c.id} className="flex items-center gap-2 font-medium">
                  <input type="checkbox" name="categoriaIds" value={c.id} className="size-4" />
                  {c.nombre}
                </label>,
                ...c.hijas.map((h) => (
                  <label key={h.id} className="flex items-center gap-2 pl-6">
                    <input type="checkbox" name="categoriaIds" value={h.id} className="size-4" />
                    {h.nombre}
                  </label>
                )),
              ])}
            </div>
            <div className="space-y-1 text-sm">
              <p className="font-semibold">Marcas</p>
              {marcas.map((m) => (
                <label key={m.id} className="flex items-center gap-2">
                  <input type="checkbox" name="marcaIds" value={m.id} className="size-4" />
                  {m.nombre}
                </label>
              ))}
            </div>
          </div>
        </fieldset>
      </FormularioAccion>
    </div>
  );
}
