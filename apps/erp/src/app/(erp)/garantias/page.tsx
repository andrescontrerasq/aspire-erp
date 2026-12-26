import {
  bandejaGarantias,
  esquemaFiltrosGarantias,
  puedeEnAlgunLocal,
  unidadesEnAlmacenGarantia,
  type EstadoCaso,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoFechaHora, NOMBRE_ESTADO_CASO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Garantías" };

const ESTADOS: EstadoCaso[] = ["recibido", "en_proveedor", "respondido", "cerrado", "anulado"];

// La bandeja de casos (garantias.md, sección 8). Operaciones y compras ven el caso sin el nombre
// ni el teléfono del cliente: `core` no se los entrega (11.3).
export default async function PaginaGarantias({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "garantias.ver")) return <SinPermiso />;
  const consulta = await searchParams;
  const parametro = (n: string) => (typeof consulta[n] === "string" ? consulta[n] : undefined);
  const filtros = esquemaFiltrosGarantias.safeParse({ estado: parametro("estado") || undefined });
  const estado = filtros.success ? filtros.data.estado : undefined;
  const vista = parametro("vista");
  const gestiona = puedeEnAlgunLocal(actor, "garantias.gestionar");
  const [todos, unidades] = await Promise.all([
    bandejaGarantias(actor, estado ? { estado } : {}),
    gestiona ? unidadesEnAlmacenGarantia(actor) : [],
  ]);
  const sinRecoger = todos.filter((c) => c.sinRecoger);
  const casos = vista === "sin_recoger" ? sinRecoger : todos;
  const olvidadas = unidades.filter((u) => u.olvidada);
  const veCliente = casos.some((c) => c.clienteNombre !== null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Garantías</h1>
        <div className="flex flex-wrap gap-2">
          {puedeEnAlgunLocal(actor, "series.consultar") && (
            <Link href="/garantias/consulta" className={variantesBoton()}>
              Consultar garantía
            </Link>
          )}
          {gestiona && (
            <Link href="/garantias/almacen" className={variantesBoton({ variant: "outline" })}>
              Almacén de garantía
            </Link>
          )}
        </div>
      </div>

      {(olvidadas.length > 0 || sinRecoger.length > 0) && (
        <section
          className="space-y-2 rounded-xl border bg-card p-4"
          aria-label="Pendientes"
          data-testid="pendientes-garantia"
        >
          <h2 className="font-display text-lg font-bold text-aspire-azul">Pendientes</h2>
          <ul className="space-y-1 text-sm">
            {olvidadas.length > 0 && (
              <li data-testid="aviso-olvidadas">
                <Link
                  href="/garantias/almacen"
                  className="font-medium text-aspire-indigo hover:underline"
                >
                  {olvidadas.length === 1
                    ? "1 unidad olvidada"
                    : `${String(olvidadas.length)} unidades olvidadas`}
                </Link>{" "}
                en el almacén de garantía: llevan 60 días o más sin mandarse al proveedor.
              </li>
            )}
            {sinRecoger.length > 0 && (
              <li data-testid="aviso-sin-recoger">
                <Link
                  href="/garantias?vista=sin_recoger"
                  className="font-medium text-aspire-indigo hover:underline"
                >
                  {sinRecoger.length === 1
                    ? "1 caso sin recoger"
                    : `${String(sinRecoger.length)} casos sin recoger`}
                </Link>{" "}
                desde hace 90 días o más: hay que avisarle de nuevo al cliente.
              </li>
            )}
          </ul>
        </section>
      )}

      <nav aria-label="Filtrar por estado" className="flex flex-wrap gap-2 text-sm">
        <Link
          href="/garantias"
          aria-current={!estado && !vista ? "page" : undefined}
          className={cn(
            "rounded-full border px-3 py-1",
            !estado && !vista && "bg-secondary font-semibold text-aspire-azul",
          )}
        >
          Todos
        </Link>
        {ESTADOS.map((e) => (
          <Link
            key={e}
            href={`/garantias?estado=${e}`}
            aria-current={estado === e ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1",
              estado === e && "bg-secondary font-semibold text-aspire-azul",
            )}
          >
            {NOMBRE_ESTADO_CASO[e]}
          </Link>
        ))}
        {vista === "sin_recoger" && (
          <span className="rounded-full border bg-secondary px-3 py-1 font-semibold text-aspire-azul">
            Sin recoger
          </span>
        )}
      </nav>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Caso</th>
              <th className="px-4 py-3 font-semibold">Producto</th>
              <th className="px-4 py-3 font-semibold">Tienda</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 text-right font-semibold">Días</th>
              {veCliente && <th className="px-4 py-3 font-semibold">Cliente</th>}
            </tr>
          </thead>
          <tbody>
            {casos.map((c) => (
              <tr key={c.id} className="border-b last:border-0" data-testid={`caso-${c.numero}`}>
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link href={`/garantias/${c.id}`} className="text-aspire-indigo hover:underline">
                    {c.numero}
                  </Link>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {formatoFechaHora(c.recibidoEn)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {c.productoNombre}
                  {c.serie && (
                    <span className="block text-xs text-muted-foreground">S/N: {c.serie}</span>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{c.localNombre}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {NOMBRE_ESTADO_CASO[c.estado]}
                  {c.sinRecoger && (
                    <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                      Sin recoger
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">{c.proveedorNombre ?? "—"}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {c.estado === "cerrado" || c.estado === "anulado" ? "—" : c.diasAbierto}
                </td>
                {veCliente && (
                  <td className="px-4 py-3">
                    {c.clienteNombre ?? "—"}
                    {c.clienteTelefono && (
                      <span className="block text-xs text-muted-foreground">
                        {c.clienteTelefono}
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {casos.length === 0 && (
              <tr>
                <td
                  colSpan={veCliente ? 7 : 6}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  No hay casos de garantía{estado ? " en este estado" : ""}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!veCliente && casos.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Tu rol ve los casos sin el nombre ni el teléfono del cliente: no los necesitas para tratar
          con el proveedor.
        </p>
      )}
    </div>
  );
}
