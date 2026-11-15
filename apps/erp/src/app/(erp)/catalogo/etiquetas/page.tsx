import {
  esErrorDeNegocio,
  MAX_COPIAS_POR_SKU,
  obtenerProducto,
  obtenerRecepcionParaEtiquetas,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import { z } from "zod";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { SelectorEtiquetas, type FilaEtiqueta } from "./selector";

export const metadata: Metadata = { title: "Etiquetas" };

export default async function PaginaEtiquetas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "etiquetas.imprimir")) return <SinPermiso />;

  const consulta = await searchParams;
  // Desde la ficha: llega `?producto=<id>` y se cargan sus SKUs activos con 1 copia.
  const productoId = z.uuid().safeParse(consulta.producto);
  // Desde una recepción: `?recepcion=<id>` y una copia por unidad que entró.
  const recepcionId = z.uuid().safeParse(consulta.recepcion);
  let iniciales: FilaEtiqueta[] = [];
  let deRecepcion: { numero: string; recortadas: boolean } | null = null;
  let errorRecepcion: string | null = null;
  if (recepcionId.success) {
    const r = await obtenerRecepcionParaEtiquetas(actor, recepcionId.data).catch(
      (error: unknown) => {
        if (!esErrorDeNegocio(error)) throw error;
        return error;
      },
    );
    if (esErrorDeNegocio(r)) {
      errorRecepcion = r.message;
    } else {
      deRecepcion = {
        numero: r.numero,
        recortadas: r.lineas.some((l) => l.unidades > MAX_COPIAS_POR_SKU),
      };
      iniciales = r.lineas.map((l) => ({
        skuId: l.skuId,
        codigoSku: l.codigoSku,
        producto: l.producto,
        detalle: [l.talla, l.color].filter((x): x is string => x !== null && x !== "").join(" · "),
        precioBase: l.precioBase,
        copias: Math.min(l.unidades, MAX_COPIAS_POR_SKU),
      }));
    }
  } else if (productoId.success) {
    const producto = await obtenerProducto(actor, productoId.data).catch((error: unknown) => {
      if (esErrorDeNegocio(error) && error.codigo === "PRODUCTO_NO_EXISTE") return null;
      throw error;
    });
    iniciales = (producto?.skus ?? [])
      .filter((s) => s.activo)
      .map((s) => ({
        skuId: s.id,
        codigoSku: s.codigoSku,
        producto: producto?.nombre ?? "",
        detalle: [s.talla, s.color].filter((x): x is string => x !== null && x !== "").join(" · "),
        precioBase: s.precioBase,
        copias: 1,
      }));
  }

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Etiquetas</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Elige los SKUs y cuántas etiquetas de cada uno. La vista previa se abre en otra pestaña,
        lista para imprimir en la Xprinter.
      </p>
      {errorRecepcion && (
        <p
          role="alert"
          data-testid="mensaje-error"
          className="text-sm font-semibold text-destructive"
        >
          {errorRecepcion}
        </p>
      )}
      {deRecepcion && (
        <p
          className="max-w-2xl rounded-md border bg-card px-3 py-2 text-sm"
          data-testid="de-recepcion"
        >
          Etiquetas de la recepción <span className="font-semibold">{deRecepcion.numero}</span>: una
          por unidad que entró.
          {deRecepcion.recortadas &&
            ` Se imprimen hasta ${String(MAX_COPIAS_POR_SKU)} por SKU a la vez: imprime el resto después.`}
        </p>
      )}
      <SelectorEtiquetas iniciales={iniciales} />
    </div>
  );
}
