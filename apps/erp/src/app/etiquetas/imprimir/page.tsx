import { anchoFila, esErrorDeNegocio, prepararEtiquetas, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { ZodError } from "zod";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { BotonImprimir } from "../boton-imprimir";
import { HojaEtiquetas } from "../hoja";

export const metadata: Metadata = { title: "Imprimir etiquetas" };

/** `?s=<skuId>:<copias>,<skuId>:<copias>` → pedido. La validación fina la hace `core`. */
function leerPedido(s: string | string[] | undefined) {
  const texto = Array.isArray(s) ? (s[0] ?? "") : (s ?? "");
  return texto
    .split(",")
    .filter((p) => p !== "")
    .map((parte) => {
      const [skuId = "", copias = ""] = parte.split(":");
      return { skuId, copias: /^\d+$/.test(copias) ? Number(copias) : Number.NaN };
    });
}

export default async function PaginaImprimirEtiquetas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "etiquetas.imprimir")) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }

  let resultado: Awaited<ReturnType<typeof prepararEtiquetas>>;
  try {
    resultado = await prepararEtiquetas(actor, leerPedido((await searchParams).s));
  } catch (error) {
    if (!esErrorDeNegocio(error) && !(error instanceof ZodError)) {
      throw error;
    }
    return (
      <main className="space-y-4 p-8">
        <p role="alert" data-testid="mensaje-error" className="font-semibold text-destructive">
          {esErrorDeNegocio(error) ? error.message : "El pedido de etiquetas no es válido."}
        </p>
        <Link href="/catalogo/etiquetas" className="text-sm text-aspire-indigo hover:underline">
          ← Volver a Etiquetas
        </Link>
      </main>
    );
  }

  const { etiquetas, omitidos, formato } = resultado;
  const filas = Math.ceil(etiquetas.length / formato.columnas);
  return (
    <main>
      <div className="no-imprimir space-y-3 border-b bg-card p-6">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-display text-xl font-bold text-aspire-azul">
            {etiquetas.length} {etiquetas.length === 1 ? "etiqueta" : "etiquetas"} en {filas}{" "}
            {filas === 1 ? "fila" : "filas"} de {anchoFila(formato)} × {formato.altoMm} mm
          </h1>
          {etiquetas.length > 0 && <BotonImprimir />}
          <Link href="/catalogo/etiquetas" className="text-sm text-aspire-indigo hover:underline">
            ← Volver a Etiquetas
          </Link>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          En el cuadro de impresión elige la Xprinter, tamaño de papel igual a una fila del rollo (
          {anchoFila(formato)} × {formato.altoMm} mm), márgenes «Ninguno» y escala 100 %. Desactiva
          encabezados y pies de página.
        </p>
        {omitidos.length > 0 && (
          <ul
            data-testid="etiquetas-omitidas"
            className="space-y-1 rounded-md bg-secondary p-3 text-sm text-destructive"
          >
            {omitidos.map((o) => (
              <li key={o.skuId}>No se imprime: {o.motivo}</li>
            ))}
          </ul>
        )}
      </div>
      <HojaEtiquetas etiquetas={etiquetas} formato={formato} />
    </main>
  );
}
