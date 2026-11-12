import {
  esErrorDeNegocio,
  listarListas,
  obtenerProducto,
  preciosDeProducto,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarEscalas } from "../acciones";
import { CamposEscalas } from "../campos-escalas";
import { SelectorLista, elegirLista } from "../selector-lista";

export const metadata: Metadata = { title: "Precios del producto" };

export default async function PaginaPreciosProducto({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "precios.gestionar")) return <SinPermiso />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const producto = await obtenerProducto(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "PRODUCTO_NO_EXISTE") notFound();
    throw error;
  });
  const listas = await listarListas(actor);
  const pedida = (await searchParams).lista;
  const lista = elegirLista(listas, Array.isArray(pedida) ? pedida[0] : pedida);
  const skus = await preciosDeProducto(actor, producto.id, lista.id);
  const activos = skus.filter((s) => s.activo);
  const esBase = lista.tipo === "base";

  return (
    <div className="space-y-6">
      <Link
        href={`/catalogo/precios?lista=${lista.id}`}
        className="text-sm text-aspire-indigo hover:underline"
      >
        ← Precios
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {producto.nombre}{" "}
        <span className="text-base font-semibold text-muted-foreground">{producto.codigo}</span>
      </h1>
      <SelectorLista listas={listas} actual={lista.id} />
      <p className="max-w-2xl text-sm text-muted-foreground">
        {esBase
          ? "Lista base: todos los SKUs necesitan precio desde 1 unidad. Una escala mayor nunca puede costar más que una menor."
          : "Lista especial: solo los SKUs con precio aquí usan esta lista; si la escala de la lista base da un precio menor, se cobra el menor. Deja todo vacío para quitarle el precio especial a un SKU."}{" "}
        Los cambios rigen desde ahora y el precio anterior queda en el historial.
      </p>

      {activos.length > 1 && (
        <Tarjeta titulo={`Mismo precio para los ${String(activos.length)} SKUs activos`}>
          <FormularioAccion
            accion={accionGuardarEscalas.bind(
              null,
              lista.id,
              producto.id,
              activos.map((s) => s.id),
            )}
            boton="Aplicar a todos"
            className="grid gap-3"
          >
            <CamposEscalas valores={activos[0]?.escalas ?? []} prefijo="Todos" />
          </FormularioAccion>
        </Tarjeta>
      )}

      <Tarjeta titulo="Por SKU">
        <div className="divide-y">
          {skus.map((s) => (
            <section
              key={s.id}
              className="grid gap-4 py-4 first:pt-0 last:pb-0 md:grid-cols-[14rem_1fr]"
              data-testid={`precios-sku-${s.codigoSku}`}
            >
              <div className="text-sm">
                <p className="font-semibold">{s.codigoSku}</p>
                <p className="text-muted-foreground">
                  {[s.talla, s.color].filter(Boolean).join(" · ") || "—"}
                  {!s.activo && " · inactivo"}
                </p>
                <p className="mt-2" data-testid="vigentes">
                  {s.escalas.length
                    ? s.escalas
                        .map((e) => `${String(e.cantidadMinima)}+ → S/ ${e.precio}`)
                        .join(" · ")
                    : "Sin precio en esta lista"}
                </p>
              </div>
              <div className="space-y-3">
                <FormularioAccion
                  accion={accionGuardarEscalas.bind(null, lista.id, producto.id, [s.id])}
                  boton="Guardar"
                  variante="outline"
                  tamano="sm"
                  className="grid gap-3"
                >
                  <CamposEscalas valores={s.escalas} prefijo={s.codigoSku} />
                </FormularioAccion>
                {s.historial.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-aspire-indigo">
                      Historial ({s.historial.length})
                    </summary>
                    <table className="mt-2 text-xs">
                      <thead className="text-left text-muted-foreground">
                        <tr>
                          <th className="pr-4 font-semibold">Desde</th>
                          <th className="pr-4 font-semibold">Precio</th>
                          <th className="pr-4 font-semibold">Vigente desde</th>
                          <th className="font-semibold">Hasta</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.historial.map((h, i) => (
                          <tr key={i}>
                            <td className="pr-4">{h.cantidadMinima}+</td>
                            <td className="pr-4 tabular-nums">S/ {h.precio}</td>
                            <td className="pr-4">{formatoFechaHora(h.vigenteDesde)}</td>
                            <td>{h.vigenteHasta ? formatoFechaHora(h.vigenteHasta) : "Vigente"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
              </div>
            </section>
          ))}
        </div>
      </Tarjeta>
    </div>
  );
}
