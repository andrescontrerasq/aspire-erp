import {
  esErrorDeNegocio,
  listarClientes,
  listarListasDeClientes,
  puedeEnAlgunLocal,
  type ListaClientes,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { NOMBRE_CANAL_CLIENTE, NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Clientes" };

const esquemaFiltros = z.object({
  documento: z.string().trim().max(15).optional().catch(undefined),
  nombre: z.string().trim().max(100).optional().catch(undefined),
  telefono: z.string().trim().max(30).optional().catch(undefined),
  lista: z.uuid().optional().catch(undefined),
  estado: z.enum(["activos", "inactivos", "todos"]).optional().catch(undefined),
  canal: z.enum(["caja", "pedido", "erp", "web", "sin_dato"]).optional().catch(undefined),
  pagina: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});

export default async function PaginaClientes({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "clientes.ver")) return <SinPermiso />;

  const f = esquemaFiltros.parse(await searchParams);
  const veContacto = puedeEnAlgunLocal(actor, "clientes.ver_contacto");
  const puedeCrear = puedeEnAlgunLocal(actor, "clientes.editar");

  const listasDePrecio = await listarListasDeClientes(actor);
  let lista: ListaClientes | null = null;
  let aviso: string | null = null;
  try {
    lista = await listarClientes(actor, {
      documento: f.documento,
      nombre: f.nombre,
      telefono: veContacto ? f.telefono : undefined,
      estado: f.estado ?? "activos",
      listaPrecioId: f.lista,
      canalOrigen: f.canal,
      pagina: f.pagina ?? 1,
    });
  } catch (error) {
    // «Escribe al menos 3 letras…»: se muestra sobre la tabla vacía, no como error de la página.
    if (!esErrorDeNegocio(error) || error.codigo !== "BUSQUEDA_MUY_CORTA") throw error;
    aviso = error.message;
  }

  const hrefPagina = (pagina: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, pagina }))
      if (v !== undefined && v !== "") q.set(k, String(v));
    return `/clientes?${q.toString()}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Clientes</h1>
        {puedeCrear && (
          <Link href="/clientes/nuevo" className={variantesBoton()}>
            Nuevo cliente
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Documento</span>
          <Input
            name="documento"
            defaultValue={f.documento ?? ""}
            className="w-40"
            placeholder="Desde 3 dígitos"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Nombre</span>
          <Input
            name="nombre"
            defaultValue={f.nombre ?? ""}
            className="w-52"
            placeholder="Desde 3 letras"
          />
        </label>
        {veContacto && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Teléfono</span>
            <Input
              name="telefono"
              defaultValue={f.telefono ?? ""}
              className="w-40"
              placeholder="Desde 6 dígitos"
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={f.estado ?? "activos"} className="w-36">
            <option value="activos">Activos</option>
            <option value="inactivos">Desactivados</option>
            <option value="todos">Todos</option>
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Lista de precios</span>
          <Selector name="lista" defaultValue={f.lista ?? ""} className="w-48">
            <option value="">Todas</option>
            {listasDePrecio.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nombre}
                {l.activo ? "" : " (desactivada)"}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Canal</span>
          <Selector name="canal" defaultValue={f.canal ?? ""} className="w-44">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_CANAL_CLIENTE).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      {aviso && (
        <p
          role="alert"
          data-testid="aviso-busqueda"
          className="text-sm font-semibold text-destructive"
        >
          {aviso}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="tabla-clientes">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Documento</th>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 font-semibold">Lista de precios</th>
              <th className="px-4 py-3 font-semibold">Canal</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {lista?.filas.map((c) => (
              <tr
                key={c.id}
                className="border-b last:border-0"
                data-testid={`fila-${c.numeroDocumento}`}
              >
                <td className="px-4 py-3">
                  {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[c.tipoDocumento]} {c.numeroDocumento}
                </td>
                <td className="px-4 py-3 font-medium">
                  <Link href={`/clientes/${c.id}`} className="text-aspire-indigo hover:underline">
                    {c.nombre}
                  </Link>
                </td>
                <td className="px-4 py-3">{c.listaNombre ?? "Base"}</td>
                <td className="px-4 py-3">{NOMBRE_CANAL_CLIENTE[c.canalOrigen]}</td>
                <td className="px-4 py-3">{c.activo ? "Activo" : "Desactivado"}</td>
              </tr>
            ))}
            {lista && lista.filas.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  No hay clientes con esos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {lista && (lista.pagina > 1 || lista.hayMas) && (
        <nav className="flex items-center gap-3 text-sm" aria-label="Páginas">
          {lista.pagina > 1 && (
            <Link
              href={hrefPagina(lista.pagina - 1)}
              className={variantesBoton({ variant: "outline", size: "sm" })}
            >
              ← Anterior
            </Link>
          )}
          <span className="text-muted-foreground">Página {lista.pagina}</span>
          {lista.hayMas && (
            <Link
              href={hrefPagina(lista.pagina + 1)}
              className={variantesBoton({ variant: "outline", size: "sm" })}
            >
              Siguiente →
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
