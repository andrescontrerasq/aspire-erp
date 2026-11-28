// Etiqueta del estado de un comprobante ante SUNAT (facturacion.md, sección 8, E1): la usan
// «Ventas del turno» y, en la E2, «Comprobantes».
import type { EstadoEnCaja } from "@aspire/core/cliente";
import { cn } from "@aspire/ui/utils";

export const NOMBRE_TIPO = { "01": "Factura", "03": "Boleta", "07": "Nota de crédito" } as const;

export const NOMBRE_ESTADO_COMPROBANTE: Record<EstadoEnCaja, string> = {
  en_proceso: "En proceso",
  aceptado: "Aceptado",
  observado: "Aceptado con observación",
  rechazado: "Rechazado",
  por_dar_de_baja: "Por dar de baja",
  de_baja: "De baja",
};

const ESTILO: Record<EstadoEnCaja, string> = {
  en_proceso: "border-slate-300 bg-slate-50 text-slate-700",
  aceptado: "border-emerald-300 bg-emerald-50 text-emerald-800",
  observado: "border-amber-300 bg-amber-50 text-amber-900",
  rechazado: "border-red-300 bg-red-50 text-red-800",
  por_dar_de_baja: "border-amber-300 bg-amber-50 text-amber-900",
  de_baja: "border-slate-300 bg-slate-50 text-slate-500 line-through",
};

export function EstadoComprobante({ estado }: { estado: EstadoEnCaja }) {
  return (
    <span
      className={cn(
        "inline-block rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        ESTILO[estado],
      )}
      data-testid="estado-comprobante"
      data-estado={estado}
    >
      {NOMBRE_ESTADO_COMPROBANTE[estado]}
    </span>
  );
}
