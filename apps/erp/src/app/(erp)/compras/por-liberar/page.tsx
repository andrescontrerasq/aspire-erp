import { listarPorLiberar, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Por liberar" };

export default async function PaginaPorLiberar() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.liberar")) return <SinPermiso />;
  const pendientes = await listarPorLiberar(actor);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Por liberar</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Las compras que esperan tu liberación. Abre cada una, revísala y libérala o recházala con un
        motivo. No aparecen las que creaste tú ni las que ya liberaste.
      </p>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Compra</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Se recibe en</th>
              <th className="px-4 py-3 font-semibold">Registrada por</th>
              <th className="px-4 py-3 font-semibold">Tu liberación</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {pendientes.map((c) => (
              <tr
                key={`${c.tipo}-${c.id}`}
                className="border-b last:border-0"
                data-testid={`por-liberar-${c.numero}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  {c.tipo === "orden" ? (
                    <Link
                      href={`/compras/ordenes/${c.id}`}
                      className="text-aspire-indigo hover:underline"
                    >
                      {c.numero}
                    </Link>
                  ) : (
                    // El detalle de la compra sin orden llega con las pantallas de recepciones.
                    c.numero
                  )}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {c.tipo === "orden" ? "Orden de compra" : "Compra sin orden"}
                  </span>
                </td>
                <td className="px-4 py-3">{c.proveedor}</td>
                <td className="px-4 py-3">{c.local}</td>
                <td className="px-4 py-3">{c.creadoPor}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {c.nivel} de {c.nivelesRequeridos}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(c.total)}
                </td>
              </tr>
            ))}
            {pendientes.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No tienes compras por liberar.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
