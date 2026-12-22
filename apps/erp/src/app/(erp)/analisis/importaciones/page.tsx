import { puedeEnAlgunLocal, reporteImportaciones } from "@aspire/core";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { formatoFecha, formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { formatoPct } from "../comunes";

export const metadata: Metadata = { title: "Análisis de importaciones" };

export default async function PaginaAnalisisImportaciones() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "costos.ver")) return <SinPermiso />;
  const r = await reporteImportaciones(actor);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Importaciones</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Qué cuesta de verdad traer cada producto: el costo puesto en el almacén frente al FOB,
        frente a la compra local y frente al precio de lista. Solo expedientes liquidados.
      </p>

      {r.porLiquidar.length > 0 && (
        <section className="space-y-2 rounded-xl border bg-card p-4" data-testid="por-liquidar">
          <h2 className="font-display text-lg font-bold text-aspire-azul">Por liquidar</h2>
          <ul className="divide-y text-sm">
            {r.porLiquidar.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  <Link
                    href={`/compras/importaciones/${p.id}`}
                    className="font-medium text-aspire-indigo hover:underline"
                  >
                    {p.numero}
                  </Link>{" "}
                  · {p.proveedor} · última recepción {formatoFechaHora(p.ultimaRecepcion)}
                </span>
                <span className={cn("font-semibold", p.aviso && "text-destructive")}>
                  {p.dias} días con costo provisional{p.aviso && " · pasó de 30 días"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-display text-lg font-bold text-aspire-azul">
          Por proveedor del exterior
        </h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">Proveedor</th>
                <th className="px-4 py-3 text-right font-semibold">Expedientes</th>
                <th className="px-4 py-3 text-right font-semibold">Factor de importación</th>
                <th className="px-4 py-3 text-right font-semibold">Días del pedido a la llegada</th>
              </tr>
            </thead>
            <tbody>
              {r.porProveedor.map((p) => (
                <tr key={p.proveedorId} className="border-b last:border-0">
                  <td className="px-4 py-3 font-medium">{p.proveedor}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{p.expedientes}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{p.factor}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {p.diasPedidoALlegada ?? "—"}
                  </td>
                </tr>
              ))}
              {r.porProveedor.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    Aún no hay expedientes liquidados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Expedientes liquidados</h2>
        {r.liquidados.map((x) => (
          <details
            key={x.id}
            className="rounded-xl border bg-card p-4"
            data-testid={`liquidado-${x.numero}`}
          >
            <summary className="cursor-pointer text-sm">
              <span className="font-semibold">{x.numero}</span> · {x.proveedor} · liquidado{" "}
              {formatoFechaHora(x.liquidadaEn)} · FOB {formatoSoles(x.fobSoles)} → costo{" "}
              {formatoSoles(x.costoFinal)} · factor {x.factor} · gastos{" "}
              {formatoPct(x.gastosSobreFob)} del FOB
            </summary>
            <p className="mt-2 text-xs text-muted-foreground">
              Pedido {formatoFecha(x.fechaPedido)}
              {x.fechaLlegada && ` · llegada ${formatoFecha(x.fechaLlegada)}`} ·{" "}
              <Link
                href={`/compras/importaciones/${x.id}`}
                className="text-aspire-indigo hover:underline"
              >
                ver expediente
              </Link>
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">SKU</th>
                    <th className="py-2 pr-3 text-right font-semibold">Costo unitario</th>
                    <th className="py-2 pr-3 text-right font-semibold">Factor</th>
                    <th className="py-2 pr-3 text-right font-semibold">Frente a la compra local</th>
                    <th className="py-2 pr-3 text-right font-semibold">
                      Margen al precio de lista
                    </th>
                    <th className="py-2 text-right font-semibold">Margen real desde la llegada</th>
                  </tr>
                </thead>
                <tbody>
                  {x.skus.map((s) => (
                    <tr key={s.skuId} className="border-b align-top last:border-0">
                      <td className="py-2 pr-3">
                        <span className="font-medium">{s.codigoSku}</span>
                        <span className="block text-xs text-muted-foreground">{s.producto}</span>
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoCosto(s.costoUnitario)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {s.factor}
                        <span className="block text-xs text-muted-foreground">
                          gastos {formatoPct(s.gastosSobreFob)}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {s.frenteALocal ? (
                          <>
                            {formatoCosto(s.frenteALocal.ahorro)} (
                            {formatoPct(s.frenteALocal.porcentaje)})
                            <span className="block text-xs text-muted-foreground">
                              contra{" "}
                              {s.frenteALocal.origen === "ultima_compra"
                                ? "la última compra local"
                                : "el precio del mayorista"}{" "}
                              {formatoCosto(s.frenteALocal.referencia)}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {s.margenLista
                          ? `${formatoCosto(s.margenLista.margen)} (${formatoPct(s.margenLista.porcentaje)})`
                          : "—"}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(s.margenReal.margen)}
                        <span className="block text-xs text-muted-foreground">
                          venta {formatoSoles(s.margenReal.ventaNeta)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
        {r.liquidados.length === 0 && (
          <p className="text-sm text-muted-foreground">Aún no hay expedientes liquidados.</p>
        )}
      </section>
    </div>
  );
}
