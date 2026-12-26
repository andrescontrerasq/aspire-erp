import {
  esquemaFiltrosGuias,
  LIMITE_LISTA_GUIAS,
  listarGuias,
  localesDeGuias,
  puedeEnAlgunLocal,
  type FilaListaGuia,
  type FiltroEstadoGuia,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { EstadoGuiaRemision } from "@/componentes/estado-guia";
import { Filtros } from "@/componentes/filtros";
import { formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Guías de remisión" };

const NOMBRE_FILTRO: Record<FiltroEstadoGuia, string> = {
  por_revisar: "Por revisar",
  en_proceso: "En proceso",
  aceptada: "Aceptadas",
  rechazada: "Rechazadas",
  de_baja: "Dadas de baja",
  sin_efecto: "Descartadas o reemplazadas",
};

const NOMBRE_MOTIVO: Record<NonNullable<FilaListaGuia["porRevisar"]>, string> = {
  detenida: "El envío se detuvo",
  rechazada: "Falta emitir otra",
  vencida: "Pasó su fecha sin enviarse",
  duplicada: "Hay dos para la misma transferencia",
};

const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

/** Inventario → Guías de remisión (docs/modulos/facturacion.md, 13.13, pantalla 4). */
export default async function PaginaGuias({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "guias.ver")) return <SinPermiso />;
  const crudo = await searchParams;
  const pedidos = esquemaFiltrosGuias.parse({
    localId: uno(crudo.localId),
    estado: uno(crudo.estado),
    desde: uno(crudo.desde),
    hasta: uno(crudo.hasta),
  });
  const locales = await localesDeGuias(actor);
  // Un local que no puede ver (URL a mano) cae a los suyos.
  const localId = locales.some((l) => l.id === pedidos.localId) ? pedidos.localId : null;
  const guias = await listarGuias(actor, { ...pedidos, localId });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Guías de remisión</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Las guías de las transferencias entre locales. Arriba, las que hay que revisar.
        </p>
      </div>

      <Filtros>
        {locales.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Sale de o llega a</span>
            <Selector name="localId" defaultValue={localId ?? ""} className="w-48">
              <option value="">Todos los locales</option>
              {locales.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nombre}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={pedidos.estado ?? ""} className="w-60">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_FILTRO).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Traslado desde</span>
          <Input type="date" name="desde" defaultValue={pedidos.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={pedidos.hasta ?? ""} className="w-40" />
        </label>
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </Filtros>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" aria-label="Guías de remisión">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Guía</th>
              <th className="px-4 py-3 font-semibold">Transferencia</th>
              <th className="px-4 py-3 font-semibold">Sale de</th>
              <th className="px-4 py-3 font-semibold">Llega a</th>
              <th className="px-4 py-3 font-semibold">Traslado</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {guias.map((g) => (
              <tr key={g.id} className="border-b last:border-0" data-testid={`guia-${g.numero}`}>
                <td className="px-4 py-3 whitespace-nowrap">
                  <Link
                    href={`/inventario/guias/${g.id}`}
                    className="font-medium text-aspire-indigo hover:underline"
                  >
                    {g.numero}
                  </Link>
                  {g.origen === "sol" && (
                    <span className="block text-xs text-muted-foreground">Hecha en SUNAT</span>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{g.transferencia.numero}</td>
                <td className="px-4 py-3 whitespace-nowrap">{g.partida}</td>
                <td className="px-4 py-3 whitespace-nowrap">{g.llegada}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatoFecha(g.fechaTraslado)}</td>
                <td className="px-4 py-3">
                  <EstadoGuiaRemision estado={g.estado} detenida={g.porRevisar === "detenida"} />
                  {g.porRevisar && (
                    <span className="mt-1 block text-xs font-semibold text-amber-900">
                      {NOMBRE_MOTIVO[g.porRevisar]}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {guias.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No hay guías con esos filtros. Se emiten desde el detalle de cada transferencia.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {guias.length === LIMITE_LISTA_GUIAS && (
        <p className="text-sm text-muted-foreground">
          Se muestran las primeras {LIMITE_LISTA_GUIAS}: acorta las fechas para ver las demás.
        </p>
      )}
    </div>
  );
}
