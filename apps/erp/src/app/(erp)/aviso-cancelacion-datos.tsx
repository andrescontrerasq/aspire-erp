// Aviso del encabezado mientras haya solicitudes de cancelación de datos sin atender
// (docs/modulos/clientes.md, sección 14, C3 y CA-13). Solo lo ve quien tiene
// `clientes.cancelar_datos` (admin); quién lo ve lo decide `core`. En rojo si alguna venció.
import type { AvisoSolicitudesCancelacion } from "@aspire/core";
import Link from "next/link";

export function AvisoCancelacionDatos({ aviso }: { aviso: AvisoSolicitudesCancelacion | null }) {
  if (!aviso) return null;
  const vencidas = aviso.vencidas > 0;
  const n = aviso.pendientes;
  return (
    <div
      role="alert"
      className={`flex w-full flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-2 text-sm ${
        vencidas
          ? "border-red-300 bg-red-50 text-red-900"
          : "border-amber-300 bg-amber-50 text-amber-900"
      }`}
      data-testid="aviso-cancelacion-datos"
      data-vencidas={vencidas ? "si" : "no"}
    >
      <p>
        <span className="font-semibold">
          {n === 1
            ? "1 solicitud de borrado de datos sin atender"
            : `${String(n)} solicitudes de borrado de datos sin atender`}
        </span>
        {vencidas &&
          ` (${aviso.vencidas === 1 ? "1 ya pasó" : `${String(aviso.vencidas)} ya pasaron`} el plazo)`}
        . La ley obliga a responder a tiempo.
      </p>
      <Link
        href={
          aviso.primeraClienteId
            ? `/clientes/${aviso.primeraClienteId}#cancelacion`
            : "/clientes/borrado-datos"
        }
        className="font-semibold underline underline-offset-2"
      >
        Ver la que vence antes
      </Link>
    </div>
  );
}
