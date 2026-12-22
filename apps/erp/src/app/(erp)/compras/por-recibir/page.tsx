import {
  listarImportacionesPorRecibir,
  listarOrdenesPorRecibir,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import {
  formatoFecha,
  NOMBRE_ESTADO_IMPORTACION,
  NOMBRE_ESTADO_ORDEN,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Por recibir" };

export default async function PaginaPorRecibir() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.recibir")) return <SinPermiso />;
  const [ordenes, importaciones] = await Promise.all([
    listarOrdenesPorRecibir(actor),
    listarImportacionesPorRecibir(actor),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Por recibir</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Las órdenes de compra y las importaciones liberadas que llegan a tu local. Cuando llegue la
        mercadería, abre su orden y registra lo que vino.
      </p>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Orden</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Se recibe en</th>
              <th className="px-4 py-3 font-semibold">Fecha</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {ordenes.map((o) => (
              <tr
                key={o.id}
                className="border-b last:border-0"
                data-testid={`por-recibir-${o.numero}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/compras/por-recibir/${o.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {o.numero}
                  </Link>
                </td>
                <td className="px-4 py-3">{o.proveedor}</td>
                <td className="px-4 py-3 whitespace-nowrap">{o.local}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatoFecha(o.fecha)}</td>
                <td className="px-4 py-3 whitespace-nowrap">{NOMBRE_ESTADO_ORDEN[o.estado]}</td>
              </tr>
            ))}
            {importaciones.map((x) => (
              <tr
                key={x.id}
                className="border-b last:border-0"
                data-testid={`por-recibir-${x.numero}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/compras/por-recibir/importacion/${x.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {x.numero}
                  </Link>
                  <span className="block text-xs font-normal text-muted-foreground">
                    Importación
                  </span>
                </td>
                <td className="px-4 py-3">{x.proveedor}</td>
                <td className="px-4 py-3 whitespace-nowrap">{x.almacen}</td>
                <td className="px-4 py-3 whitespace-nowrap">—</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {NOMBRE_ESTADO_IMPORTACION[x.estado]}
                </td>
              </tr>
            ))}
            {ordenes.length === 0 && importaciones.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  No hay órdenes por recibir.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
