import { detalleCasoGarantia, esErrorDeNegocio } from "@aspire/core";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoFecha, formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../../../etiquetas/boton-imprimir";
import { ESTILOS_ROLLO } from "../../rollo";

export const metadata: Metadata = { title: "Constancia de garantía" };

// La constancia que se le entrega al cliente al recibir su producto (garantias.md, sección 8):
// número del caso, producto, serie, falla, accesorios, fecha y plazo estimado. Sin precios.
// A4 o rollo de 80 mm (`?formato=rollo`).
export default async function HojaGarantia({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ formato?: string | string[] }>;
}) {
  const { actor } = await requerirSesion();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const c = await detalleCasoGarantia(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "CASO_NO_EXISTE") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  });
  if (!c) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const rollo = (await searchParams).formato === "rollo";
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const cliente = c.clienteNombre ? `${c.clienteNombre} · ${c.clienteTelefono ?? ""}` : null;

  const contenido = (
    <>
      <div className="centro">
        <Logo className="mx-auto h-7" />
        <p className="fuerte" style={{ marginTop: "2mm" }}>
          CONSTANCIA DE GARANTÍA
        </p>
        <p className="grande" data-testid="constancia-numero">
          {c.numero}
        </p>
        <p>{c.local}</p>
      </div>
      <div className="separador" />
      <p>
        <span className="fuerte">Recibido:</span> {formatoFechaHora(c.createdAt)}
      </p>
      {cliente && (
        <p>
          <span className="fuerte">Cliente:</span> {cliente}
        </p>
      )}
      <p>
        <span className="fuerte">Producto:</span> {c.producto}
        {c.cantidad > 1 && ` × ${String(c.cantidad)}`}
      </p>
      {c.serie && (
        <p>
          <span className="fuerte">S/N:</span> {c.serie}
        </p>
      )}
      {c.comprobante && (
        <p>
          <span className="fuerte">Comprobante de compra:</span> {c.comprobante}
        </p>
      )}
      {c.venceGarantia && (
        <p>
          <span className="fuerte">Garantía hasta:</span> {formatoFecha(c.venceGarantia)}
        </p>
      )}
      <p>
        <span className="fuerte">Falla:</span> {c.falla}
      </p>
      <p>
        <span className="fuerte">Accesorios y estado:</span> {c.accesorios || "Sin accesorios"}
      </p>
      <div className="separador" />
      <p className="politica">
        Conserva esta constancia: la necesitas para recoger tu producto. Te avisaremos al teléfono
        que nos dejaste cuando haya una respuesta. El plazo depende del proveedor o del servicio
        técnico.
      </p>
      <div className="firma">
        <div className="separador" />
        <p className="centro">Firma de quien recibe</p>
      </div>
    </>
  );

  return (
    <main className="min-h-dvh bg-white text-black">
      <style nonce={nonce}>{ESTILOS_ROLLO}</style>
      <div className="no-imprimir mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-4 p-6 text-sm">
        <Link href={`/garantias/${c.id}`} className="hover:underline">
          Volver a {c.numero}
        </Link>
        <a
          href={`/hojas/garantia/${c.id}${rollo ? "" : "?formato=rollo"}`}
          className="hover:underline"
          data-testid="cambiar-formato"
        >
          {rollo ? "Ver en A4" : "Ver en rollo de 80 mm"}
        </a>
        <BotonImprimir />
      </div>
      {rollo ? (
        <article className="ticket" data-testid="constancia-hoja">
          {contenido}
        </article>
      ) : (
        <article
          className="mx-auto max-w-[210mm] space-y-2 p-8 text-sm print:p-0"
          data-testid="constancia-hoja"
        >
          {contenido}
        </article>
      )}
    </main>
  );
}
