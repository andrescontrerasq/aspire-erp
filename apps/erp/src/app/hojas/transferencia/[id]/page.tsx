import { esErrorDeNegocio, obtenerTransferencia, puedeEnAlgunLocal } from "@aspire/core";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  formatoFechaHora,
  NOMBRE_ESTADO_TRANSFERENCIA,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../../../etiquetas/boton-imprimir";

export const metadata: Metadata = { title: "Hoja de transferencia" };

/** Hoja A4 para acompañar la mercadería y firmar. No reemplaza a la guía de remisión (paso 8). */
export default async function HojaTransferencia({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  const ve =
    puedeEnAlgunLocal(actor, "transferencias.gestionar") ||
    puedeEnAlgunLocal(actor, "transferencias.recibir");
  if (!ve) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const t = await obtenerTransferencia(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "TRANSFERENCIA_NO_EXISTE") notFound();
    throw error;
  });
  // Quien solo recibe no ve las cantidades mientras está en camino: tampoco en la hoja.
  if (t.unidades === null) notFound();

  return (
    <main className="mx-auto max-w-[210mm] bg-white p-8 text-black print:p-0">
      <div className="mb-6 flex items-center justify-between gap-4 print:hidden">
        <Link href={`/inventario/transferencias/${t.id}`} className="text-sm hover:underline">
          Volver a {t.numero}
        </Link>
        <BotonImprimir />
      </div>

      <header className="flex items-start justify-between border-b-2 border-black pb-4">
        <Logo className="h-8" />
        <div className="text-right">
          <h1 className="text-xl font-bold">Hoja de transferencia</h1>
          <p className="text-lg font-semibold" data-testid="numero-hoja">
            {t.numero}
          </p>
          <p className="text-xs">{NOMBRE_ESTADO_TRANSFERENCIA[t.estado]}</p>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-4 py-4 text-sm">
        <div>
          <p className="text-xs uppercase">Origen</p>
          <p className="font-semibold">{nombreAlmacen(t.origen)}</p>
          {t.enviadaEn && <p>Enviada: {formatoFechaHora(t.enviadaEn)}</p>}
        </div>
        <div>
          <p className="text-xs uppercase">Destino</p>
          <p className="font-semibold">{nombreAlmacen(t.destino)}</p>
          {t.recibidaEn && <p>Recibida: {formatoFechaHora(t.recibidaEn)}</p>}
        </div>
        {t.observacion && (
          <p className="col-span-2">
            <span className="font-semibold">Observación:</span> {t.observacion}
          </p>
        )}
      </section>

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-y border-black text-left">
            <th className="py-2 pr-2">SKU</th>
            <th className="py-2 pr-2">Producto</th>
            <th className="py-2 pr-2 text-right">Enviada</th>
            <th className="w-24 py-2 text-right">Recibida</th>
          </tr>
        </thead>
        <tbody>
          {t.lineas.map((l) => (
            <tr key={l.skuId} className="border-b border-gray-400">
              <td className="py-1.5 pr-2 font-mono text-xs">{l.codigoSku}</td>
              <td className="py-1.5 pr-2">
                {[l.producto, l.talla, l.color].filter(Boolean).join(" · ")}
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.cantidadEnviada}</td>
              <td className="py-1.5 text-right tabular-nums">{l.cantidadRecibida ?? ""}</td>
            </tr>
          ))}
          <tr className="border-b border-black font-semibold">
            <td className="py-2" colSpan={2}>
              Total
            </td>
            <td className="py-2 pr-2 text-right tabular-nums">{t.unidades}</td>
            <td />
          </tr>
        </tbody>
      </table>

      <section className="mt-16 grid grid-cols-3 gap-8 text-center text-xs">
        {["Entregó", "Transportó", "Recibió"].map((rol) => (
          <div key={rol}>
            <div className="border-t border-black pt-1">{rol}</div>
            <p className="mt-1 text-left">Nombre y DNI:</p>
          </div>
        ))}
      </section>

      <p className="mt-8 text-xs">
        Documento interno de Aspire. No reemplaza a la guía de remisión electrónica.
      </p>
    </main>
  );
}
