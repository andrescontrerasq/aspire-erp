import { esErrorDeNegocio, obtenerPedidoWeb, puedeEnAlgunLocal } from "@aspire/core";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { NOMBRE_TIPO_COMPROBANTE, formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../../../etiquetas/boton-imprimir";

export const metadata: Metadata = { title: "Hoja de despacho web" };

/**
 * Hoja A4 para preparar y entregar un pedido de la tienda web (docs/modulos/pago-web.md, DW-03):
 * la misma del chat, con el número `PW-`, el comprobante, la dirección y el ubigeo con sus
 * nombres. **Sin precios ni costos.** Lleva teléfono y dirección de la clienta (Ley 29733): la ve
 * quien puede ver el pedido (`core` la limita a su tienda). No reemplaza a la guía de remisión.
 * Un recojo imprime una constancia de entrega.
 */
export default async function HojaDespachoWeb({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.ver")) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  let p;
  try {
    p = await obtenerPedidoWeb(actor, id);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_NO_ENCONTRADO") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") {
      return (
        <main className="p-8">
          <SinPermiso />
        </main>
      );
    }
    throw error;
  }
  if (p.estado !== "pagado" && p.estado !== "despachado") {
    return (
      <main className="mx-auto max-w-[210mm] p-8" data-testid="hoja-no-disponible">
        <p className="text-sm">
          La hoja se imprime cuando el pedido está pagado.{" "}
          <Link href={`/ventas/pedidos/web/${p.id}`} className="underline">
            Volver a {p.numero}
          </Link>
        </p>
      </main>
    );
  }
  const recojo = p.entrega === "recojo";
  const unidades = p.lineas.reduce((n, l) => n + l.cantidad, 0);

  return (
    <main className="mx-auto max-w-[210mm] bg-white p-8 text-black print:p-0">
      <div className="mb-6 flex items-center justify-between gap-4 print:hidden">
        <Link href={`/ventas/pedidos/web/${p.id}`} className="text-sm hover:underline">
          Volver a {p.numero}
        </Link>
        <BotonImprimir />
      </div>

      <header className="flex items-start justify-between border-b-2 border-black pb-4">
        <Logo className="h-8" />
        <div className="text-right">
          <h1 className="text-xl font-bold">
            {recojo ? "Constancia de recojo" : "Hoja de despacho"}
          </h1>
          <p className="text-lg font-semibold" data-testid="numero-hoja">
            {p.numero}
          </p>
          <p className="text-xs" data-testid="hoja-comprobante">
            Tienda web
            {p.comprobante
              ? ` · ${NOMBRE_TIPO_COMPROBANTE[p.comprobante.tipo]} ${p.comprobante.numero}`
              : ""}
          </p>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-4 py-4 text-sm">
        <div>
          <p className="text-xs uppercase">{recojo ? "Recoge" : "Entregar a"}</p>
          <p className="font-semibold" data-testid="hoja-destinatario">
            {p.cliente.nombre}
          </p>
          <p>Teléfono: {p.cliente.telefono}</p>
          <p>
            Documento: {p.cliente.numeroDocumento}
            {p.razonSocial ? ` · ${p.razonSocial}` : ""}
          </p>
        </div>
        <div>
          <p className="text-xs uppercase">{recojo ? "Tienda" : "Dirección"}</p>
          {recojo ? (
            <p className="font-semibold">{p.localRecojoNombre}</p>
          ) : (
            <>
              <p className="font-semibold" data-testid="hoja-direccion">
                {p.direccion}
              </p>
              {p.referencia && <p>Referencia: {p.referencia}</p>}
              <p data-testid="hoja-ubigeo">
                {p.destino ?? "Destino sin nombre"} · ubigeo {p.ubigeo}
              </p>
            </>
          )}
          <p>Sale de: {p.almacenOrigenNombre}</p>
        </div>
        {p.despacho && (
          <p className="col-span-2">
            <span className="font-semibold">{recojo ? "Entregado:" : "Despachado:"}</span>{" "}
            {formatoFechaHora(p.despacho.despachadoEn)}
            {p.despacho.courier ? ` · ${p.despacho.courier}` : ""}
            {p.despacho.guia ? ` · guía ${p.despacho.guia}` : ""}
          </p>
        )}
      </section>

      <table className="w-full border-collapse text-sm" data-testid="hoja-lineas">
        <thead>
          <tr className="border-y border-black text-left">
            <th className="py-2 pr-2">SKU</th>
            <th className="py-2 pr-2">Producto</th>
            <th className="w-24 py-2 text-right">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          {p.lineas.map((l) => (
            <tr key={l.skuId} className="border-b border-gray-400">
              <td className="py-1.5 pr-2 font-mono text-xs">{l.codigoSku}</td>
              <td className="py-1.5 pr-2">{l.descripcion}</td>
              <td className="py-1.5 text-right tabular-nums">{l.cantidad}</td>
            </tr>
          ))}
          <tr className="border-b border-black font-semibold">
            <td className="py-2" colSpan={2}>
              Total de unidades
            </td>
            <td className="py-2 text-right tabular-nums">{unidades}</td>
          </tr>
        </tbody>
      </table>

      <section
        className={`mt-16 grid gap-8 text-center text-xs ${recojo ? "grid-cols-2" : "grid-cols-3"}`}
      >
        {(recojo ? ["Entregó", "Recibió"] : ["Preparó", "Transportó", "Recibió"]).map((rol) => (
          <div key={rol}>
            <div className="border-t border-black pt-1">{rol}</div>
            <p className="mt-1 text-left">Nombre y DNI:</p>
          </div>
        ))}
      </section>

      <p className="mt-8 text-xs">
        Documento interno de Aspire. No lleva precios y no reemplaza a la guía de remisión
        electrónica.
      </p>
    </main>
  );
}
