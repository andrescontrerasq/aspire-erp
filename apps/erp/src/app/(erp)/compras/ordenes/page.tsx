import {
  esquemaFiltrosOrdenes,
  listarOrdenes,
  listarProveedores,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, NOMBRE_ESTADO_ORDEN } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Órdenes de compra" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

export default async function PaginaOrdenes({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const crudo = await searchParams;
  const filtros = esquemaFiltrosOrdenes.parse({
    estado: valor(crudo.estado),
    proveedorId: valor(crudo.proveedorId),
  });
  const gestiona = puedeEnAlgunLocal(actor, "compras.gestionar");
  // Listar proveedores pide `proveedores.gestionar`: el contador y el gerente filtran por estado.
  const [ordenes, proveedores] = await Promise.all([
    listarOrdenes(actor, filtros),
    puedeEnAlgunLocal(actor, "proveedores.gestionar") ? listarProveedores(actor) : [],
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Órdenes de compra</h1>
        {gestiona && (
          <Link href="/compras/ordenes/nueva" className={variantesBoton()}>
            Nueva orden
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-44">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_ESTADO_ORDEN).map(([estado, nombre]) => (
              <option key={estado} value={estado}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        {proveedores.length > 0 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Proveedor</span>
            <Selector
              name="proveedorId"
              defaultValue={filtros.proveedorId ?? ""}
              className="w-72 max-w-full"
            >
              <option value="">Todos</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.razonSocial}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Número</th>
              <th className="px-4 py-3 font-semibold">Fecha</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Se recibe en</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {ordenes.map((o) => (
              <tr key={o.id} className="border-b last:border-0" data-testid={`orden-${o.numero}`}>
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/compras/ordenes/${o.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {o.numero}
                  </Link>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{formatoFecha(o.fecha)}</td>
                <td className="px-4 py-3">{o.proveedor}</td>
                <td className="px-4 py-3">{o.local}</td>
                <td className="px-4 py-3 whitespace-nowrap">{NOMBRE_ESTADO_ORDEN[o.estado]}</td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(o.total)}
                </td>
              </tr>
            ))}
            {ordenes.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No hay órdenes con estos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {ordenes.length === 200 && (
        <p className="text-xs text-muted-foreground">
          Se muestran las 200 más recientes. Filtra por estado o proveedor para ver otras.
        </p>
      )}
    </div>
  );
}
