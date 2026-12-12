import {
  DIAS_STOCK_PARADO,
  esquemaFiltrosStockParado,
  puedeEnAlgunLocal,
  reporteStockParado,
  type GrupoStockParado,
} from "@aspire/core";
import type { Metadata } from "next";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { formatoFecha } from "@/componentes/nombres";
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

export const metadata: Metadata = { title: "Stock parado" };

const MAX_FILAS = 300;

export default async function PaginaStockParado({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.stock")) return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosStockParado.parse({
    dias: parametro(p, "dias"),
    localId: parametro(p, "localId"),
  });
  const r = await reporteStockParado(actor, filtros);
  const excel = `/analisis/stock-parado/excel?${consultaDe(filtros)}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Stock parado</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Lo que tiene existencia y no se vende hace {r.dias} días o más, por tienda. Lo recién
          llegado no cuenta hasta cumplir ese plazo en la tienda.
          {r.conCostos ? " Valorizado a costo promedio, sin IGV." : ""}
        </p>
      </div>

      <Filtros excel={excel}>
        <CampoFiltro etiqueta="Sin venta en">
          <select
            name="dias"
            defaultValue={String(r.dias)}
            className="h-10 rounded-md border bg-background px-3 text-sm"
          >
            {DIAS_STOCK_PARADO.map((d) => (
              <option key={d} value={d}>
                {d} días
              </option>
            ))}
          </select>
        </CampoFiltro>
        <SelectorTienda locales={r.locales} valor={filtros.localId} />
      </Filtros>

      <div className="grid gap-4 sm:grid-cols-3">
        {r.total && (
          <Cifra
            titulo="Dinero parado"
            valor={formatoSoles(r.total.parado)}
            nota={
              <>
                {formatoPct(r.total.porcentaje)} del inventario a costo (
                {formatoSoles(r.total.inventario)}).
                {r.comparado && (
                  <span className="block" data-testid="parado-comparado">
                    Al cierre del {formatoFecha(r.comparado.al)}: {formatoSoles(r.comparado.parado)}{" "}
                    ({r.comparado.diferencia.startsWith("-") ? "" : "+"}
                    {formatoSoles(r.comparado.diferencia)}
                    {r.comparado.porcentaje === null
                      ? ""
                      : `, ${r.comparado.porcentaje.startsWith("-") ? "" : "+"}${r.comparado.porcentaje} %`}
                    ).
                  </span>
                )}
              </>
            }
            testId="valor-parado"
            tono="alerta"
          />
        )}
        <Cifra
          titulo="Unidades paradas"
          valor={String(r.unidades)}
          nota={`${String(r.filas.length)} SKUs por tienda`}
          testId="unidades-paradas"
        />
        <Cifra
          titulo="Con demanda en otra tienda"
          valor={String(r.filas.filter((f) => f.demandaEn.length > 0).length)}
          nota="SKUs que sí se venden en otra tienda: un dato para decidir una transferencia."
        />
      </div>
      {r.erroresDeDatos > 0 && (
        <p className="text-sm text-destructive">
          Hay {r.erroresDeDatos} saldos negativos en el kardex: no se sumaron. Avisa al admin.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Resumen titulo="Por tienda" grupos={r.porTienda} conCostos={r.conCostos} />
        <Resumen titulo="Por categoría" grupos={r.porCategoria} conCostos={r.conCostos} />
        <Resumen titulo="Por marca" grupos={r.porMarca} conCostos={r.conCostos} />
      </div>

      <section className="space-y-2">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Detalle</h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="tabla-stock-parado">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-semibold">Producto</th>
                <th className="px-3 py-3 font-semibold">Tienda</th>
                <th className="px-3 py-3 text-right font-semibold">Existencia</th>
                {r.conCostos && (
                  <>
                    <th className="px-3 py-3 text-right font-semibold">Costo</th>
                    <th className="px-3 py-3 text-right font-semibold">Valor</th>
                  </>
                )}
                <th className="px-3 py-3 text-right font-semibold">Días sin venta</th>
                <th className="px-3 py-3 font-semibold">Última venta</th>
                <th className="px-3 py-3 font-semibold">Última compra</th>
                <th className="px-3 py-3 font-semibold">Se vende en</th>
              </tr>
            </thead>
            <tbody>
              {r.filas.slice(0, MAX_FILAS).map((f) => (
                <tr key={`${f.skuId}-${f.local}`} className="border-b last:border-0">
                  <td className="px-3 py-2">
                    <span className="font-medium">{f.producto}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[f.codigoSku, f.talla, f.color].filter(Boolean).join(" · ")}
                    </span>
                  </td>
                  <td className="px-3 py-2">{f.local}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{f.existencia}</td>
                  {r.conCostos && (
                    <>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {f.costoPromedio ? formatoCosto(f.costoPromedio) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {f.valor ? formatoSoles(f.valor) : "—"}
                      </td>
                    </>
                  )}
                  <td className="px-3 py-2 text-right tabular-nums">{f.diasSinVenta}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {f.ultimaVenta ? formatoDia(f.ultimaVenta) : "Nunca"}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatoDia(f.ultimoIngresoCompra)}
                  </td>
                  <td className="px-3 py-2">
                    {f.demandaEn.length > 0 ? (
                      <span className="font-semibold text-aspire-indigo">
                        {f.demandaEn.join(", ")}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
              {r.filas.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                    No hay stock parado con estos filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {r.filas.length > MAX_FILAS && (
          <p className="text-sm text-muted-foreground">
            Se muestran los {MAX_FILAS} primeros de {r.filas.length}. El Excel los trae todos.
          </p>
        )}
      </section>
    </div>
  );
}

function Resumen({
  titulo,
  grupos,
  conCostos,
}: {
  titulo: string;
  grupos: readonly GrupoStockParado[];
  conCostos: boolean;
}) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <h2 className="mb-2 text-sm font-semibold">{titulo}</h2>
      {grupos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada parado.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {grupos.slice(0, 8).map((g) => (
              <tr key={g.nombre} className="border-b last:border-0">
                <td className="py-1.5 pr-2">{g.nombre}</td>
                <td className="py-1.5 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                  {g.unidades} u.
                </td>
                {conCostos && (
                  <td className="py-1.5 pl-2 text-right font-semibold whitespace-nowrap tabular-nums">
                    {formatoSoles(g.valor ?? "0")}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
