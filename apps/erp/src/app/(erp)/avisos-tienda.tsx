// Avisos de la tienda web en el encabezado (docs/modulos/tienda.md, sección 8, punto 29). Lo ven
// `admin` y `operaciones`; lo decide `core`.
// - Eventos que fallaron (entrega 1.3): cuántos y de qué tipo, el último motivo y «Reintentar».
// - Reconciliación nocturna (entrega 1.6, sección 8.1): si no corrió, y las diferencias que corrigió
//   y nadie marcó como vistas.
import type { AvisoReconciliacion, AvisosTienda } from "@aspire/core";
import { formatoFecha, formatoFechaHora } from "@/componentes/nombres";
import { MarcarReconciliacionVista } from "./marcar-reconciliacion-vista";
import { ReintentarEventos } from "./reintentar-eventos";

const NOMBRE_TIPO: Record<string, string> = {
  categoria: "categorías",
  marca: "marcas",
  producto: "productos",
  precio: "precios",
  disponibilidad: "disponibilidad",
  tarifa_envio: "tarifas de envío",
};

function textoFallidos(n: number): string {
  return n === 1
    ? "1 cambio no llegó a la tienda web"
    : `${String(n)} cambios no llegaron a la tienda web`;
}

/** La franja ámbar a todo el ancho del encabezado. */
export function AvisoEventosTienda({ avisos }: { avisos: AvisosTienda | null }) {
  if (!avisos) return null;
  const tipos = avisos.porTipo
    .map((t) => `${NOMBRE_TIPO[t.tipo] ?? t.tipo}: ${String(t.cantidad)}`)
    .join(" · ");
  return (
    <div
      role="alert"
      className="flex w-full flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900"
      data-testid="aviso-eventos-tienda"
    >
      <p>
        <span className="font-semibold">{textoFallidos(avisos.fallidos)}</span> ({tipos}).
        {avisos.ultimo && (
          <>
            {" "}
            El último, del {formatoFechaHora(avisos.ultimo.creadoEn)}
            {avisos.ultimo.error ? `: «${avisos.ultimo.error.replace(/\.$/, "")}»` : ""}.
          </>
        )}{" "}
        La reconciliación de la noche los corrige; si la tienda ya responde, puedes reintentar
        ahora.
      </p>
      <ReintentarEventos />
    </div>
  );
}

function plural(n: number, uno: string, varios: string): string {
  return `${String(n)} ${n === 1 ? uno : varios}`;
}

/** La reconciliación que no corrió y la que corrigió diferencias, en la misma franja ámbar. */
export function AvisoReconciliacionWeb({ aviso }: { aviso: AvisoReconciliacion | null }) {
  if (!aviso) return null;
  const { atrasados, diferencias } = aviso;
  return (
    <div
      role="alert"
      className="flex w-full flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900"
      data-testid="aviso-reconciliacion"
    >
      {atrasados.length > 0 && (
        <div data-testid="reconciliacion-no-corrio">
          <p>
            <span className="font-semibold">La reconciliación de la web no corrió.</span> Revisa la
            tarea nocturna de la tienda web.
          </p>
          <ul className="list-disc pl-5">
            {atrasados.map((t) => (
              <li key={t.nombre} data-testid="reconciliacion-token-atrasado" data-token={t.nombre}>
                {t.ultimaFecha
                  ? `El token ${t.nombre} no informa desde el ${formatoFecha(t.ultimaFecha)}.`
                  : `El token ${t.nombre} nunca informó.`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {diferencias && (
        <div
          className="flex flex-wrap items-center justify-between gap-3"
          data-testid="reconciliacion-diferencias"
        >
          <p>
            <span className="font-semibold">
              La reconciliación de la web corrigió{" "}
              {plural(diferencias.total, "diferencia", "diferencias")}
            </span>{" "}
            (
            {diferencias.porTipo
              .map((t) => `${NOMBRE_TIPO[t.tipo] ?? t.tipo}: ${String(t.cantidad)}`)
              .join(" · ")}
            )
            {diferencias.informes > 1
              ? ` en ${plural(diferencias.informes, "informe", "informes")}; el último, del ${formatoFecha(diferencias.ultimaFecha)}`
              : `, el ${formatoFecha(diferencias.ultimaFecha)}`}
            . Si pasa cada noche, se están perdiendo cambios y hay que revisarlo.
          </p>
          <MarcarReconciliacionVista />
        </div>
      )}
    </div>
  );
}
