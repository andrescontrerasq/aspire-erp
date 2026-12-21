import {
  esquemaFiltrosImportaciones,
  listarImportaciones,
  puedeEnAlgunLocal,
  reporteImportaciones,
  type EstadoImportacion,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, formatoFechaHora, NOMBRE_ESTADO_IMPORTACION } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Importaciones" };

const ESTADOS: EstadoImportacion[] = [
  "borrador",
  "por_liberar",
  "emitida",
  "recibida_parcial",
  "recibida",
  "liquidada",
  "rechazada",
  "anulada",
];

export default async function PaginaImportaciones({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const consulta = await searchParams;
  const { estado } = esquemaFiltrosImportaciones.parse({
    estado: typeof consulta.estado === "string" ? consulta.estado : null,
  });
  const gestiona = puedeEnAlgunLocal(actor, "importaciones.gestionar");
  const verCostos = puedeEnAlgunLocal(actor, "costos.ver");
  const [expedientes, reporte] = await Promise.all([
    listarImportaciones(actor, { estado }),
    // «Por liquidar» muestra el costo provisional de lo recibido: solo con `costos.ver`.
    verCostos ? reporteImportaciones(actor) : null,
  ]);
  const porLiquidar = reporte?.porLiquidar ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Importaciones</h1>
        {gestiona && (
          <div className="flex flex-wrap gap-2">
            <Link href="/compras/importaciones/nueva" className={variantesBoton()}>
              Nuevo expediente
            </Link>
            <Link
              href="/compras/importaciones/proveedores"
              className={variantesBoton({ variant: "outline" })}
            >
              Proveedores del exterior
            </Link>
          </div>
        )}
      </div>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Cada importación es un expediente: la factura comercial, la DUA, los gastos y lo que se
        recibe. Mientras no se liquide, el costo de lo recibido es provisional.
      </p>

      {porLiquidar.length > 0 && (
        <section
          className="space-y-3 rounded-xl border bg-card p-4"
          aria-label="Por liquidar"
          data-testid="por-liquidar"
        >
          <h2 className="font-display text-lg font-bold text-aspire-azul">Por liquidar</h2>
          <ul className="divide-y text-sm">
            {porLiquidar.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
                data-testid={`por-liquidar-${p.numero}`}
              >
                <span>
                  <Link
                    href={`/compras/importaciones/${p.id}`}
                    className="font-medium text-aspire-indigo hover:underline"
                  >
                    {p.numero}
                  </Link>{" "}
                  · {p.proveedor} · última recepción {formatoFechaHora(p.ultimaRecepcion)}
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-xs font-semibold",
                    p.aviso ? "bg-destructive/10 text-destructive" : "bg-secondary",
                  )}
                >
                  {p.dias} {p.dias === 1 ? "día" : "días"} con costo provisional
                  {p.aviso && " · liquídalo"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <nav aria-label="Filtrar por estado" className="flex flex-wrap gap-2 text-sm">
        <Link
          href="/compras/importaciones"
          aria-current={estado === null ? "page" : undefined}
          className={cn(
            "rounded-full border px-3 py-1",
            estado === null && "bg-secondary font-semibold text-aspire-azul",
          )}
        >
          Todos
        </Link>
        {ESTADOS.map((e) => (
          <Link
            key={e}
            href={`/compras/importaciones?estado=${e}`}
            aria-current={estado === e ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1",
              estado === e && "bg-secondary font-semibold text-aspire-azul",
            )}
          >
            {NOMBRE_ESTADO_IMPORTACION[e]}
          </Link>
        ))}
      </nav>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Expediente</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Moneda</th>
              <th className="px-4 py-3 font-semibold">Pedido</th>
              <th className="px-4 py-3 font-semibold">Llegada</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 text-right font-semibold">FOB en soles</th>
            </tr>
          </thead>
          <tbody>
            {expedientes.map((e) => (
              <tr
                key={e.id}
                className="border-b last:border-0"
                data-testid={`importacion-${e.numero}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/compras/importaciones/${e.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {e.numero}
                  </Link>
                </td>
                <td className="px-4 py-3">
                  {e.proveedor}
                  {e.pais && <span className="text-muted-foreground"> · {e.pais}</span>}
                </td>
                <td className="px-4 py-3">{e.moneda}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatoFecha(e.fechaPedido)}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {e.fechaLlegada ? formatoFecha(e.fechaLlegada) : "—"}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {NOMBRE_ESTADO_IMPORTACION[e.estado]}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {e.montoLiberacion ? formatoSoles(e.montoLiberacion) : "—"}
                </td>
              </tr>
            ))}
            {expedientes.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No hay expedientes{estado ? " en este estado" : ""}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
