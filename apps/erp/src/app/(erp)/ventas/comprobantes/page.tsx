import {
  esquemaFiltrosComprobantes,
  LIMITE_LISTA_COMPROBANTES,
  listarComprobantes,
  puedeVerListaComprobantes,
  TEXTO_DETENCION,
  type FiltroEstadoComprobante,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { EstadoComprobante, NOMBRE_TIPO } from "@/componentes/estado-comprobante";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Comprobantes" };

/** Días hacia atrás que se muestran si no se elige el rango (incluido hoy). */
const DIAS_POR_DEFECTO = 30;

const NOMBRE_FILTRO_ESTADO: Record<FiltroEstadoComprobante, string> = {
  por_revisar: "Por revisar",
  en_proceso: "En proceso",
  aceptado: "Aceptados",
  observado: "Aceptados con observación",
  rechazado: "Rechazados",
  por_dar_de_baja: "Por dar de baja",
  de_baja: "De baja",
};

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/** «hace 5 min», «hace 3 h», «hace 2 días». */
function hace(desde: Date, ahora: Date): string {
  const minutos = Math.max(0, Math.floor((ahora.getTime() - desde.getTime()) / 60_000));
  if (minutos < 60) return `hace ${String(minutos)} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 48) return `hace ${String(horas)} h`;
  return `hace ${String(Math.floor(horas / 24))} días`;
}

// «Comprobantes» (docs/modulos/facturacion.md, sección 8, E2): cada comprobante con su estado ante
// SUNAT, primero lo que hay que revisar. Lo autoriza `core` (`comprobantes.ver`; la encargada,
// solo su tienda; la vendedora no entra). Sin costos.
export default async function PaginaComprobantes({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeVerListaComprobantes(actor)) return <SinPermiso />;

  const crudo = await searchParams;
  const ahora = new Date();
  const { tiendas, activa } = await tiendaActiva(actor);
  const filtros = esquemaFiltrosComprobantes.parse({
    localId: crudo.localId === undefined ? (activa?.id ?? null) : valor(crudo.localId),
    estado: valor(crudo.estado),
    tipo: valor(crudo.tipo),
    desde:
      crudo.desde === undefined
        ? hoyLima(new Date(ahora.getTime() - (DIAS_POR_DEFECTO - 1) * 86_400_000))
        : valor(crudo.desde),
    hasta: crudo.hasta === undefined ? hoyLima(ahora) : valor(crudo.hasta),
    numero: valor(crudo.numero),
  });
  // Una tienda que no es suya (URL a mano) cae a las que puede ver.
  const localId = tiendas.some((t) => t.id === filtros.localId) ? filtros.localId : null;
  const filas = await listarComprobantes(actor, { ...filtros, localId });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Comprobantes</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Cada boleta, factura y nota de crédito con su estado ante SUNAT. Arriba, lo que hay que
          revisar: los detenidos y los rechazados.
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
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-64">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_FILTRO_ESTADO).map(([v, nombre]) => (
              <option key={v} value={v}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Tipo</span>
          <Selector name="tipo" defaultValue={filtros.tipo ?? ""} className="w-44">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_TIPO).map(([v, nombre]) => (
              <option key={v} value={v}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Desde</span>
          <Input type="date" name="desde" defaultValue={filtros.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={filtros.hasta ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Número o serie</span>
          <Input
            name="numero"
            defaultValue={filtros.numero ?? ""}
            placeholder="B001-15"
            className="w-36"
            maxLength={20}
          />
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      {filas.length === 0 ? (
        <p
          className="rounded-xl border bg-card p-8 text-center text-muted-foreground"
          data-testid="sin-comprobantes"
        >
          No hay comprobantes con esos filtros.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" aria-label="Comprobantes">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="p-3 font-semibold">Comprobante</th>
                <th className="p-3 font-semibold">Emitido</th>
                {tiendas.length > 1 && <th className="p-3 font-semibold">Tienda</th>}
                <th className="p-3 font-semibold">Cliente</th>
                <th className="p-3 text-right font-semibold">Total</th>
                <th className="p-3 font-semibold">SUNAT</th>
                <th className="p-3 font-semibold">Último mensaje</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((c) => (
                <tr
                  key={c.id}
                  className="border-b align-top last:border-0"
                  data-testid="comprobante-fila"
                  data-comprobante={c.numero}
                >
                  <td className="p-3 whitespace-nowrap">
                    <Link
                      href={`/ventas/comprobantes/${c.id}`}
                      className="font-semibold text-aspire-azul underline-offset-2 hover:underline"
                    >
                      {c.numero}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {NOMBRE_TIPO[c.tipo]}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap">{formatoFechaHora(c.creadoEn)}</td>
                  {tiendas.length > 1 && <td className="p-3 whitespace-nowrap">{c.tienda}</td>}
                  <td className="min-w-44 p-3">
                    <p>{c.cliente.nombre}</p>
                    {c.cliente.tipoDocumento !== "0" && (
                      <p className="text-xs text-muted-foreground">{c.cliente.numeroDocumento}</p>
                    )}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap">{formatoSoles(c.total)}</td>
                  <td className="p-3">
                    <EstadoComprobante estado={c.estado} />
                    {c.detenido ? (
                      <span
                        className="mt-1 block text-xs font-semibold text-destructive"
                        data-testid="detenido"
                      >
                        Detenido
                      </span>
                    ) : (
                      c.estado === "en_proceso" && (
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {hace(c.creadoEn, ahora)}
                        </span>
                      )
                    )}
                  </td>
                  <td className="max-w-72 p-3 text-xs text-muted-foreground">
                    <p className="truncate" title={c.ultimoMensaje ?? undefined}>
                      {c.detenido ? TEXTO_DETENCION[c.detenido] : (c.ultimoMensaje ?? "—")}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filas.length === LIMITE_LISTA_COMPROBANTES && (
        <p className="text-sm text-muted-foreground">
          Se muestran los primeros {LIMITE_LISTA_COMPROBANTES}: acorta el rango de fechas o filtra
          por estado para ver los demás.
        </p>
      )}
    </div>
  );
}
