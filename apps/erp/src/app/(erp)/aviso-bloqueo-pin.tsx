// Aviso del encabezado cuando se bloquea un PIN de aprobación (docs/modulos/pos.md, sección 7,
// «Bloqueo del PIN por caja»; aprobado el 2026-12-13): «5 PIN errados para Rosa en Caja 1, por
// Ana, 19:02». Lo ven el admin y la encargada de esa tienda; quién lo ve lo decide `core`.
import type { AvisoBloqueoPin } from "@aspire/core";
import { formatoFechaHora } from "@/componentes/nombres";
import { MarcarBloqueoPinVisto } from "./marcar-bloqueo-pin-visto";

/** La franja ámbar a todo el ancho del encabezado, con «Marcar como visto». */
export function AvisoBloqueoPinCaja({ aviso }: { aviso: AvisoBloqueoPin | null }) {
  if (!aviso) return null;
  const resto = aviso.total - aviso.bloqueos.length;
  return (
    <div
      role="alert"
      className="flex w-full flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900"
      data-testid="aviso-bloqueo-pin"
    >
      <div>
        <ul className="space-y-0.5">
          {aviso.bloqueos.map((b) => (
            <li key={b.id} data-testid="bloqueo-pin">
              <span className="font-semibold">5 PIN errados para {b.aprobador}</span>{" "}
              {b.caja ? `en ${b.caja}` : "fuera de caja"}, por {b.solicitante},{" "}
              {formatoFechaHora(b.bloqueadoEn)}.
            </li>
          ))}
        </ul>
        <p className="text-amber-800">
          {resto > 0 && `Y ${resto === 1 ? "1 bloqueo más" : `${String(resto)} bloqueos más`}. `}
          El PIN queda bloqueado 15 minutos solo ahí; en otra caja o desde «Por aprobar» se sigue
          aprobando.
        </p>
      </div>
      <MarcarBloqueoPinVisto ids={aviso.bloqueos.map((b) => b.id)} />
    </div>
  );
}
