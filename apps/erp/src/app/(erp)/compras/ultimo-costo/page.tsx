import {
  esquemaFiltrosUltimoCosto,
  LIMITE_ULTIMO_COSTO,
  listarProveedores,
  listarUltimosCostosCompra,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoCosto } from "@/componentes/formatos";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Último costo de compra" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/** Último costo de compra por SKU (sección 8 de compras.md). Solo con `costos.ver`. */
export default async function PaginaUltimoCosto({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "costos.ver")) return <SinPermiso />;
  const crudo = await searchParams;
  const filtros = esquemaFiltrosUltimoCosto.parse({
    buscar: valor(crudo.buscar),
    proveedorId: valor(crudo.proveedorId),
  });
  const [filas, proveedores] = await Promise.all([
    listarUltimosCostosCompra(actor, filtros),
    puedeEnAlgunLocal(actor, "proveedores.gestionar") ? listarProveedores(actor) : [],
  ]);
  const verRecepcion = puedeEnAlgunLocal(actor, "compras.ver_documentos");

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Último costo de compra</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">
        El costo con que entró al stock la última compra de cada producto, en cualquier almacén. Con
        factura es el valor sin IGV; con boleta o sin comprobante, todo lo pagado. Si eliges un
        proveedor, es la última compra a ese proveedor.
      </p>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Producto</span>
          <Input
            name="buscar"
            defaultValue={filtros.buscar ?? ""}
            placeholder="Nombre o código"
            maxLength={60}
            className="w-64 max-w-full"
          />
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
          Buscar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">SKU</th>
              <th className="px-4 py-3 font-semibold">Producto</th>
              <th className="px-4 py-3 text-right font-semibold">Último costo</th>
              <th className="px-4 py-3 font-semibold">Comprobante</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Entró al stock</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr
                key={f.skuId}
                className="border-b last:border-0"
                data-testid={`ultimo-costo-${f.codigoSku}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">{f.codigoSku}</td>
                <td className="px-4 py-3">
                  {f.producto}
                  {(f.talla ?? f.color) && (
                    <span className="block text-xs text-muted-foreground">
                      {[f.talla, f.color].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums">
                  {formatoCosto(f.costo)}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {f.conCreditoFiscal ? "Factura" : "Boleta o sin comprobante"}
                </td>
                <td className="px-4 py-3">{f.proveedor}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {formatoFechaHora(f.fecha)}
                  <span className="block text-xs">
                    {verRecepcion ? (
                      <Link
                        href={`/compras/recepciones/${f.recepcionId}`}
                        className="text-aspire-indigo hover:underline"
                      >
                        {f.recepcion}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{f.recepcion}</span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  {filtros.buscar || filtros.proveedorId
                    ? "No hay compras de productos con estos filtros."
                    : "Todavía no entró ninguna compra al stock."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {filas.length === LIMITE_ULTIMO_COSTO && (
        <p className="text-xs text-muted-foreground">
          Se muestran los primeros {LIMITE_ULTIMO_COSTO} productos. Busca por nombre o código para
          ver otros.
        </p>
      )}
    </div>
  );
}
