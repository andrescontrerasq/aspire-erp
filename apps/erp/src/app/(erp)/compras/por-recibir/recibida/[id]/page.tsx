import { esErrorDeNegocio, obtenerRecepcionParaEtiquetas, puedeEnAlgunLocal } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Recepción registrada" };

function descripcion(l: { producto: string; talla: string | null; color: string | null }) {
  return [l.producto, l.talla, l.color].filter(Boolean).join(" · ");
}

/** Lo que entró con una recepción y el acceso a sus etiquetas. Sin costos ni lo pedido. */
export default async function PaginaRecepcionRegistrada({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "etiquetas.imprimir")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const r = await obtenerRecepcionParaEtiquetas(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    if (esErrorDeNegocio(error) && error.codigo === "RECEPCION_NO_EXISTE") notFound();
    throw error;
  });
  if (!r) return <SinPermiso />;
  // Contra un expediente de importación, la acción trae cómo quedó el expediente.
  const { importacion } = await searchParams;
  const unidades = r.lineas.reduce((n, l) => n + l.unidades, 0);
  const noEntro = r.observacion?.split("\n").find((l) => l.startsWith("No entró"));

  return (
    <div className="space-y-6">
      <Link href="/compras/por-recibir" className="text-sm text-aspire-indigo hover:underline">
        ← Por recibir
      </Link>
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Recepción {r.numero}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {r.local} · {formatoFechaHora(r.fecha)}
          {r.ordenNumero && ` · orden ${r.ordenNumero}`}
        </p>
      </div>

      <p
        role="status"
        data-testid="mensaje-ok"
        className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
      >
        Entraron al stock {unidades === 1 ? "1 unidad" : `${String(unidades)} unidades`}.
        {r.estadoOrden === "recibida_parcial" && " La orden quedó recibida en parte."}
        {r.estadoOrden === "recibida" && " La orden quedó recibida completa."}
        {importacion === "recibida_parcial" && " El expediente quedó recibido en parte."}
        {importacion === "recibida" && " El expediente quedó recibido completo."}
      </p>
      {noEntro && (
        <p
          role="alert"
          data-testid="no-entro"
          className="rounded-md border border-destructive/40 px-3 py-2 text-sm font-semibold text-destructive"
        >
          {noEntro} Sepáralo y avísales.
        </p>
      )}

      <Tarjeta titulo="Lo que entró">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-semibold">SKU</th>
                <th className="hidden py-2 pr-4 font-semibold sm:table-cell">Producto</th>
                <th className="py-2 text-right font-semibold">Unidades</th>
              </tr>
            </thead>
            <tbody>
              {r.lineas.map((l) => (
                <tr
                  key={l.skuId}
                  className="border-b last:border-0"
                  data-testid={`entro-${l.codigoSku}`}
                >
                  <td className="py-2 pr-4">
                    <span className="font-medium whitespace-nowrap">{l.codigoSku}</span>
                    <span className="block text-xs text-muted-foreground sm:hidden">
                      {descripcion(l)}
                    </span>
                  </td>
                  <td className="hidden py-2 pr-4 sm:table-cell">{descripcion(l)}</td>
                  <td className="py-2 text-right tabular-nums">{l.unidades}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tarjeta>

      <div className="flex flex-wrap gap-2">
        <Link href={`/catalogo/etiquetas?recepcion=${r.id}`} className={variantesBoton()}>
          Imprimir etiquetas
        </Link>
        {r.estadoOrden === "recibida_parcial" && r.ordenCompraId && (
          <Link
            href={`/compras/por-recibir/${r.ordenCompraId}`}
            className={variantesBoton({ variant: "outline" })}
          >
            Recibir otra parte
          </Link>
        )}
      </div>
    </div>
  );
}
