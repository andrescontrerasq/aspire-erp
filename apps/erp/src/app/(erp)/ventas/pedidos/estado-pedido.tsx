// Etiqueta del estado de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 4).
import type { EstadoPedido } from "@aspire/core/cliente";
import { cn } from "@aspire/ui/utils";
import { NOMBRE_ESTADO_PEDIDO } from "@/componentes/nombres";

const ESTILO: Record<EstadoPedido, string> = {
  nuevo: "border-slate-300 bg-slate-50 text-slate-700",
  esperando_pago: "border-amber-300 bg-amber-50 text-amber-900",
  pagado: "border-emerald-300 bg-emerald-50 text-emerald-800",
  despachado: "border-sky-300 bg-sky-50 text-sky-800",
  vencido: "border-red-300 bg-red-50 text-red-800",
  cancelado: "border-slate-300 bg-slate-50 text-slate-500",
};

export function EstadoPedidoEtiqueta({
  estado,
  testId = "etiqueta-estado",
}: {
  estado: EstadoPedido;
  testId?: string;
}) {
  return (
    <span
      className={cn(
        "inline-block rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        ESTILO[estado],
      )}
      data-testid={testId}
      data-estado={estado}
    >
      {NOMBRE_ESTADO_PEDIDO[estado]}
    </span>
  );
}
