import {
  AGRUPACIONES_ROTACION,
  esquemaFiltrosRotacion,
  puedeEnAlgunLocal,
  reporteRotacion,
  type FilaRotacion,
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
  OPCIONES_CANAL,
  parametro,
  SelectorOpciones,
  SelectorTienda,
  type ParametrosUrl,
} from "../comunes";

export const metadata: Metadata = { title: "Rotación" };

const NOMBRE_AGRUPACION = {
  producto: "Producto",
  sku: "SKU",
  categoria: "Categoría",
  marca: "Marca",
  tienda: "Tienda",
} as const;

const MAX_FILAS = 300;

const veces = (v: string | null) => (v === null ? "—" : v);
const cobertura = (c: FilaRotacion["coberturaDias"]) =>
  c === "sin_ventas" ? "Sin ventas" : `${String(c)} d`;

export default async function PaginaRotacion({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.margen")) return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosRotacion.parse({
    desde: parametro(p, "desde"),
    hasta: parametro(p, "hasta"),
    localId: parametro(p, "localId"),
    canal: parametro(p, "canal"),
    categoriaId: parametro(p, "categoriaId"),
    marcaId: parametro(p, "marcaId"),
    agrupar: parametro(p, "agrupar"),
  });
  const r = await reporteRotacion(actor, filtros);
  const excel = `/analisis/rotacion/excel?${consultaDe({ ...filtros, desde: r.desde, hasta: r.hasta })}`;
  const hoy = hoyLima();
  const t = r.total;
  const visibles = r.filas.slice(0, MAX_FILAS);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Rotación</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Cuántas veces se vendió el inventario del {formatoFecha(r.desde)} al{" "}
          {formatoFecha(r.hasta)} ({r.dias} días), todo a costo y sin IGV. La rotación es el costo
          de lo vendido entre el inventario promedio de cada día; la cobertura, cuántos días dura el
          stock de hoy al ritmo del periodo; el GMROI, cuánto margen dejó cada sol de inventario. El
          canal filtra las ventas; el inventario es el de las tiendas elegidas.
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
          nombre="agrupar"
          etiqueta="Ver por"
          opciones={AGRUPACIONES_ROTACION.map((a) => ({ id: a, nombre: NOMBRE_AGRUPACION[a] }))}
          valor={r.agrupar}
        />
      </Filtros>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Cifra
          titulo="Rotación"
          valor={t.rotacion === null ? "—" : `${t.rotacion} veces`}
          nota={`Costo de lo vendido ${formatoSoles(t.costoVendido)} entre inventario promedio ${formatoSoles(t.inventarioPromedio)}.`}
          testId="rotacion-total"
        />
        <Cifra
          titulo="Cobertura"
          valor={cobertura(t.coberturaDias)}
          nota={`Inventario al cierre: ${formatoSoles(t.valorCierre)} a costo.`}
        />
        <Cifra
          titulo="GMROI"
          valor={veces(t.gmroi)}
          nota={`Margen ${formatoSoles(t.margen)} por cada sol de inventario promedio.`}
          testId="gmroi-total"
        />
        <Cifra
          titulo="Venta neta"
          valor={formatoSoles(t.ventaNeta)}
          nota={`${String(t.unidades)} unidades, sin IGV y sin envío.`}
        />
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="tabla-rotacion">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-3 font-semibold">{NOMBRE_AGRUPACION[r.agrupar]}</th>
              <th className="px-3 py-3 text-right font-semibold">Unidades</th>
              <th className="px-3 py-3 text-right font-semibold">Costo vendido</th>
              <th className="px-3 py-3 text-right font-semibold">Inventario promedio</th>
              <th className="px-3 py-3 text-right font-semibold">Al cierre</th>
              <th className="px-3 py-3 text-right font-semibold">Rotación</th>
              <th className="px-3 py-3 text-right font-semibold">Cobertura</th>
              <th className="px-3 py-3 text-right font-semibold">Margen</th>
              <th className="px-3 py-3 text-right font-semibold">GMROI</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((f) => (
              <tr key={f.clave} className="border-b last:border-0">
                <td className="px-3 py-2 font-medium">
                  {f.nombre}
                  {f.detalle && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {f.detalle}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {f.unidades}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.costoVendido)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.inventarioPromedio)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.valorCierre)}
                </td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap tabular-nums">
                  {veces(f.rotacion)}
                </td>
                <td
                  className={cn(
                    "px-3 py-2 text-right whitespace-nowrap tabular-nums",
                    f.coberturaDias === "sin_ventas" && "text-muted-foreground",
                  )}
                >
                  {cobertura(f.coberturaDias)}
                </td>
                <td
                  className={cn(
                    "px-3 py-2 text-right whitespace-nowrap tabular-nums",
                    f.margen.startsWith("-") && "text-destructive",
                  )}
                >
                  {formatoSoles(f.margen)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {veces(f.gmroi)}
                </td>
              </tr>
            ))}
            {r.filas.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                  Sin inventario ni ventas en este periodo.
                </td>
              </tr>
            ) : (
              <tr className="bg-secondary/50 font-semibold" data-testid="rotacion-fila-total">
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {t.unidades}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(t.costoVendido)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(t.inventarioPromedio)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(t.valorCierre)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {veces(t.rotacion)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {cobertura(t.coberturaDias)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(t.margen)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {veces(t.gmroi)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {r.filas.length > MAX_FILAS && (
        <p className="text-sm text-muted-foreground">
          Se muestran {MAX_FILAS} de {r.filas.length} filas, las de más inventario. El Excel las
          tiene todas.
        </p>
      )}
    </div>
  );
}
