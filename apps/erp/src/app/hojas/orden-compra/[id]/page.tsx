import { esErrorDeNegocio, obtenerHojaOrden, puedeEnAlgunLocal } from "@aspire/core";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { formatoFecha, NOMBRE_AFECTACION_IGV } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../../../etiquetas/boton-imprimir";

export const metadata: Metadata = { title: "Orden de compra" };

/**
 * Hoja A4 de la orden emitida, para imprimirla o enviarla al proveedor como PDF del navegador
 * (por WhatsApp). Solo desde `emitida`: lo verifica `core`.
 */
export default async function HojaOrdenCompra({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const hoja = await obtenerHojaOrden(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "ORDEN_NO_EXISTE") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "ESTADO_NO_PERMITE") return null;
    throw error;
  });
  if (!hoja) {
    return (
      <main className="mx-auto max-w-xl p-8 text-sm">
        <p className="mb-4" data-testid="hoja-no-disponible">
          La hoja se imprime cuando la orden ya fue liberada (emitida).
        </p>
        <Link href={`/compras/ordenes/${id}`} className="hover:underline">
          Volver a la orden
        </Link>
      </main>
    );
  }
  const { orden: o, proveedor, empresa } = hoja;

  return (
    <main className="mx-auto max-w-[210mm] bg-white p-8 text-black print:p-0">
      <div className="mb-6 flex items-center justify-between gap-4 print:hidden">
        <Link href={`/compras/ordenes/${o.id}`} className="text-sm hover:underline">
          Volver a {o.numero}
        </Link>
        <BotonImprimir />
      </div>

      <header className="flex items-start justify-between gap-6 border-b-2 border-black pb-4">
        <div className="space-y-1 text-xs">
          <Logo className="mb-2 h-8" />
          {empresa && (
            <>
              <p className="font-semibold">{empresa.razonSocial}</p>
              <p>RUC {empresa.ruc}</p>
              <p>{empresa.direccionFiscal}</p>
            </>
          )}
        </div>
        <div className="text-right">
          <h1 className="text-xl font-bold">Orden de compra</h1>
          <p className="text-lg font-semibold" data-testid="numero-hoja">
            {o.numero}
          </p>
          <p className="text-xs">Fecha: {formatoFecha(o.fecha)}</p>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-4 py-4 text-sm">
        <div>
          <p className="text-xs uppercase">Proveedor</p>
          <p className="font-semibold">{proveedor.razonSocial}</p>
          <p>RUC {proveedor.ruc}</p>
          {proveedor.direccion && <p>{proveedor.direccion}</p>}
        </div>
        <div>
          <p className="text-xs uppercase">Entregar en</p>
          <p className="font-semibold">{o.local}</p>
          <p>
            Comprobante:{" "}
            {o.conCreditoFiscal ? "factura a nombre de la empresa" : "boleta o sin comprobante"}
          </p>
        </div>
        {o.observacion && (
          <p className="col-span-2">
            <span className="font-semibold">Observación:</span> {o.observacion}
          </p>
        )}
      </section>

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-y border-black text-left">
            <th className="py-2 pr-2">Código</th>
            <th className="py-2 pr-2">Producto</th>
            <th className="py-2 pr-2 text-right">Cantidad</th>
            <th className="py-2 pr-2 text-right">Unitario sin IGV</th>
            <th className="py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {o.lineas.map((l) => (
            <tr key={l.id} className="border-b border-gray-400">
              <td className="py-1.5 pr-2 font-mono text-xs">{l.codigoSku}</td>
              <td className="py-1.5 pr-2">
                {l.producto}
                {l.afectacionIgv !== "10" && (
                  <span className="text-xs">
                    {" "}
                    ({NOMBRE_AFECTACION_IGV[l.afectacionIgv as keyof typeof NOMBRE_AFECTACION_IGV]})
                  </span>
                )}
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.cantidad}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">
                {formatoCosto(l.valorUnitario)}
              </td>
              <td className="py-1.5 text-right tabular-nums">{formatoSoles(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-3 ml-auto grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-1 text-sm tabular-nums">
        <dt>Base imponible</dt>
        <dd className="text-right">{formatoSoles(o.baseImponible)}</dd>
        <dt>IGV</dt>
        <dd className="text-right">{formatoSoles(o.igv)}</dd>
        <dt className="font-bold">Total</dt>
        <dd className="text-right font-bold" data-testid="total-hoja">
          {formatoSoles(o.total)}
        </dd>
      </dl>

      <p className="mt-10 text-xs">
        Los totales de cada línea incluyen IGV. Por favor, indique este número de orden en su guía y
        en su comprobante.
      </p>
    </main>
  );
}
