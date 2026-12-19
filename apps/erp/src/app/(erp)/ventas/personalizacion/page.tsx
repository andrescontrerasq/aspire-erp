import {
  esquemaFiltrosPersonalizacion,
  listarPedidosPersonalizacion,
  localesPersonalizacion,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, NOMBRE_ESTADO_PERSONALIZACION } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Personalización" };

const VISTAS = [
  ["abiertos", "Abiertos"],
  ["registrado", "Registrados"],
  ["en_taller", "En el taller"],
  ["listo", "Listos"],
  ["atrasados", "Atrasados"],
  ["por_recoger", "Por recoger (30+ días)"],
  ["entregado", "Entregados"],
  ["cancelado", "Cancelados"],
  ["abandonado", "No recogidos"],
] as const;

function valor(v: string | string[] | undefined): string | undefined {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : undefined;
}

// Bandeja de pedidos de personalización por tienda (personalizacion.md, sección 9). La autoriza
// `core`: ven los pedidos de su tienda quienes registran, gestionan o cancelan.
export default async function PaginaPersonalizacion({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const locales = localesPersonalizacion(actor);
  if (locales !== "todos" && locales.length === 0) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltrosPersonalizacion.safeParse({
    vista: valor(crudo.vista),
    buscar: valor(crudo.buscar),
  });
  const { vista, buscar } = filtros.success
    ? filtros.data
    : { vista: "abiertos" as const, buscar: undefined };
  const pedidos = await listarPedidosPersonalizacion(actor, { vista, buscar });
  const enlace = (v: string) =>
    `/ventas/personalizacion?vista=${v}${buscar ? `&buscar=${encodeURIComponent(buscar)}` : ""}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Personalización</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Pedidos de sublimado, nombre y número. Se registran y se entregan en la caja, con el
          adelanto y el saldo; aquí se siguen hasta que la clienta los recoge.
        </p>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label="Estados">
        {VISTAS.map(([clave, nombre]) => (
          <Link
            key={clave}
            href={enlace(clave)}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              clave === vista ? "border-aspire-azul bg-aspire-azul text-white" : "hover:bg-muted",
            )}
            aria-current={clave === vista ? "page" : undefined}
          >
            {nombre}
          </Link>
        ))}
      </nav>

      <form className="flex flex-wrap items-end gap-3" aria-label="Buscar">
        <input type="hidden" name="vista" value={vista} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Buscar</span>
          <Input
            name="buscar"
            defaultValue={buscar ?? ""}
            placeholder="PZ-000123, nombre o teléfono"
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
              <th className="px-4 py-3 font-semibold">Pedido</th>
              <th className="px-4 py-3 font-semibold">Clienta</th>
              <th className="px-4 py-3 font-semibold">Tienda</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 font-semibold">Prometido</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
              <th className="px-4 py-3 text-right font-semibold">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {pedidos.map((p) => (
              <tr key={p.id} className="border-b last:border-0" data-testid={`pz-${p.numero}`}>
                <td className="px-4 py-3 font-medium">
                  <Link
                    href={`/ventas/personalizacion/${p.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {p.numero}
                  </Link>
                </td>
                <td className="px-4 py-3">
                  {p.clienta}
                  {p.telefono && (
                    <span className="block text-xs text-muted-foreground">{p.telefono}</span>
                  )}
                </td>
                <td className="px-4 py-3">{p.local}</td>
                <td className="px-4 py-3">
                  {NOMBRE_ESTADO_PERSONALIZACION[p.estado]}
                  {p.atrasado && (
                    <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-800">
                      Atrasado
                    </span>
                  )}
                  {p.porRecoger && (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                      Avisar
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">{formatoFecha(p.fechaPrometida)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatoSoles(p.total)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatoSoles(p.saldo)}</td>
              </tr>
            ))}
            {pedidos.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No hay pedidos en esta vista.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
