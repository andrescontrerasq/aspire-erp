import {
  AGRUPACIONES_MARGEN,
  esquemaFiltrosMargen,
  puedeEnAlgunLocal,
  reporteMargen,
  variacionPorcentual,
} from "@aspire/core";
import { comparar, monto } from "@aspire/core/cliente";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima, NOMBRE_MOTIVO_DESCUENTO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  CampoFiltro,
  Cifra,
  consultaDe,
  Filtros,
  formatoDia,
  formatoPct,
  parametro,
  SelectorTienda,
  type ParametrosUrl,
} from "../comunes";

export const metadata: Metadata = { title: "Margen real" };

/** Hay ajuste por costeo de importación en la fila (IM-32). */
const hayAjuste = (v: string) => comparar(monto(v), monto("0")) !== 0;

const NOMBRE_AGRUPACION = {
  categoria: "Categoría",
  marca: "Marca",
  producto: "Producto",
  tienda: "Tienda",
} as const;

export default async function PaginaMargen({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.margen")) return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosMargen.parse({
    desde: parametro(p, "desde"),
    hasta: parametro(p, "hasta"),
    localId: parametro(p, "localId"),
    agrupar: parametro(p, "agrupar"),
  });
  const r = await reporteMargen(actor, filtros);
  const excel = `/analisis/margen/excel?${consultaDe({ ...filtros, desde: r.desde, hasta: r.hasta })}`;
  const variacion = variacionPorcentual(r.total.margen, r.totalAnterior.margen);
  const hoy = hoyLima();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Margen real</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Lo que de verdad se ganó del {formatoFecha(r.desde)} al {formatoFecha(r.hasta)}, sin IGV,
          después de descuentos y devoluciones. Una devolución resta en el día de su nota de
          crédito, al costo de la venta original. El envío va aparte.
        </p>
      </div>

      <Filtros excel={excel}>
        <CampoFiltro etiqueta="Desde">
          <Input type="date" name="desde" defaultValue={r.desde} max={hoy} className="w-40" />
        </CampoFiltro>
        <CampoFiltro etiqueta="Hasta">
          <Input type="date" name="hasta" defaultValue={r.hasta} max={hoy} className="w-40" />
        </CampoFiltro>
        <SelectorTienda locales={r.locales} valor={filtros.localId} />
        <CampoFiltro etiqueta="Ver por">
          <select
            name="agrupar"
            defaultValue={r.agrupar}
            className="h-10 rounded-md border bg-background px-3 text-sm"
          >
            {AGRUPACIONES_MARGEN.map((a) => (
              <option key={a} value={a}>
                {NOMBRE_AGRUPACION[a]}
              </option>
            ))}
          </select>
        </CampoFiltro>
      </Filtros>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Cifra
          titulo="Venta neta"
          valor={formatoSoles(r.total.ventaNeta)}
          nota={`${String(r.total.unidades)} unidades`}
          testId="margen-venta-neta"
        />
        <Cifra
          titulo="Margen"
          valor={formatoSoles(r.total.margen)}
          nota={
            <>
              {formatoPct(r.total.margenPct)} de la venta.{" "}
              {variacion === null
                ? `Sin comparación con el periodo anterior.`
                : `${variacion.startsWith("-") ? "" : "+"}${variacion} % frente al ${formatoFecha(r.anterior.desde)}–${formatoFecha(r.anterior.hasta)} (${formatoSoles(r.totalAnterior.margen)}).`}
            </>
          }
          testId="margen-total"
        />
        <Cifra
          titulo="Descuentos otorgados"
          valor={formatoSoles(r.total.descuento)}
          nota={`${formatoPct(r.total.descuentoPct)} del precio de lista.`}
        />
        <Cifra
          titulo="Ingreso por envío"
          valor={formatoSoles(r.total.ingresoEnvio)}
          nota="Fuera del margen de productos."
        />
      </div>
      {r.total.sinCosto.unidades !== 0 && (
        <p className="text-sm text-muted-foreground" data-testid="aviso-sin-costo">
          {r.total.sinCosto.unidades} unidades ({formatoSoles(r.total.sinCosto.ventaNeta)}) se
          vendieron con costo 0 (inventario inicial sin costo): quedan fuera del margen porque su
          costo no es confiable.
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="tabla-margen">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-3 font-semibold">{NOMBRE_AGRUPACION[r.agrupar]}</th>
              <th className="px-3 py-3 text-right font-semibold">Unidades</th>
              <th className="px-3 py-3 text-right font-semibold">Venta neta</th>
              <th className="px-3 py-3 text-right font-semibold">Costo</th>
              <th className="px-3 py-3 text-right font-semibold">Margen</th>
              <th className="px-3 py-3 text-right font-semibold">Margen %</th>
              <th className="px-3 py-3 text-right font-semibold">Descuento</th>
              <th className="px-3 py-3 text-right font-semibold">Desc. %</th>
            </tr>
          </thead>
          <tbody>
            {r.filas.map((f) => (
              <tr key={f.nombre} className="border-b last:border-0">
                <td className="px-3 py-2 font-medium">
                  {f.nombre}
                  {f.sinCosto.unidades !== 0 && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      + {f.sinCosto.unidades} u. sin costo ({formatoSoles(f.sinCosto.ventaNeta)})
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{f.unidades}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatoSoles(f.ventaNeta)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoSoles(f.costo)}
                  {hayAjuste(f.ajusteImportacion) && (
                    <span
                      className="block text-xs font-normal text-muted-foreground"
                      data-testid="ajuste-importacion"
                    >
                      incluye {formatoSoles(f.ajusteImportacion)} de ajuste por costeo de
                      importación
                    </span>
                  )}
                </td>
                <td
                  className={cn(
                    "px-3 py-2 text-right font-semibold tabular-nums",
                    f.margen.startsWith("-") && "text-destructive",
                  )}
                >
                  {formatoSoles(f.margen)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{formatoPct(f.margenPct)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatoSoles(f.descuento)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatoPct(f.descuentoPct)}</td>
              </tr>
            ))}
            {r.filas.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  No hay ventas en este periodo.
                </td>
              </tr>
            ) : (
              <tr className="bg-secondary/50 font-semibold" data-testid="margen-fila-total">
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.total.unidades}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoSoles(r.total.ventaNeta)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoSoles(r.total.costo)}
                  {hayAjuste(r.total.ajusteImportacion) && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      incluye {formatoSoles(r.total.ajusteImportacion)} de ajuste por costeo de
                      importación
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoSoles(r.total.margen)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoPct(r.total.margenPct)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoSoles(r.total.descuento)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatoPct(r.total.descuentoPct)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-1 font-display text-lg font-bold text-aspire-azul">
            Descuentos por quién vendió
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Sin IGV, como la venta. Incluye cupones y los aprobados por la encargada.
          </p>
          {r.descuentosPorPersona.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin descuentos en el periodo.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {r.descuentosPorPersona.map((d) => (
                  <tr key={d.nombre} className="border-b last:border-0">
                    <td className="py-1.5">{d.nombre}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatoSoles(d.descuento)}</td>
                    <td className="py-1.5 pl-3 text-right text-muted-foreground tabular-nums">
                      {formatoPct(d.descuentoPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-1 font-display text-lg font-bold text-aspire-azul">
            Ventas bajo costo
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">Aprobadas por un admin.</p>
          {r.bajoCosto.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ninguna en el periodo.</p>
          ) : (
            <table className="w-full text-sm" data-testid="tabla-bajo-costo">
              <tbody>
                {r.bajoCosto.map((b, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-1.5 pr-2">
                      {b.producto}
                      <span className="block text-xs text-muted-foreground">
                        {formatoDia(b.fecha)} · {b.local} · aprobó {b.autorizo}
                        {b.motivo
                          ? ` · ${(NOMBRE_MOTIVO_DESCUENTO as Record<string, string>)[b.motivo] ?? b.motivo}`
                          : ""}
                      </span>
                    </td>
                    <td className="py-1.5 text-right font-semibold text-destructive tabular-nums">
                      {formatoSoles(b.margen)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
