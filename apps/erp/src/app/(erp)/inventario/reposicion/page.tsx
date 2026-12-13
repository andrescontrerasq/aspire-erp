import {
  consultarReposicion,
  detalleSugerencia,
  esquemaFiltrosReposicion,
  listarSinMinimoConVentas,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { BotonAccion } from "@/componentes/boton-accion";
import { Selector } from "@/componentes/campos";
import { formatoCosto } from "@/componentes/formatos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearOrdenSugerida, accionCrearTransferenciaSugerida } from "./acciones";

export const metadata: Metadata = { title: "Reposición" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

function Insignia({ texto, tono }: { texto: string; tono: "rojo" | "azul" }) {
  return (
    <span
      className={
        tono === "rojo"
          ? "rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive"
          : "rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold text-aspire-indigo"
      }
    >
      {texto}
    </span>
  );
}

export default async function PaginaReposicion({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.stock")) return <SinPermiso />;

  const crudo = await searchParams;
  const filtros = esquemaFiltrosReposicion.parse({ almacenId: valor(crudo.almacenId) });
  const verSinMinimo = valor(crudo.sinMinimo) === "1";
  const [vista, sinMinimo] = await Promise.all([
    consultarReposicion(actor, filtros),
    verSinMinimo ? listarSinMinimoConVentas(actor, filtros) : Promise.resolve(null),
  ]);
  const sugerencia = detalleSugerencia(vista);
  const puedeTransferir = puedeEnAlgunLocal(actor, "transferencias.gestionar");
  const puedeComprar = puedeEnAlgunLocal(actor, "compras.gestionar");
  const parametros = new URLSearchParams();
  if (filtros.almacenId) parametros.set("almacenId", filtros.almacenId);
  if (verSinMinimo) parametros.set("sinMinimo", "1");
  const hayAlgunaSugerencia = sugerencia.transferencias.length + sugerencia.compras.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Reposición</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Lo que está por debajo de su mínimo, qué mover entre almacenes y qué comprar. Lo
            sugerido nunca mueve stock: crea un borrador que revisas y envías por el flujo de
            siempre.
          </p>
        </div>
        <a
          href={`/inventario/reposicion/excel?${parametros.toString()}`}
          className={variantesBoton({ variant: "outline" })}
        >
          Exportar a Excel
        </a>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Almacén</span>
          <Selector name="almacenId" defaultValue={filtros.almacenId ?? ""} className="w-56">
            <option value="">Todos</option>
            {vista.almacenes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.local} · {a.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="sinMinimo"
            value="1"
            defaultChecked={verSinMinimo}
            className="size-4"
          />
          Sin mínimo con ventas
        </label>
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </form>

      <section aria-label="Bajo mínimo" className="space-y-2">
        <h2
          className="font-display text-lg font-bold text-aspire-azul"
          data-testid="total-bajo-minimo"
        >
          {vista.filas.length === 1
            ? "1 SKU bajo mínimo"
            : `${String(vista.filas.length)} SKU bajo mínimo`}
        </h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-xs md:text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-2 py-3 font-semibold">SKU</th>
                <th className="px-2 py-3 font-semibold">Producto</th>
                <th className="px-2 py-3 font-semibold">Talla</th>
                <th className="px-2 py-3 font-semibold">Color</th>
                <th className="px-2 py-3 font-semibold">Almacén</th>
                <th className="px-2 py-3 text-right font-semibold">Disponible</th>
                <th className="px-2 py-3 text-right font-semibold">Reservado</th>
                <th className="px-2 py-3 text-right font-semibold">En camino</th>
                <th className="px-2 py-3 text-right font-semibold">Mínimo</th>
                <th className="px-2 py-3 text-right font-semibold">Objetivo</th>
                <th className="px-2 py-3 text-right font-semibold">Faltante</th>
                <th className="px-2 py-3 font-semibold">Estado</th>
              </tr>
            </thead>
            <tbody>
              {vista.filas.map((f) => (
                <tr
                  key={`${f.almacenId}:${f.skuId}`}
                  className="border-b last:border-0"
                  data-testid={`reposicion-${f.codigoSku}-${f.local}`}
                >
                  <td className="whitespace-nowrap px-2 py-3 font-medium">
                    <Link
                      href={`/inventario/kardex?skuId=${f.skuId}&almacenId=${f.almacenId}`}
                      className="text-aspire-indigo hover:underline"
                    >
                      {f.codigoSku}
                    </Link>
                  </td>
                  <td className="px-2 py-3">{f.producto}</td>
                  <td className="px-2 py-3">{f.talla ?? "—"}</td>
                  <td className="px-2 py-3">{f.color ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-3">{f.local}</td>
                  <td className="px-2 py-3 text-right font-semibold tabular-nums">
                    {f.disponible}
                  </td>
                  <td className="px-2 py-3 text-right tabular-nums">{f.reservado}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{f.enCamino}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{f.minimo}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{f.objetivo}</td>
                  <td className="px-2 py-3 text-right font-semibold tabular-nums">{f.faltante}</td>
                  <td className="space-x-1 whitespace-nowrap px-2 py-3">
                    {f.agotado && <Insignia texto="Agotado" tono="rojo" />}
                    {f.cubiertoEnCamino && <Insignia texto="En camino" tono="azul" />}
                  </td>
                </tr>
              ))}
              {vista.filas.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-muted-foreground">
                    Nada está por debajo de su mínimo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Sugerencia" className="space-y-4">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Qué hacer</h2>
        {!hayAlgunaSugerencia && (
          <p className="text-sm text-muted-foreground">
            No hay nada que transferir ni comprar: lo que falta ya viene en camino.
          </p>
        )}

        {sugerencia.transferencias.map((t) => (
          <div
            key={`${t.origenAlmacenId}:${t.destinoAlmacenId}`}
            className="space-y-3 rounded-xl border bg-card p-4"
            data-testid={`sugerencia-transferencia-${t.destino.split(" ")[0] ?? ""}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">
                  Transferir de {t.origen} a {t.destino}
                </h3>
                <p className="text-sm text-muted-foreground">
                  Antes de comprar: el origen tiene de sobra (queda con su mínimo).
                </p>
              </div>
              {puedeTransferir && (
                <BotonAccion
                  accion={accionCrearTransferenciaSugerida.bind(
                    null,
                    t.origenAlmacenId,
                    t.destinoAlmacenId,
                  )}
                  variante="default"
                  tamano="sm"
                >
                  Crear transferencia
                </BotonAccion>
              )}
            </div>
            <ul className="divide-y text-sm">
              {t.lineas.map((l) => (
                <li key={l.skuId} className="flex justify-between gap-3 py-1.5">
                  <span>
                    <span className="font-medium">{l.codigoSku}</span>{" "}
                    <span className="text-muted-foreground">{l.descripcion}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{l.cantidad}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {sugerencia.compras.map((c) => (
          <div
            key={c.proveedorId ?? "sin-proveedor"}
            className="space-y-3 rounded-xl border bg-card p-4"
            data-testid={`sugerencia-compra-${c.proveedorId ?? "sin-proveedor"}`}
          >
            <h3 className="font-semibold">
              Comprar a {c.proveedor ?? "— sin proveedor (nunca se compró)"}
            </h3>
            {c.grupos.map((g) => (
              <div key={g.almacenDestinoId} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-medium">Destino: {g.destino}</p>
                  {puedeComprar && c.proveedorId !== null && (
                    <BotonAccion
                      accion={accionCrearOrdenSugerida.bind(
                        null,
                        c.proveedorId,
                        g.almacenDestinoId,
                      )}
                      variante="default"
                      tamano="sm"
                    >
                      Crear orden de compra
                    </BotonAccion>
                  )}
                  {puedeComprar && c.proveedorId === null && (
                    <Link
                      href="/compras/ordenes/nueva"
                      className={variantesBoton({ variant: "outline", size: "sm" })}
                    >
                      Armar la orden en Compras
                    </Link>
                  )}
                </div>
                <ul className="divide-y text-sm">
                  {g.lineas.map((l) => (
                    <li key={l.skuId} className="flex justify-between gap-3 py-1.5">
                      <span>
                        <span className="font-medium">{l.codigoSku}</span>{" "}
                        <span className="text-muted-foreground">{l.descripcion}</span>
                      </span>
                      <span className="tabular-nums">
                        {vista.conCostos && l.costoReferencia !== null && (
                          <span className="mr-4 text-muted-foreground">
                            ref. {formatoCosto(l.costoReferencia)} sin IGV
                          </span>
                        )}
                        <span className="font-semibold">{l.cantidad}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
        {puedeComprar && (
          <p className="text-xs text-muted-foreground">
            Una orden de compra tiene un solo almacén de destino: si un proveedor surte a dos
            almacenes, salen dos borradores.
          </p>
        )}
      </section>

      {sinMinimo && (
        <section aria-label="Sin mínimo con ventas" className="space-y-2">
          <h2 className="font-display text-lg font-bold text-aspire-azul">
            Sin mínimo, con ventas en los últimos 90 días
          </h2>
          <p className="text-sm text-muted-foreground">
            Productos que se venden en un almacén donde aún no tienen mínimo. Define el mínimo en
            «Stock mínimo».
          </p>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm" data-testid="sin-minimo">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-2 py-3 font-semibold">SKU</th>
                  <th className="px-2 py-3 font-semibold">Producto</th>
                  <th className="px-2 py-3 font-semibold">Talla</th>
                  <th className="px-2 py-3 font-semibold">Color</th>
                  <th className="px-2 py-3 font-semibold">Almacén</th>
                  <th className="px-2 py-3 text-right font-semibold">Vendidas</th>
                </tr>
              </thead>
              <tbody>
                {sinMinimo.map((f) => (
                  <tr
                    key={`${f.almacenId}:${f.skuId}`}
                    className="border-b last:border-0"
                    data-testid={`sin-minimo-${f.codigoSku}-${f.local}`}
                  >
                    <td className="whitespace-nowrap px-2 py-3 font-medium">{f.codigoSku}</td>
                    <td className="px-2 py-3">{f.producto}</td>
                    <td className="px-2 py-3">{f.talla ?? "—"}</td>
                    <td className="px-2 py-3">{f.color ?? "—"}</td>
                    <td className="px-2 py-3">{f.local}</td>
                    <td className="px-2 py-3 text-right font-semibold tabular-nums">
                      {f.unidades}
                    </td>
                  </tr>
                ))}
                {sinMinimo.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      Todo lo que se vendió ya tiene mínimo.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
