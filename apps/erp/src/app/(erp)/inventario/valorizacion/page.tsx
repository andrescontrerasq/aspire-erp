import {
  esquemaFiltrosValorizacion,
  listarAlmacenes,
  puedeEnAlgunLocal,
  valorizacionInventario,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima, nombreAlmacen } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Valorización" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

export default async function PaginaValorizacion({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "costos.ver")) return <SinPermiso />;

  const crudo = await searchParams;
  const hoy = hoyLima();
  // Sin almacén elegido, el detalle es el de la tienda activa (pos.md, revisión, punto 29).
  const { activa } = await tiendaActiva(actor);
  const almacenActivo =
    crudo.almacenId === undefined && activa
      ? (await listarAlmacenes(actor)).find((a) => a.tipo === "normal" && a.localId === activa.id)
      : undefined;
  const filtros = esquemaFiltrosValorizacion.parse({
    fecha: valor(crudo.fecha),
    almacenId: valor(crudo.almacenId) ?? almacenActivo?.id ?? null,
  });
  // Una fecha futura es lo mismo que hoy.
  const fecha = filtros.fecha && filtros.fecha < hoy ? filtros.fecha : null;
  const vista = await valorizacionInventario(actor, { ...filtros, fecha });
  const enDetalle = vista.almacenes.find((a) => a.almacenId === vista.detalle?.almacenId);
  // Sin almacén se manda `almacenId=` vacío: «todos», no la tienda activa.
  const consulta = (almacenId?: string) =>
    `/inventario/valorizacion?${new URLSearchParams({
      ...(fecha ? { fecha } : {}),
      almacenId: almacenId ?? "",
    }).toString()}`;
  const estimados = vista.detalle?.filas.filter((f) => f.costoEstimado).length ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Valorización</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Stock × costo promedio, sin IGV, al cierre del {formatoFecha(fecha ?? hoy)}
          {fecha ? "" : " (ahora)"}.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <input type="hidden" name="almacenId" value={filtros.almacenId ?? ""} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Fecha</span>
          <Input type="date" name="fecha" defaultValue={fecha ?? hoy} max={hoy} className="w-40" />
        </label>
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Almacén</th>
              <th className="px-4 py-3 text-right font-semibold">SKUs con stock</th>
              <th className="px-4 py-3 text-right font-semibold">Unidades</th>
              <th className="px-4 py-3 text-right font-semibold">Valor</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {vista.almacenes
              .filter((a) => a.skus > 0)
              .map((a) => (
                <tr
                  key={a.almacenId}
                  className="border-b"
                  data-testid={`valorizacion-${a.local ?? "TRANSITO"}`}
                >
                  <td className="px-4 py-3 font-medium">{nombreAlmacen(a)}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{a.skus}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                    {a.unidades}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums">
                    {formatoSoles(a.valor)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {a.skus > 0 && (
                      <Link
                        href={consulta(a.almacenId)}
                        className="text-aspire-indigo hover:underline"
                        aria-label={`Ver detalle de ${nombreAlmacen(a)}`}
                      >
                        Ver detalle
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            <tr className="bg-secondary/50 font-semibold" data-testid="valorizacion-total">
              <td className="px-4 py-3">Total</td>
              <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                {vista.total.skus}
              </td>
              <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                {vista.total.unidades}
              </td>
              <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                {formatoSoles(vista.total.valor)}
              </td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      {vista.detalle && enDetalle && (
        <section className="space-y-3" aria-labelledby="titulo-detalle">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="titulo-detalle" className="font-display text-lg font-bold text-aspire-azul">
              Detalle de {nombreAlmacen(enDetalle)}
            </h2>
            <Link href={consulta()} className="text-sm text-aspire-indigo hover:underline">
              Cerrar detalle
            </Link>
          </div>
          {estimados > 0 && (
            <p className="text-sm text-muted-foreground">
              {estimados === 1 ? "1 SKU entró" : `${estimados} SKUs entraron`} con costo estimado en
              el inventario inicial: su valor es aproximado hasta que se diluya con las compras.
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">SKU</th>
                  <th className="px-4 py-3 font-semibold">Producto</th>
                  <th className="px-4 py-3 font-semibold">Talla</th>
                  <th className="px-4 py-3 font-semibold">Color</th>
                  <th className="px-4 py-3 text-right font-semibold">Unidades</th>
                  <th className="px-4 py-3 text-right font-semibold">Costo promedio</th>
                  <th className="px-4 py-3 text-right font-semibold">Valor</th>
                </tr>
              </thead>
              <tbody>
                {vista.detalle.filas.map((f) => (
                  <tr
                    key={f.skuId}
                    className="border-b last:border-0"
                    data-testid={`detalle-${f.codigoSku}`}
                  >
                    <td className="px-4 py-3 font-medium">
                      <Link
                        href={`/inventario/kardex?skuId=${f.skuId}&almacenId=${vista.detalle?.almacenId ?? ""}`}
                        className="text-aspire-indigo hover:underline"
                      >
                        {f.codigoSku}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{f.producto}</td>
                    <td className="px-4 py-3">{f.talla ?? "—"}</td>
                    <td className="px-4 py-3">{f.color ?? "—"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {f.cantidad}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {formatoCosto(f.costoPromedio)}
                      {f.costoEstimado && (
                        <span className="ml-2 rounded bg-aspire-lavanda px-1.5 py-0.5 text-xs font-medium text-aspire-azul">
                          Estimado
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums">
                      {formatoSoles(f.valor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
