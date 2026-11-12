import { esquemaFiltrosAjustes, listarAjustes, puedeEnAlgunLocal } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import {
  formatoFechaHora,
  NOMBRE_ESTADO_AJUSTE,
  NOMBRE_MOTIVO_AJUSTE,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Ajustes" };

const COLOR_ESTADO = {
  borrador: "bg-aspire-lavanda text-aspire-azul",
  aprobado: "bg-success text-success-foreground",
  rechazado: "bg-secondary text-muted-foreground",
} as const;

export default async function PaginaAjustes({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const ve =
    puedeEnAlgunLocal(actor, "inventario.ajustar") ||
    puedeEnAlgunLocal(actor, "inventario.aprobar_ajuste");
  if (!ve) return <SinPermiso />;

  const crudo = await searchParams;
  const estado = Array.isArray(crudo.estado) ? crudo.estado[0] : crudo.estado;
  // Sin parámetro: los pendientes. «todos» los muestra todos.
  const filtros = esquemaFiltrosAjustes.parse({
    estado: estado === undefined ? "borrador" : estado === "todos" ? null : estado,
    almacenId: null,
  });
  const ajustes = await listarAjustes(actor, filtros);
  const crea = puedeEnAlgunLocal(actor, "inventario.ajustar");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Ajustes</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Mermas, dañados, robos y correcciones. El stock cambia cuando otra persona aprueba el
            ajuste.
          </p>
        </div>
        {crea && (
          <Link href="/inventario/ajustes/nuevo" className={variantesBoton()}>
            Nuevo ajuste
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? "todos"} className="w-40">
            <option value="borrador">Pendientes</option>
            <option value="aprobado">Aprobados</option>
            <option value="rechazado">Rechazados</option>
            <option value="todos">Todos</option>
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Número</th>
              <th className="px-4 py-3 font-semibold">Almacén</th>
              <th className="px-4 py-3 font-semibold">Motivo</th>
              <th className="px-4 py-3 text-right font-semibold">SKUs</th>
              <th className="px-4 py-3 font-semibold">Creado</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {ajustes.map((a) => (
              <tr key={a.id} className="border-b last:border-0" data-testid={`ajuste-${a.numero}`}>
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/inventario/ajustes/${a.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {a.numero}
                  </Link>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{nombreAlmacen(a.almacen)}</td>
                <td className="px-4 py-3">{NOMBRE_MOTIVO_AJUSTE[a.motivo]}</td>
                <td className="px-4 py-3 text-right tabular-nums">{a.lineas}</td>
                <td className="px-4 py-3">
                  {a.creadoPor}
                  <span className="block text-xs text-muted-foreground">
                    {formatoFechaHora(a.creadoEn)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 text-xs font-semibold",
                      COLOR_ESTADO[a.estado],
                    )}
                  >
                    {NOMBRE_ESTADO_AJUSTE[a.estado]}
                  </span>
                  {a.puedeRevisar && (
                    <span className="ml-2 text-xs font-semibold text-aspire-indigo">
                      Te toca revisarlo
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {ajustes.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  {filtros.estado === "borrador"
                    ? "No hay ajustes pendientes."
                    : "No hay ajustes con ese filtro."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
