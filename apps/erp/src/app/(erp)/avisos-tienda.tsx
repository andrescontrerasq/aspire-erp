// Aviso de eventos a la tienda web que fallaron (docs/modulos/tienda.md, sección 8, punto 29;
// entrega 1.3): cuántos y de qué tipo, el último motivo y «Reintentar». Lo ven `admin` y
// `operaciones`; lo decide `core`.
import type { AvisosTienda } from "@aspire/core";
import { formatoFechaHora } from "@/componentes/nombres";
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
