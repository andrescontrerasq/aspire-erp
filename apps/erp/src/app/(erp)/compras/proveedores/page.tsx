import { listarProveedores, puedeEnAlgunLocal } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Proveedores" };

const esquemaFiltros = z.object({
  texto: z.string().trim().max(80).nullable().catch(null),
  estado: z.enum(["activos", "inactivos"]).nullable().catch("activos"),
});

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/** Sin tildes ni mayúsculas, para buscar «perú» con «peru». */
const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export default async function PaginaProveedores({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "proveedores.gestionar")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltros.parse({
    texto: valor(crudo.texto),
    estado: crudo.estado === undefined ? "activos" : valor(crudo.estado),
  });
  // Son pocos proveedores (decenas): se filtran aquí, sobre la lista completa.
  const buscado = filtros.texto ? normalizar(filtros.texto) : null;
  const proveedores = (await listarProveedores(actor)).filter(
    (p) =>
      (filtros.estado === null || p.activo === (filtros.estado === "activos")) &&
      (buscado === null ||
        p.ruc.includes(buscado) ||
        normalizar(p.razonSocial).includes(buscado) ||
        normalizar(p.contacto ?? "").includes(buscado)),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Proveedores</h1>
        <Link href="/compras/proveedores/nuevo" className={variantesBoton()}>
          Nuevo proveedor
        </Link>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Buscar</span>
          <Input
            name="texto"
            defaultValue={filtros.texto ?? ""}
            placeholder="RUC, razón social o contacto"
            className="w-72 max-w-full"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-36">
            <option value="activos">Activos</option>
            <option value="inactivos">Inactivos</option>
            <option value="">Todos</option>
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
              <th className="px-4 py-3 font-semibold">RUC</th>
              <th className="px-4 py-3 font-semibold">Razón social</th>
              <th className="px-4 py-3 font-semibold">Contacto</th>
              <th className="px-4 py-3 font-semibold">Teléfono</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {proveedores.map((p) => (
              <tr key={p.id} className="border-b last:border-0" data-testid={`proveedor-${p.ruc}`}>
                <td className="px-4 py-3 font-medium tabular-nums">
                  <Link
                    href={`/compras/proveedores/${p.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {p.ruc}
                  </Link>
                </td>
                <td className="px-4 py-3">{p.razonSocial}</td>
                <td className="px-4 py-3">{p.contacto ?? "—"}</td>
                <td className="px-4 py-3 whitespace-nowrap">{p.telefono ?? "—"}</td>
                <td className="px-4 py-3">{p.activo ? "Activo" : "Inactivo"}</td>
              </tr>
            ))}
            {proveedores.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  {filtros.texto || filtros.estado !== "activos"
                    ? "Ningún proveedor coincide con la búsqueda."
                    : "Todavía no hay proveedores."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
