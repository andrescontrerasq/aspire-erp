import { esErrorDeNegocio, leerConstanciaGuia, puedeEnAlgunLocal } from "@aspire/core";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { svgQrComprobante } from "@/servidor/codigo-barras";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../../../etiquetas/boton-imprimir";

export const metadata: Metadata = { title: "Constancia de traslado" };

/**
 * Constancia para el conductor (docs/modulos/facturacion.md, 13.13): el QR abre la guía en SUNAT.
 * Sin líneas, cantidades ni datos del conductor. Solo con la guía aceptada.
 */
export default async function HojaGuia({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "guias.ver")) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const g = await leerConstanciaGuia(actor, id).catch((error: unknown) => {
    // De otra tienda, sin aceptar o inexistente: no se distingue.
    if (esErrorDeNegocio(error)) notFound();
    throw error;
  });

  return (
    <main className="mx-auto max-w-[210mm] bg-white p-8 text-black print:p-0">
      <div className="mb-6 flex justify-end print:hidden">
        <BotonImprimir />
      </div>
      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-4">
        <div>
          <Logo className="h-8" />
          <p className="mt-2 text-sm font-semibold">{g.razonSocial}</p>
          <p className="text-sm">RUC {g.ruc}</p>
        </div>
        <div className="text-right">
          <h1 className="text-lg font-bold">Guía de remisión electrónica</h1>
          <p className="text-sm">Remitente</p>
          <p className="text-2xl font-bold" data-testid="numero-guia">
            {g.numero}
          </p>
        </div>
      </header>

      <div className="flex flex-wrap items-start gap-8 py-6">
        <dl className="min-w-64 flex-1 space-y-3 text-sm">
          <Dato nombre="Punto de partida">
            {g.partida.direccion} <span className="whitespace-nowrap">({g.partida.ubigeo})</span>
          </Dato>
          <Dato nombre="Punto de llegada">
            {g.llegada.direccion} <span className="whitespace-nowrap">({g.llegada.ubigeo})</span>
          </Dato>
          <div className="grid grid-cols-3 gap-4">
            <Dato nombre="Fecha">{formatoFecha(g.fechaTraslado)}</Dato>
            <Dato nombre="Placa">{g.placa ?? "—"}</Dato>
            <Dato nombre="Bultos">{g.bultos}</Dato>
          </div>
        </dl>
        {g.qrCadena ? (
          <div
            className="size-44 shrink-0 [&>svg]:size-full"
            data-testid="qr-guia"
            role="img"
            aria-label="Código QR de la guía en SUNAT"
            dangerouslySetInnerHTML={{ __html: svgQrComprobante(g.qrCadena) }}
          />
        ) : (
          <p className="w-44 shrink-0 border border-black p-3 text-sm" data-testid="sin-qr">
            Esta guía se hizo en el portal de SUNAT: lleva también la impresión del portal, que
            tiene el QR.
          </p>
        )}
      </div>

      <p className="border-t border-black pt-3 text-sm">
        <span className="font-semibold">Si recibes la mercadería:</span> cuéntala primero y registra
        la recepción en el ERP. Abre el QR solo después: muestra las cantidades enviadas.
      </p>
    </main>
  );
}

function Dato({ nombre, children }: { nombre: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase">{nombre}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}
