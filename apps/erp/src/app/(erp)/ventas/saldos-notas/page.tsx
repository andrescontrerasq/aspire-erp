import {
  ESTADOS_SALDO_LISTA,
  esquemaFiltrosSaldos,
  LIMITE_REPORTE_DEVOLUCIONES,
  listarSaldosNotas,
  localesPermitidos,
  puedeEnAlgunLocal,
  type EstadoSaldoLista,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, ultimoDiaDeSaldo } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Saldos de notas de crédito" };

const NOMBRE_ESTADO: Record<EstadoSaldoLista, string> = {
  vigente: "Vigentes",
  usada: "Usados",
  vencida: "Vencidos",
};

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

// «Saldos de notas de crédito» (docs/modulos/pos.md, pantalla 12; entrega C5): vigentes, usados y
// vencidos, para la encargada y el contador. Lo autoriza `core` (`reportes.ventas`; la
// encargada, solo su tienda). Las reembolsadas por falla no dejaron saldo y no salen.
export default async function PaginaSaldosNotas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.ventas")) return <SinPermiso />;

  const crudo = await searchParams;
  const { tiendas, activa } = await tiendaActiva(actor);
  // Sin el parámetro, la tienda activa y sin límite de fechas (los vigentes son pocos).
  const filtros = esquemaFiltrosSaldos.parse({
    localId: crudo.localId === undefined ? (activa?.id ?? null) : valor(crudo.localId),
    estado: valor(crudo.estado) ?? "vigente",
    desde: valor(crudo.desde),
    hasta: valor(crudo.hasta),
  });
  // Una tienda que no es suya (URL a mano) cae a las que puede ver.
  const localId = tiendas.some((t) => t.id === filtros.localId) ? filtros.localId : null;
  const { totales, notas } = await listarSaldosNotas(actor, { ...filtros, localId });
  // La nota impresa pide `comprobantes.ver` (el gerente y operaciones no lo tienen).
  const verNota = localesPermitidos(actor, "comprobantes.ver");
  const puedeVerNota = (id: string) => verNota === "todos" || verNota.includes(id);

  const enlaceEstado = (estado: EstadoSaldoLista) => {
    const p = new URLSearchParams({ estado, localId: localId ?? "" });
    if (filtros.desde) p.set("desde", filtros.desde);
    if (filtros.hasta) p.set("hasta", filtros.hasta);
    return `/ventas/saldos-notas?${p.toString()}`;
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Saldos de notas de crédito
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          El saldo de una devolución se usa entero, en una sola compra, en la tienda de la venta y
          antes de vencer. Las reembolsadas por falla no dejan saldo y no salen aquí.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <input type="hidden" name="estado" value={filtros.estado} />
        {tiendas.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Tienda</span>
            <Selector name="localId" defaultValue={localId ?? ""} className="w-48">
              <option value="">Todas</option>
              {tiendas.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nombre}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Devueltas desde</span>
          <Input type="date" name="desde" defaultValue={filtros.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={filtros.hasta ?? ""} className="w-40" />
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      <nav className="flex flex-wrap gap-2" aria-label="Estado del saldo">
        {ESTADOS_SALDO_LISTA.map((e) => (
          <Link
            key={e}
            href={enlaceEstado(e)}
            aria-current={e === filtros.estado ? "page" : undefined}
            className={cn(
              variantesBoton({ variant: e === filtros.estado ? "default" : "outline", size: "sm" }),
            )}
            data-testid={`estado-${e}`}
          >
            {NOMBRE_ESTADO[e]} ({totales[e].cantidad}) · {formatoSoles(totales[e].total)}
          </Link>
        ))}
      </nav>

      {notas.length === 0 ? (
        <p
          className="rounded-xl border bg-card p-8 text-center text-muted-foreground"
          data-testid="sin-notas"
        >
          No hay saldos {NOMBRE_ESTADO[filtros.estado].toLowerCase()} con esos filtros.
        </p>
      ) : (
        <ul className="space-y-3" aria-label="Notas de crédito">
          {notas.map((n) => (
            <li
              key={n.notaCreditoId}
              className="rounded-xl border bg-card p-4 text-sm"
              data-testid="saldo-nota"
              data-nota-id={n.notaCreditoId}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  Nota {n.numero}
                  {tiendas.length > 1 && ` · ${n.localNombre}`}
                </p>
                <p className="font-semibold" data-testid="saldo-total">
                  {formatoSoles(n.total)}
                </p>
              </div>
              <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                <div className="flex justify-between gap-2 sm:block">
                  <dt className="text-muted-foreground sm:inline">Devolución: </dt>
                  <dd className="text-right sm:inline">
                    {formatoFechaHora(n.fechaDevolucion)}
                    {n.motivo === "falla" && " (falla)"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 sm:block">
                  <dt className="text-muted-foreground sm:inline">De la venta: </dt>
                  <dd className="text-right sm:inline">{n.ventaOriginal}</dd>
                </div>
                <div className="flex justify-between gap-2 sm:block">
                  <dt className="text-muted-foreground sm:inline">Cliente: </dt>
                  <dd className="text-right sm:inline">{n.clienteNombre}</dd>
                </div>
                <div className="flex justify-between gap-2 sm:block">
                  {n.usadaEn ? (
                    <>
                      <dt className="text-muted-foreground sm:inline">Se usó en: </dt>
                      <dd className="text-right sm:inline" data-testid="usada-en">
                        {n.usadaEn.numero}, {formatoFechaHora(n.usadaEn.fecha)}
                      </dd>
                    </>
                  ) : (
                    <>
                      <dt className="text-muted-foreground sm:inline">
                        {n.estado === "vencida" ? "Valió hasta el: " : "Vale hasta el: "}
                      </dt>
                      <dd
                        className={cn(
                          "text-right sm:inline",
                          n.estado === "vencida" && "text-destructive",
                        )}
                        data-testid="vence"
                      >
                        {ultimoDiaDeSaldo(n.venceEn)}
                      </dd>
                    </>
                  )}
                </div>
              </dl>
              {puedeVerNota(n.localId) && (
                // Carga completa: la hoja trae su propio <style> con el nonce de su página (CSP).
                <a
                  href={`/hojas/nota-credito/${n.notaCreditoId}?desde=saldos`}
                  className={cn(variantesBoton({ variant: "outline", size: "sm" }), "mt-3")}
                  data-testid="ver-nota"
                >
                  Ver la nota
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {notas.length === LIMITE_REPORTE_DEVOLUCIONES && (
        <p className="text-sm text-muted-foreground">
          Se muestran las primeras {LIMITE_REPORTE_DEVOLUCIONES}: acorta el rango de fechas para ver
          las demás.
        </p>
      )}
    </div>
  );
}
