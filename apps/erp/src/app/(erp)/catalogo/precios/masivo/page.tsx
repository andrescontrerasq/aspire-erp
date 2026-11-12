import {
  esquemaCambioMasivo,
  listarCategorias,
  listarListas,
  listarMarcas,
  previsualizarCambioMasivo,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAplicarMasivo } from "../acciones";
import { elegirLista } from "../selector-lista";

export const metadata: Metadata = { title: "Cambio masivo de precios" };

function uno(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x.trim() : null;
}

export default async function PaginaCambioMasivo({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "precios.gestionar")) return <SinPermiso />;

  const crudo = await searchParams;
  const [listas, categorias, marcas] = await Promise.all([
    listarListas(actor),
    listarCategorias(actor),
    listarMarcas(actor),
  ]);
  const lista = elegirLista(listas, uno(crudo.listaId) ?? undefined);
  const pedido = esquemaCambioMasivo.safeParse({
    listaId: lista.id,
    categoriaId: uno(crudo.categoriaId),
    marcaId: uno(crudo.marcaId),
    porcentaje: uno(crudo.porcentaje) ?? "",
    a90: uno(crudo.a90) === "1",
  });
  const vista =
    pedido.success && uno(crudo.porcentaje)
      ? await previsualizarCambioMasivo(actor, pedido.data)
      : null;
  const errorPedido =
    !pedido.success && uno(crudo.porcentaje) ? pedido.error.issues[0]?.message : undefined;

  return (
    <div className="space-y-6">
      <Link href="/catalogo/precios" className="text-sm text-aspire-indigo hover:underline">
        ← Precios
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Cambio masivo de precios</h1>

      <Tarjeta titulo="1. Qué cambiar">
        <form className="grid max-w-3xl gap-4" aria-label="Cambio masivo">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Lista</span>
              <Selector name="listaId" defaultValue={lista.id} className="w-56">
                {listas
                  .filter((l) => l.activo)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.nombre}
                    </option>
                  ))}
              </Selector>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Categoría</span>
              <Selector
                name="categoriaId"
                defaultValue={uno(crudo.categoriaId) ?? ""}
                className="w-48"
              >
                <option value="">Todas</option>
                {categorias.flatMap((c) => [
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>,
                  ...c.hijas.map((h) => (
                    <option key={h.id} value={h.id}>
                      {"  "}
                      {h.nombre}
                    </option>
                  )),
                ])}
              </Selector>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Marca</span>
              <Selector name="marcaId" defaultValue={uno(crudo.marcaId) ?? ""} className="w-44">
                <option value="">Todas</option>
                {marcas.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nombre}
                  </option>
                ))}
              </Selector>
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Porcentaje</span>
              <Input
                name="porcentaje"
                defaultValue={uno(crudo.porcentaje) ?? ""}
                placeholder="10 o -5"
                inputMode="decimal"
                className="w-28"
              />
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input
                type="checkbox"
                name="a90"
                value="1"
                defaultChecked={uno(crudo.a90) === "1"}
                className="size-4 accent-aspire-azul"
              />
              Redondear a .90
            </label>
            <Button type="submit" variant="outline">
              Ver vista previa
            </Button>
          </div>
          {errorPedido && (
            <p
              role="alert"
              data-testid="mensaje-error"
              className="text-sm font-semibold text-destructive"
            >
              {errorPedido}
            </p>
          )}
        </form>
      </Tarjeta>

      {vista && pedido.success && (
        <Tarjeta titulo={`2. Vista previa: ${String(vista.filas.length)} precios`}>
          {vista.errores.length > 0 && (
            <ul
              role="alert"
              data-testid="errores-masivo"
              className="mb-4 space-y-1 rounded-md bg-secondary p-3 text-sm text-destructive"
            >
              {vista.errores.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          <div className="mb-4 max-h-96 overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 border-b bg-card text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-semibold">SKU</th>
                  <th className="py-2 pr-4 font-semibold">Producto</th>
                  <th className="py-2 pr-4 text-right font-semibold">Desde</th>
                  <th className="py-2 pr-4 text-right font-semibold">Actual</th>
                  <th className="py-2 text-right font-semibold">Nuevo</th>
                </tr>
              </thead>
              <tbody>
                {vista.filas.map((f) => (
                  <tr
                    key={`${f.skuId}-${String(f.cantidadMinima)}`}
                    className="border-b last:border-0"
                    data-testid={`masivo-${f.codigoSku}-${String(f.cantidadMinima)}`}
                  >
                    <td className="py-2 pr-4 font-medium">{f.codigoSku}</td>
                    <td className="py-2 pr-4">{f.producto}</td>
                    <td className="py-2 pr-4 text-right">{f.cantidadMinima}+</td>
                    <td className="py-2 pr-4 text-right tabular-nums">S/ {f.actual}</td>
                    <td className="py-2 text-right font-semibold tabular-nums">S/ {f.nuevo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {vista.errores.length === 0 && vista.filas.length > 0 && (
            <FormularioAccion
              accion={accionAplicarMasivo}
              boton="Confirmar y aplicar"
              className="grid gap-3"
            >
              <input type="hidden" name="listaId" value={pedido.data.listaId} />
              <input type="hidden" name="categoriaId" value={pedido.data.categoriaId ?? ""} />
              <input type="hidden" name="marcaId" value={pedido.data.marcaId ?? ""} />
              <input type="hidden" name="porcentaje" value={pedido.data.porcentaje} />
              <input type="hidden" name="a90" value={pedido.data.a90 ? "1" : "0"} />
              <p className="text-sm text-muted-foreground">
                Los precios nuevos rigen desde ahora; los anteriores quedan en el historial.
              </p>
            </FormularioAccion>
          )}
        </Tarjeta>
      )}
    </div>
  );
}
