import { listarTomas, puedeEnAlgunLocal } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import {
  formatoFechaHora,
  NOMBRE_ESTADO_TOMA,
  NOMBRE_TIPO_TOMA,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Tomas de inventario" };

export default async function PaginaTomas() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "inventario.contar")) return <SinPermiso />;
  const tomas = await listarTomas(actor);
  const abre = puedeEnAlgunLocal(actor, "inventario.ajustar");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Tomas de inventario</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Conteo ciego por zonas: quien cuenta nunca ve el stock del sistema. Lo que no cuadra se
            recuenta.
          </p>
        </div>
        {abre && (
          <Link href="/inventario/tomas/nueva" className={variantesBoton()}>
            Abrir toma
          </Link>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Número</th>
              <th className="px-4 py-3 font-semibold">Almacén</th>
              <th className="px-4 py-3 font-semibold">Tipo</th>
              <th className="px-4 py-3 font-semibold">Abierta</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {tomas.map((t) => (
              <tr key={t.id} className="border-b last:border-0" data-testid={`toma-${t.numero}`}>
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/inventario/tomas/${t.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {t.numero}
                  </Link>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{nombreAlmacen(t.almacen)}</td>
                <td className="px-4 py-3">{NOMBRE_TIPO_TOMA[t.tipo]}</td>
                <td className="px-4 py-3">
                  {t.creadoPor}
                  <span className="block text-xs text-muted-foreground">
                    {formatoFechaHora(t.creadoEn)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 text-xs font-semibold",
                      t.estado === "abierta" || t.estado === "en_recuento"
                        ? "bg-aspire-lavanda text-aspire-azul"
                        : t.estado === "cerrada"
                          ? "bg-success text-success-foreground"
                          : "bg-secondary text-muted-foreground",
                    )}
                  >
                    {NOMBRE_ESTADO_TOMA[t.estado]}
                  </span>
                </td>
              </tr>
            ))}
            {tomas.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  Todavía no hay tomas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
