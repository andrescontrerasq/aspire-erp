import type { SegmentoFicha } from "@aspire/core/cliente";
import { cn } from "@aspire/ui/utils";
import { NOMBRE_SEGMENTO } from "./nombres";

// Cada segmento con su color fijo y siempre con su nombre escrito (crm.md, sección 6).
const COLOR: Record<SegmentoFicha, string> = {
  en_riesgo: "bg-amber-100 text-amber-900",
  dormido: "bg-slate-200 text-slate-800",
  nuevo: "bg-emerald-50 text-emerald-900",
  frecuente: "bg-aspire-lavanda text-aspire-azul",
  ocasional: "bg-muted text-muted-foreground",
  sin_compras: "bg-muted text-muted-foreground",
};

export function EtiquetaSegmento({
  segmento,
  className,
}: {
  segmento: SegmentoFicha;
  className?: string;
}) {
  return (
    <span
      data-testid="segmento"
      className={cn(
        "inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold",
        COLOR[segmento],
        className,
      )}
    >
      {NOMBRE_SEGMENTO[segmento]}
    </span>
  );
}
