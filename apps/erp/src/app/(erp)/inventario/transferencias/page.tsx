import {
  esquemaFiltrosTransferencias,
  listarTransferencias,
  puedeEnAlgunLocal,
  unidadesEnTransito,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import {
  formatoFechaHora,
  NOMBRE_ESTADO_TRANSFERENCIA,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Transferencias" };

export default async function PaginaTransferencias({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const ve =
    puedeEnAlgunLocal(actor, "transferencias.gestionar") ||
    puedeEnAlgunLocal(actor, "transferencias.recibir");
  if (!ve) return <SinPermiso />;

  const crudo = await searchParams;
  const estado = Array.isArray(crudo.estado) ? crudo.estado[0] : crudo.estado;
  const filtros = esquemaFiltrosTransferencias.parse({
    estado: estado === undefined ? "pendientes" : estado === "todas" ? null : estado,
  });
  const [transferencias, enTransito] = await Promise.all([
    listarTransferencias(actor, filtros),
    unidadesEnTransito(actor),
  ]);
  const crea = puedeEnAlgunLocal(actor, "transferencias.gestionar");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Transferencias</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Mercadería entre almacenes: sale al enviar, viaja en tránsito y entra al recibir.
            {enTransito > 0 &&
              ` Ahora hay ${enTransito === 1 ? "1 unidad" : `${String(enTransito)} unidades`} en tránsito.`}
          </p>
        </div>
        {crea && (
          <Link href="/inventario/transferencias/nueva" className={variantesBoton()}>
            Nueva transferencia
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? "todas"} className="w-52">
            <option value="pendientes">Pendientes (borrador y en camino)</option>
            <option value="enviada">En camino</option>
            <option value="recibida">Recibidas</option>
            <option value="recibida_con_diferencias">Recibidas con diferencias</option>
            <option value="anulada">Anuladas</option>
            <option value="todas">Todas</option>
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Número</th>
              <th className="px-4 py-3 font-semibold">Origen</th>
              <th className="px-4 py-3 font-semibold">Destino</th>
              <th className="px-4 py-3 font-semibold">Creada</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {transferencias.map((t) => (
              <tr
                key={t.id}
                className="border-b last:border-0"
                data-testid={`transferencia-${t.numero}`}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/inventario/transferencias/${t.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {t.numero}
                  </Link>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{nombreAlmacen(t.origen)}</td>
                <td className="px-4 py-3 whitespace-nowrap">{nombreAlmacen(t.destino)}</td>
                <td className="px-4 py-3">
                  {t.creadoPor}
                  <span className="block text-xs text-muted-foreground">
                    {formatoFechaHora(t.creadoEn)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 text-xs font-semibold",
                      t.estado === "borrador" || t.estado === "enviada"
                        ? "bg-aspire-lavanda text-aspire-azul"
                        : t.estado === "anulada"
                          ? "bg-secondary text-muted-foreground"
                          : "bg-success text-success-foreground",
                    )}
                  >
                    {NOMBRE_ESTADO_TRANSFERENCIA[t.estado]}
                  </span>
                  {t.porRecibir && (
                    <span className="ml-2 text-xs font-semibold text-aspire-indigo">
                      Te toca recibirla
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {transferencias.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  No hay transferencias con ese filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
