import {
  diasDeVigencia,
  listarCupones,
  puedeEnAlgunLocal,
  vigenciaCupon,
  ESTADOS_CUPON,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  alcanceCupon,
  canalesCupon,
  NOMBRE_ESTADO_CUPON,
  NOMBRE_TIPO_CUPON,
  NOMBRE_VIGENCIA_CUPON,
  textoVigencia,
  tonoEstado,
  valorCupon,
} from "./formato";

export const metadata: Metadata = { title: "Cupones" };

const esquemaFiltros = z.object({
  estado: z.enum(ESTADOS_CUPON).optional().catch(undefined),
  vigencia: z.enum(["vigente", "por_empezar", "vencido"]).optional().catch(undefined),
});

// Cupones (docs/modulos/cupones.md, sección 5): la lista para gestionarlos y para decidir qué
// cupón vende y a qué costo (usos y descuento consumido). `cupones.gestionar`: admin y gerente.
export default async function PaginaCupones({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "cupones.gestionar")) return <SinPermiso />;

  const f = esquemaFiltros.parse(await searchParams);
  const ahora = new Date();
  const cupones = (await listarCupones(actor, { estado: f.estado }, ahora))
    .map((c) => ({ ...c, vigencia: vigenciaCupon(c, ahora), dias: diasDeVigencia(c) }))
    .filter((c) => !f.vigencia || c.vigencia === f.vigencia);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Cupones</h1>
        <Link href="/ventas/cupones/nuevo" className={variantesBoton()}>
          Nuevo cupón
        </Link>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={f.estado ?? ""} className="w-40">
            <option value="">Todos</option>
            {ESTADOS_CUPON.map((e) => (
              <option key={e} value={e}>
                {NOMBRE_ESTADO_CUPON[e]}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Vigencia</span>
          <Selector name="vigencia" defaultValue={f.vigencia ?? ""} className="w-40">
            <option value="">Todas</option>
            {(["vigente", "por_empezar", "vencido"] as const).map((v) => (
              <option key={v} value={v}>
                {NOMBRE_VIGENCIA_CUPON[v]}
              </option>
            ))}
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="tabla-cupones">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Código</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 font-semibold">Tipo</th>
              <th className="px-4 py-3 text-right font-semibold">Valor</th>
              <th className="px-4 py-3 font-semibold">Alcance</th>
              <th className="px-4 py-3 font-semibold">Canales</th>
              <th className="px-4 py-3 font-semibold">Vigencia</th>
              <th className="px-4 py-3 text-right font-semibold">Usos</th>
              <th className="px-4 py-3 text-right font-semibold">Descuento consumido</th>
            </tr>
          </thead>
          <tbody>
            {cupones.map((c) => (
              <tr key={c.id} className="border-b last:border-0" data-testid={`cupon-${c.codigo}`}>
                <td className="px-4 py-3 font-medium">
                  <Link
                    href={`/ventas/cupones/${c.id}`}
                    className="font-mono text-aspire-indigo hover:underline"
                  >
                    {c.codigo}
                  </Link>
                  {c.descripcion && (
                    <span className="block max-w-56 truncate text-xs text-muted-foreground">
                      {c.descripcion}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={cn(
                      "inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
                      tonoEstado[c.estado],
                    )}
                    data-testid="estado-cupon"
                  >
                    {NOMBRE_ESTADO_CUPON[c.estado]}
                  </span>
                </td>
                <td className="px-4 py-3">{NOMBRE_TIPO_CUPON[c.tipo]}</td>
                <td className="px-4 py-3 text-right tabular-nums">{valorCupon(c.tipo, c.valor)}</td>
                <td className="px-4 py-3">{alcanceCupon(c.alcance, c.alcanceNombre)}</td>
                <td className="px-4 py-3">{canalesCupon(c)}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {textoVigencia(c.dias.desde, c.dias.hasta)}
                  {c.vigencia !== "vigente" && (
                    <span className="block text-xs text-muted-foreground">
                      {NOMBRE_VIGENCIA_CUPON[c.vigencia]}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums" data-testid="usos-cupon">
                  {c.usos} / {c.usosMaximos ?? "—"}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatoSoles(c.descuentoConsumido)}
                </td>
              </tr>
            ))}
            {cupones.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                  No hay cupones con esos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Usos: consumidos más reservados vigentes, de todos los canales. Descuento consumido: lo que
        costaron los usos ya cobrados, con IGV.
      </p>
    </div>
  );
}
