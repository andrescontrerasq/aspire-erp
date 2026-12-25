// Estado de una guía de remisión en palabras (docs/modulos/facturacion.md, 13.8 y 13.13).
import type { EstadoGuia } from "@aspire/core";
import { cn } from "@aspire/ui/utils";

export const NOMBRE_ESTADO_GUIA: Record<EstadoGuia, string> = {
  pendiente: "Enviando a Nubefact…",
  enviado: "Esperando a SUNAT…",
  aceptado: "Aceptada por SUNAT",
  observado: "Aceptada con observación",
  rechazado: "Rechazada por SUNAT",
  descartada: "Descartada",
  sustituida: "Reemplazada por una hecha en SUNAT",
  de_baja: "Dada de baja",
};

const ESPERA = "border-slate-300 bg-slate-50 text-slate-700";
const TERMINADA = "border-slate-300 bg-slate-50 text-slate-500";
const ESTILO: Record<EstadoGuia, string> = {
  pendiente: ESPERA,
  enviado: ESPERA,
  aceptado: "border-emerald-300 bg-emerald-50 text-emerald-800",
  observado: "border-amber-300 bg-amber-50 text-amber-900",
  rechazado: "border-red-300 bg-red-50 text-red-800",
  descartada: TERMINADA,
  sustituida: TERMINADA,
  de_baja: TERMINADA,
};

export function EstadoGuiaRemision({
  estado,
  detenida = false,
}: {
  estado: EstadoGuia;
  /** El envío automático se detuvo: no hay nada que esperar. */
  detenida?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-block rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        detenida ? "border-amber-300 bg-amber-50 text-amber-900" : ESTILO[estado],
      )}
      data-testid="estado-guia"
      data-estado={estado}
    >
      {detenida ? "Por revisar" : NOMBRE_ESTADO_GUIA[estado]}
    </span>
  );
}
