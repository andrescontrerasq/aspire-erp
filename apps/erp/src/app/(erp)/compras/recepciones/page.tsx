import {
  esquemaFiltrosRecepciones,
  listarAlmacenes,
  listarProveedores,
  listarRecepciones,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, nombreAlmacen, NOMBRE_ESTADO_RECEPCION } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Recepciones" };

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/** Recepciones contra orden y compras sin orden (sección 8 de compras.md). */
export default async function PaginaRecepciones({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const crudo = await searchParams;
  // Listar proveedores pide `proveedores.gestionar` y los almacenes, `stock.ver`: el contador
  // filtra por estado y por las marcas.
  const almacenes = puedeEnAlgunLocal(actor, "stock.ver") ? await listarAlmacenes(actor) : [];
  // Sin el parámetro, el almacén de la tienda activa; «Todos» lo manda vacío (punto 29 de pos.md).
  const { activa } = await tiendaActiva(actor);
  const almacenActivo =
    crudo.almacenId === undefined && activa
      ? almacenes.find((a) => a.tipo === "normal" && a.localId === activa.id)
      : undefined;
  const filtros = esquemaFiltrosRecepciones.parse({
    estado: valor(crudo.estado),
    proveedorId: valor(crudo.proveedorId),
    almacenId: valor(crudo.almacenId) ?? almacenActivo?.id ?? null,
    sinFactura: valor(crudo.sinFactura) === "1",
    sinCreditoFiscal: valor(crudo.sinCreditoFiscal) === "1",
  });
  const gestiona = puedeEnAlgunLocal(actor, "compras.gestionar");
  const [recepciones, proveedores] = await Promise.all([
    listarRecepciones(actor, filtros),
    puedeEnAlgunLocal(actor, "proveedores.gestionar") ? listarProveedores(actor) : [],
  ]);
  const deCompra = almacenes.filter((a) => a.tipo === "normal");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Recepciones</h1>
        {gestiona && (
          <Link href="/compras/recepciones/nueva" className={variantesBoton()}>
            Compra sin orden
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-40">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_ESTADO_RECEPCION).map(([estado, nombre]) => (
              <option key={estado} value={estado}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        {proveedores.length > 0 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Proveedor</span>
            <Selector
              name="proveedorId"
              defaultValue={filtros.proveedorId ?? ""}
              className="w-72 max-w-full"
            >
              <option value="">Todos</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.razonSocial}
                </option>
              ))}
            </Selector>
          </label>
        )}
        {deCompra.length > 0 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Almacén</span>
            <Selector name="almacenId" defaultValue={filtros.almacenId ?? ""} className="w-48">
              <option value="">Todos</option>
              {deCompra.map((a) => (
                <option key={a.id} value={a.id}>
                  {nombreAlmacen(a)}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="sinFactura" value="1" defaultChecked={filtros.sinFactura} />
          Sin factura registrada
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            name="sinCreditoFiscal"
            value="1"
            defaultChecked={filtros.sinCreditoFiscal}
          />
          Sin crédito fiscal
        </label>
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Número</th>
              <th className="px-4 py-3 font-semibold">Fecha</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Local</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 font-semibold">Factura</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {recepciones.map((r) => (
              <tr
                key={r.id}
                className="border-b last:border-0"
                data-testid={`recepcion-${r.numero}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/compras/recepciones/${r.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {r.numero}
                  </Link>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {r.ordenCompraId ? "Contra una orden" : "Compra sin orden"}
                  </span>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{formatoFechaHora(r.fecha)}</td>
                <td className="px-4 py-3">{r.proveedor}</td>
                <td className="px-4 py-3">{r.local}</td>
                <td className="px-4 py-3 whitespace-nowrap">{NOMBRE_ESTADO_RECEPCION[r.estado]}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {!r.conCreditoFiscal
                    ? "Boleta o sin comprobante"
                    : r.conFactura
                      ? "Registrada"
                      : r.estado === "liberada"
                        ? "Sin registrar"
                        : "—"}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(r.total)}
                </td>
              </tr>
            ))}
            {recepciones.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No hay recepciones con estos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {recepciones.length === 200 && (
        <p className="text-xs text-muted-foreground">
          Se muestran las 200 más recientes. Filtra por estado, proveedor o almacén para ver otras.
        </p>
      )}
    </div>
  );
}
