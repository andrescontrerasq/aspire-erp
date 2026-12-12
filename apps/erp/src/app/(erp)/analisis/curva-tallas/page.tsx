import {
  esquemaFiltrosCurva,
  MINIMO_UNIDADES_CURVA,
  puedeEnAlgunLocal,
  reporteCurvaTallas,
  type CurvaDeProducto,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  CampoFiltro,
  Cifra,
  consultaDe,
  Filtros,
  parametro,
  SelectorTienda,
  type ParametrosUrl,
} from "../comunes";

export const metadata: Metadata = { title: "Curva de tallas" };

const MAX_PRODUCTOS = 40;

export default async function PaginaCurvaTallas({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.stock") || !puedeEnAlgunLocal(actor, "reportes.ventas"))
    return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosCurva.parse({
    desde: parametro(p, "desde"),
    hasta: parametro(p, "hasta"),
    localId: parametro(p, "localId"),
  });
  const r = await reporteCurvaTallas(actor, filtros);
  const excel = `/analisis/curva-tallas/excel?${consultaDe({ ...filtros, desde: r.desde, hasta: r.hasta })}`;
  const hoy = hoyLima();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Curva de tallas</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Qué tallas se venden y cuáles se quedan, del {formatoFecha(r.desde)} al{" "}
          {formatoFecha(r.hasta)}, contra el stock de hoy. Solo productos con{" "}
          {MINIMO_UNIDADES_CURVA} o más unidades vendidas (netas de devoluciones): con menos, la
          muestra no dice nada.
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
      </Filtros>

      <div className="grid gap-4 sm:grid-cols-3">
        {r.dineroEnTallasLentas !== null && (
          <Cifra
            titulo="En tallas que casi no se venden"
            valor={formatoSoles(r.dineroEnTallasLentas)}
            nota="A costo: tallas con menos del 5 % de la venta y más del 15 % del stock."
            testId="dinero-tallas-lentas"
            tono="alerta"
          />
        )}
        <Cifra
          titulo="Tallas agotadas con demanda"
          valor={String(r.tallasAgotadasConDemanda)}
          nota="Sin stock y con ventas en el periodo: para reponer."
          testId="tallas-agotadas"
        />
        <Cifra
          titulo="Productos con curva"
          valor={String(r.curvas.length)}
          nota={
            r.pocosDatos === 0
              ? "Todos los productos con ventas tienen datos suficientes."
              : `Otros ${String(r.pocosDatos)} vendieron menos de ${String(MINIMO_UNIDADES_CURVA)} unidades: pocos datos.`
          }
        />
      </div>

      {r.curvas.length === 0 ? (
        <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          Ningún producto con varias tallas vendió {MINIMO_UNIDADES_CURVA} unidades o más en este
          periodo.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {r.curvas.slice(0, MAX_PRODUCTOS).map((c) => (
            <TarjetaCurva key={c.productoId} curva={c} />
          ))}
        </div>
      )}
      {r.curvas.length > MAX_PRODUCTOS && (
        <p className="text-sm text-muted-foreground">
          Se muestran los {MAX_PRODUCTOS} con más desajuste de {r.curvas.length}. El Excel los trae
          todos.
        </p>
      )}
    </div>
  );
}

/** Barras de % de venta y % de stock por talla; el desajuste grande se marca. */
function TarjetaCurva({ curva: c }: { curva: CurvaDeProducto }) {
  return (
    <section className="rounded-xl border bg-card p-4" data-testid={`curva-${c.producto}`}>
      <h2 className="font-semibold">{c.producto}</h2>
      <p className="mb-3 text-xs text-muted-foreground">
        {[c.categoria, c.marca].filter(Boolean).join(" · ")} · {c.vendidas} vendidas ·{" "}
        {c.existencia} en stock
      </p>
      <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="inline-block size-2.5 rounded-sm bg-aspire-indigo" /> % de venta
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-2.5 rounded-sm bg-aspire-azul/30" /> % de stock
        </span>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {c.curva.tallas.map((t, i) => {
            const u = c.unidades[i];
            const desajuste = t.desajuste === null ? 0 : Number(t.desajuste);
            return (
              <tr key={t.talla} className="border-b last:border-0">
                <td className="w-14 py-1.5 font-medium">{t.talla}</td>
                <td className="py-1.5">
                  <Barra pct={t.pctVenta} clase="bg-aspire-indigo" />
                  <Barra pct={t.pctStock ?? "0"} clase="bg-aspire-azul/30" />
                </td>
                <td className="w-32 py-1.5 pl-2 text-right text-xs whitespace-nowrap tabular-nums">
                  {t.pctVenta} % / {t.pctStock ?? "—"} %
                  <span className="block text-muted-foreground">
                    {u?.vendidas ?? 0} v. · {u?.existencia ?? 0} st.
                  </span>
                </td>
                <td className="w-28 py-1.5 pl-2 text-right text-xs">
                  {t.agotadaConDemanda ? (
                    <span className="font-semibold text-destructive">Agotada con demanda</span>
                  ) : Math.abs(desajuste) >= 15 ? (
                    <span
                      className={cn(
                        "font-semibold",
                        desajuste > 0 ? "text-aspire-azul" : "text-destructive",
                      )}
                    >
                      {desajuste > 0 ? "Sobra" : "Falta"} ({t.desajuste})
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Barra({ pct, clase }: { pct: string; clase: string }) {
  return (
    <div className="my-0.5 h-2 w-full rounded-full bg-muted">
      <div className={cn("h-2 rounded-full", clase)} style={{ width: `${pct}%` }} />
    </div>
  );
}
