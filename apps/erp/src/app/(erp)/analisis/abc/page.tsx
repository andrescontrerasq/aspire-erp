import { esquemaFiltrosAbc, puedeEnAlgunLocal, reporteAbc, type ClaseAbc } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  CampoFiltro,
  Cifra,
  consultaDe,
  Filtros,
  formatoPct,
  OPCIONES_CANAL,
  parametro,
  SelectorOpciones,
  SelectorTienda,
  type ParametrosUrl,
} from "../comunes";

export const metadata: Metadata = { title: "ABC" };

const NOMBRE_CLASE: Record<ClaseAbc, string> = {
  A: "A",
  B: "B",
  C: "C",
  sin_ventas: "Sin ventas",
};

const COLOR_CLASE: Record<ClaseAbc, string> = {
  A: "bg-aspire-azul text-white",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
  sin_ventas: "border border-destructive/40 text-destructive",
};

const NOTA_CLASE: Record<ClaseAbc, string> = {
  A: "Hacen el primer 80 % de la venta: que nunca falten.",
  B: "Del 80 % al 95 %.",
  C: "El último 5 %: vender lo que hay antes de reponer.",
  sin_ventas: "Tienen stock y no vendieron en el periodo.",
};

const MAX_FILAS = 300;

export default async function PaginaAbc({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.ventas")) return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosAbc.parse({
    desde: parametro(p, "desde"),
    hasta: parametro(p, "hasta"),
    localId: parametro(p, "localId"),
    canal: parametro(p, "canal"),
    categoriaId: parametro(p, "categoriaId"),
    marcaId: parametro(p, "marcaId"),
    nivel: parametro(p, "nivel"),
  });
  const r = await reporteAbc(actor, filtros);
  const excel = `/analisis/abc/excel?${consultaDe({ ...filtros, desde: r.desde, hasta: r.hasta })}`;
  const hoy = hoyLima();
  const conStock = r.filas.some((f) => f.existencia !== null);
  const porSku = r.nivel === "sku";
  const verStockParado = puedeEnAlgunLocal(actor, "reportes.stock");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">ABC</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Qué pocos productos hacen la mayor parte de la venta, del {formatoFecha(r.desde)} al{" "}
          {formatoFecha(r.hasta)}. Por venta neta sin IGV, después de devoluciones: A hasta el 80 %,
          B hasta el 95 % y C el resto. Lo que tiene stock y no vendió va aparte.
        </p>
      </div>

      <Filtros excel={excel}>
        <CampoFiltro etiqueta="Desde">
          <Input type="date" name="desde" defaultValue={r.desde} max={hoy} className="w-40" />
        </CampoFiltro>
        <CampoFiltro etiqueta="Hasta">
          <Input type="date" name="hasta" defaultValue={r.hasta} max={hoy} className="w-40" />
        </CampoFiltro>
        <SelectorTienda locales={r.locales} valor={r.localId} />
        <SelectorOpciones
          nombre="canal"
          etiqueta="Canal"
          opciones={OPCIONES_CANAL}
          valor={r.canal}
        />
        <SelectorOpciones
          nombre="categoriaId"
          etiqueta="Categoría"
          opciones={r.categorias}
          valor={r.categoriaId}
          vacio="Todas"
        />
        <SelectorOpciones
          nombre="marcaId"
          etiqueta="Marca"
          opciones={r.marcas}
          valor={r.marcaId}
          vacio="Todas"
        />
        <SelectorOpciones
          nombre="nivel"
          etiqueta="Ver por"
          opciones={[
            { id: "producto", nombre: "Producto" },
            { id: "sku", nombre: "SKU" },
          ]}
          valor={r.nivel}
        />
      </Filtros>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {r.resumen.map((c) => (
          <Cifra
            key={c.clase}
            titulo={c.clase === "sin_ventas" ? "Sin ventas" : `Clase ${c.clase}`}
            valor={`${String(c.items)} ${porSku ? "SKU" : c.items === 1 ? "producto" : "productos"}`}
            nota={
              c.clase === "sin_ventas" ? (
                <>
                  {NOTA_CLASE[c.clase]}
                  {verStockParado && (
                    <>
                      {" "}
                      <Link href="/analisis/stock-parado" className="underline">
                        Ver stock parado
                      </Link>
                    </>
                  )}
                </>
              ) : (
                `${formatoSoles(c.ventaNeta)} (${formatoPct(c.participacion)}). ${NOTA_CLASE[c.clase]}`
              )
            }
            testId={`abc-${c.clase}`}
            tono={c.clase === "sin_ventas" && c.items > 0 ? "alerta" : "normal"}
          />
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="tabla-abc">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-3 font-semibold">Clase</th>
              <th className="px-3 py-3 font-semibold">{porSku ? "SKU" : "Producto"}</th>
              <th className="px-3 py-3 font-semibold">Categoría</th>
              <th className="px-3 py-3 text-right font-semibold">Unidades</th>
              <th className="px-3 py-3 text-right font-semibold">Venta neta</th>
              <th className="px-3 py-3 text-right font-semibold">% de la venta</th>
              <th className="px-3 py-3 text-right font-semibold">Acumulado antes</th>
              {conStock && <th className="px-3 py-3 text-right font-semibold">Existencia</th>}
            </tr>
          </thead>
          <tbody>
            {r.filas.slice(0, MAX_FILAS).map((f) => (
              <tr key={f.clave} className="border-b last:border-0">
                <td className="px-3 py-2">
                  <span
                    className={cn(
                      "inline-block rounded px-2 py-0.5 text-xs font-semibold",
                      COLOR_CLASE[f.clase],
                    )}
                  >
                    {NOMBRE_CLASE[f.clase]}
                  </span>
                </td>
                <td className="px-3 py-2 font-medium">
                  {f.nombre}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {porSku ? f.detalle : [f.codigo, f.marca].filter(Boolean).join(" · ")}
                  </span>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{f.categoria}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {f.unidades}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.ventaNeta)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoPct(f.participacion)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                  {formatoPct(f.acumuladoAntes)}
                </td>
                {conStock && (
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                    {f.existencia ?? "—"}
                  </td>
                )}
              </tr>
            ))}
            {r.filas.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  Sin ventas ni stock en este periodo.
                </td>
              </tr>
            ) : (
              <tr className="bg-secondary/50 font-semibold" data-testid="abc-fila-total">
                <td className="px-3 py-2" colSpan={4}>
                  Total
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(r.ventaTotal)}
                </td>
                <td colSpan={conStock ? 3 : 2} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {r.filas.length > MAX_FILAS && (
        <p className="text-sm text-muted-foreground">
          Se muestran {MAX_FILAS} de {r.filas.length} filas. El Excel las tiene todas.
        </p>
      )}
    </div>
  );
}
