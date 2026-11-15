import {
  esquemaFiltrosFacturas,
  listarDiferenciasDeFacturas,
  listarProveedores,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoCosto } from "@/componentes/formatos";
import { formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Diferencias de costo" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/**
 * Diferencias entre lo recibido y lo facturado (secciones 7 y 8 de compras.md): costo
 * («recibido a S/ 21.50, facturado a S/ 22.00») y cantidad. Solo avisa: el kardex no cambia.
 */
export default async function PaginaDiferencias({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (
    !puedeEnAlgunLocal(actor, "compras.ver_documentos") ||
    !puedeEnAlgunLocal(actor, "costos.ver")
  ) {
    return <SinPermiso />;
  }
  const crudo = await searchParams;
  const filtros = esquemaFiltrosFacturas.parse({
    desde: valor(crudo.desde),
    hasta: valor(crudo.hasta),
    proveedorId: valor(crudo.proveedorId),
    estado: null,
  });
  const [filas, proveedores] = await Promise.all([
    listarDiferenciasDeFacturas(actor, filtros),
    puedeEnAlgunLocal(actor, "proveedores.gestionar") ? listarProveedores(actor) : [],
  ]);

  return (
    <div className="space-y-6">
      <Link href="/compras/facturas" className="text-sm text-aspire-indigo hover:underline">
        ← Facturas de proveedor
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Diferencias de costo</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Lo que la factura dice distinto de lo recibido. Solo avisa: el kardex se quedó con el costo
        de la recepción. Con factura se compara el valor sin IGV; con boleta, todo lo pagado. Para
        evitarlas, registra la recepción con la factura en la mano.
      </p>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Emitidas desde</span>
          <Input type="date" name="desde" defaultValue={filtros.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={filtros.hasta ?? ""} className="w-40" />
        </label>
        {proveedores.length > 0 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Proveedor</span>
            <Selector
              name="proveedorId"
              defaultValue={filtros.proveedorId ?? ""}
              className="w-72 max-w-full"
            >
              <option value="">Todos</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.razonSocial}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Factura</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Producto</th>
              <th className="px-4 py-3 font-semibold">Diferencia en</th>
              <th className="px-4 py-3 text-right font-semibold">Recibido</th>
              <th className="px-4 py-3 text-right font-semibold">Facturado</th>
              <th className="px-4 py-3 text-right font-semibold">Diferencia</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((d) => {
              const esCosto = d.tipo === "costo";
              return (
                <tr
                  key={`${d.facturaId}-${d.tipo}-${d.skuId}-${d.recibido}`}
                  className="border-b last:border-0"
                  data-testid={`diferencia-${d.codigoSku}`}
                >
                  <td className="px-4 py-3 whitespace-nowrap">
                    <Link
                      href={`/compras/facturas/${d.facturaId}`}
                      className="font-medium text-aspire-indigo hover:underline"
                    >
                      {d.documento}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {formatoFecha(d.fechaEmision)}
                    </span>
                  </td>
                  <td className="px-4 py-3">{d.proveedor}</td>
                  <td className="px-4 py-3">
                    <span className="font-medium">{d.codigoSku}</span>
                    <span className="block text-muted-foreground">{d.producto}</span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {esCosto ? "Costo unitario" : "Cantidad"}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                    {esCosto ? formatoCosto(d.recibido) : d.recibido}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                    {esCosto ? formatoCosto(d.facturado) : d.facturado}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums">
                    {esCosto ? formatoCosto(d.diferencia) : d.diferencia}
                  </td>
                </tr>
              );
            })}
            {filas.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No hay diferencias con estos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        En cantidad, «recibido» es lo que faltaba facturar de esas recepciones (lo recibido menos lo
        que ya facturaron otras facturas).
      </p>
    </div>
  );
}
