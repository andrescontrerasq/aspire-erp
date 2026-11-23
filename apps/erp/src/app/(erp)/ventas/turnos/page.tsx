import {
  comparar,
  esquemaFiltrosTurnos,
  LIMITE_TURNOS,
  listarTurnos,
  monto,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, hoyLima, NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Turnos" };

/** Días hacia atrás que se muestran si no se elige el rango (incluido hoy). */
const DIAS_POR_DEFECTO = 7;

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

const conSigno = (texto: string) =>
  comparar(monto(texto), monto("0")) > 0 ? `+${formatoSoles(texto)}` : formatoSoles(texto);

// «Turnos» (docs/modulos/pos.md, pantalla 9 y punto 49; entrega C4b): los turnos de caja por
// tienda y fecha con sus arqueos y diferencias, para la encargada, el gerente y el contador.
// Lo autoriza `core` (`reportes.ventas`; la encargada, solo su tienda). Se usa en celular.
export default async function PaginaTurnos({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.ventas")) return <SinPermiso />;

  const crudo = await searchParams;
  const ahora = new Date();
  const { tiendas, activa } = await tiendaActiva(actor);
  // Sin el parámetro, la tienda activa y la última semana; vacío es «Todas» o sin límite.
  const filtros = esquemaFiltrosTurnos.parse({
    localId: crudo.localId === undefined ? (activa?.id ?? null) : valor(crudo.localId),
    desde:
      crudo.desde === undefined
        ? hoyLima(new Date(ahora.getTime() - (DIAS_POR_DEFECTO - 1) * 86_400_000))
        : valor(crudo.desde),
    hasta: crudo.hasta === undefined ? hoyLima(ahora) : valor(crudo.hasta),
  });
  // Una tienda que no es suya (URL a mano) cae a las que puede ver.
  const localId = tiendas.some((t) => t.id === filtros.localId) ? filtros.localId : null;
  const turnos = await listarTurnos(actor, { ...filtros, localId });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Turnos</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Los turnos de caja con su arqueo. Toca un turno cerrado para ver o imprimir su reporte de
          cierre.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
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
          <span className="font-semibold">Desde</span>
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

      {turnos.length === 0 ? (
        <p
          className="rounded-xl border bg-card p-8 text-center text-muted-foreground"
          data-testid="sin-turnos"
        >
          No hay turnos en esas fechas.
        </p>
      ) : (
        <ul className="space-y-3" aria-label="Turnos">
          {turnos.map((t) => {
            const conDiferencia = (t.diferencias?.length ?? 0) > 0;
            const fondoDistinto = comparar(monto(t.diferenciaFondo), monto("0")) !== 0;
            return (
              <li
                key={t.id}
                className="rounded-xl border bg-card p-4 text-sm"
                data-testid="turno"
                data-turno-id={t.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {tiendas.length > 1 && `${t.localNombre} · `}
                    {t.cajaNombre}
                  </p>
                  {t.estado === "abierto" ? (
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">
                      Abierto
                    </span>
                  ) : conDiferencia ? (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                      Con diferencias
                    </span>
                  ) : (
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold text-aspire-azul">
                      Cuadró
                    </span>
                  )}
                </div>

                <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  <div className="flex justify-between gap-2 sm:block">
                    <dt className="text-muted-foreground sm:inline">Abrió: </dt>
                    <dd className="text-right sm:inline">
                      {t.abiertoPor}, {formatoFechaHora(t.abiertoEn)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 sm:block">
                    <dt className="text-muted-foreground sm:inline">Cerró: </dt>
                    <dd className="text-right sm:inline">
                      {t.cerradoPor && t.cerradoEn
                        ? `${t.cerradoPor}, ${formatoFechaHora(t.cerradoEn)}`
                        : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 sm:block">
                    <dt className="text-muted-foreground sm:inline">Fondo inicial: </dt>
                    <dd className="text-right sm:inline" data-testid="turno-fondo">
                      {formatoSoles(t.fondoInicial)}
                      {fondoDistinto && (
                        <span className="text-destructive">
                          {" "}
                          ({conSigno(t.diferenciaFondo)} del fondo fijo)
                        </span>
                      )}
                    </dd>
                  </div>
                  {t.ventas && (
                    <div className="flex justify-between gap-2 sm:block">
                      <dt className="text-muted-foreground sm:inline">Ventas: </dt>
                      <dd className="text-right sm:inline" data-testid="turno-ventas">
                        {t.ventas.cantidad} · {formatoSoles(t.ventas.total)}
                      </dd>
                    </div>
                  )}
                </dl>

                {t.observacionApertura && (
                  <p className="mt-2 text-muted-foreground">Apertura: {t.observacionApertura}</p>
                )}
                {conDiferencia && (
                  <ul className="mt-2 space-y-0.5" data-testid="turno-diferencias">
                    {t.diferencias?.map((d) => (
                      <li key={d.medio} className="flex justify-between gap-2 text-destructive">
                        <span>
                          {NOMBRE_MEDIO_PAGO[d.medio]}:{" "}
                          {comparar(monto(d.diferencia), monto("0")) < 0 ? "faltó" : "sobró"}
                        </span>
                        <span className="font-semibold">{conSigno(d.diferencia)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {t.observacion && <p className="mt-2">Observación: {t.observacion}</p>}

                {t.estado === "cerrado" && (
                  // Carga completa: la hoja trae su propio <style> con el nonce de su página (CSP).
                  <a
                    href={`/hojas/cierre/${t.id}?desde=turnos`}
                    className={cn(variantesBoton({ variant: "outline", size: "sm" }), "mt-3")}
                    data-testid="ver-reporte"
                  >
                    Reporte de cierre
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {turnos.length === LIMITE_TURNOS && (
        <p className="text-sm text-muted-foreground">
          Se muestran los {LIMITE_TURNOS} más recientes: acorta el rango de fechas para ver los
          demás.
        </p>
      )}
    </div>
  );
}
