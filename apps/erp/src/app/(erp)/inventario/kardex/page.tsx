import {
  esquemaFiltrosKardex,
  kardexDeSku,
  listarAlmacenes,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import {
  formatoFecha,
  formatoFechaHora,
  NOMBRE_MOVIMIENTO,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Kardex" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

export default async function PaginaKardex({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "stock.ver")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltrosKardex.safeParse({
    skuId: valor(crudo.skuId),
    almacenId: valor(crudo.almacenId),
    desde: valor(crudo.desde),
    hasta: valor(crudo.hasta),
  });
  const vista = filtros.success ? await kardexDeSku(actor, filtros.data) : null;
  if (!filtros.success || !vista) {
    return (
      <section className="rounded-xl border bg-card p-8">
        <h1 className="font-display text-xl font-bold text-aspire-azul">Kardex</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Elige un SKU desde{" "}
          <Link href="/inventario/stock" className="text-aspire-indigo hover:underline">
            Stock
          </Link>{" "}
          para ver sus movimientos.
        </p>
      </section>
    );
  }
  const almacenes = await listarAlmacenes(actor);
  const { sku, conCostos } = vista;
  const variante = [sku.talla, sku.color].filter(Boolean).join(" · ");
  const columnas = conCostos ? 9 : 6;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href="/inventario/stock" className="hover:underline">
              Stock
            </Link>{" "}
            / Kardex
          </p>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">
            {sku.producto}
            {variante && <span className="font-normal"> · {variante}</span>}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {sku.codigoSku} en {nombreAlmacen(vista.almacen)}
            {conCostos && " · Costos sin IGV"}
          </p>
        </div>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <input type="hidden" name="skuId" value={sku.id} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Almacén</span>
          <Selector name="almacenId" defaultValue={vista.almacen.id} className="w-48">
            {almacenes.map((a) => (
              <option key={a.id} value={a.id}>
                {nombreAlmacen(a)}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Desde</span>
          <Input
            type="date"
            name="desde"
            defaultValue={filtros.data.desde ?? ""}
            className="w-40"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input
            type="date"
            name="hasta"
            defaultValue={filtros.data.hasta ?? ""}
            className="w-40"
          />
        </label>
        <Button type="submit" variant="outline">
          Ver
        </Button>
        {(filtros.data.desde || filtros.data.hasta) && (
          <Link
            href={`/inventario/kardex?skuId=${sku.id}&almacenId=${vista.almacen.id}`}
            className={variantesBoton({ variant: "ghost" })}
          >
            Quitar fechas
          </Link>
        )}
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Fecha</th>
              <th className="px-4 py-3 font-semibold">Movimiento</th>
              <th className="px-4 py-3 font-semibold">Documento</th>
              <th className="px-4 py-3 text-right font-semibold">Entrada</th>
              <th className="px-4 py-3 text-right font-semibold">Salida</th>
              <th className="px-4 py-3 text-right font-semibold">Saldo</th>
              {conCostos && (
                <>
                  <th className="px-4 py-3 text-right font-semibold">Costo unitario</th>
                  <th className="px-4 py-3 text-right font-semibold">Costo total</th>
                  <th className="px-4 py-3 text-right font-semibold">Costo promedio</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {filtros.data.desde && (
              <tr className="border-b bg-secondary/50" data-testid="saldo-inicial">
                <td className="px-4 py-3 whitespace-nowrap">{formatoFecha(filtros.data.desde)}</td>
                <td className="px-4 py-3 font-medium" colSpan={4}>
                  Saldo anterior
                </td>
                <td className="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums">
                  {vista.saldoInicial.cantidad}
                </td>
                {conCostos && (
                  <>
                    <td colSpan={2} />
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {vista.saldoInicial.costoPromedio
                        ? formatoCosto(vista.saldoInicial.costoPromedio)
                        : "—"}
                    </td>
                  </>
                )}
              </tr>
            )}
            {vista.movimientos.map((m) => (
              <tr key={m.id} className="border-b last:border-0" data-testid="movimiento">
                <td className="px-4 py-3 whitespace-nowrap">{formatoFechaHora(m.fecha)}</td>
                <td className="px-4 py-3">{NOMBRE_MOVIMIENTO[m.tipo]}</td>
                <td className="px-4 py-3">{m.documento?.numero ?? "—"}</td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {m.cantidad > 0 ? m.cantidad : ""}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {m.cantidad < 0 ? -m.cantidad : ""}
                </td>
                <td className="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums">
                  {m.saldoCantidad}
                </td>
                {conCostos && (
                  <>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {m.costoUnitario ? formatoCosto(m.costoUnitario) : ""}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {m.costoTotal ? formatoSoles(m.costoTotal) : ""}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {m.saldoCostoPromedio ? formatoCosto(m.saldoCostoPromedio) : ""}
                    </td>
                  </>
                )}
              </tr>
            ))}
            {vista.movimientos.length === 0 && (
              <tr>
                <td colSpan={columnas} className="px-4 py-8 text-center text-muted-foreground">
                  No hay movimientos en este almacén
                  {filtros.data.desde || filtros.data.hasta ? " en esas fechas" : ""}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {vista.hayMas && (
        <p className="text-sm text-muted-foreground">
          Se muestran los primeros 500 movimientos. Acota las fechas para ver los demás.
        </p>
      )}
    </div>
  );
}
