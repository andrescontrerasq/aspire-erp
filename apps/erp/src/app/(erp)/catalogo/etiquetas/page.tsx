import { esErrorDeNegocio, obtenerProducto, puedeEnAlgunLocal } from "@aspire/core";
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

  // Desde la ficha: llega `?producto=<id>` y se cargan sus SKUs activos con 1 copia.
  const productoId = z.uuid().safeParse((await searchParams).producto);
  let iniciales: FilaEtiqueta[] = [];
  if (productoId.success) {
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
      <SelectorEtiquetas iniciales={iniciales} />
    </div>
  );
}
