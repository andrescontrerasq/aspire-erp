// Aviso del encabezado para quien pidió aprobaciones de un pedido por mensaje (entrega 2.3 del
// roadmap maestro): le aprobaron o rechazaron un descuento o una venta bajo costo. Cada quien ve
// solo lo que pidió; se limpia al abrir el pedido. Lo decide `core`.
import type { AvisoAprobacionesPedido, PedidoConRespuesta } from "@aspire/core";
import Link from "next/link";

function respuesta(p: PedidoConRespuesta): string {
  if (p.aprobadas > 0 && p.rechazadas > 0) return "aprobada y rechazada";
  if (p.rechazadas > 0) return p.rechazadas === 1 ? "rechazada" : "rechazadas";
  return p.aprobadas === 1 ? "aprobada" : "aprobadas";
}

/** La franja a todo el ancho del encabezado, con un enlace a cada pedido. */
export function AvisoAprobacionesPedidoRespondidas({
  aviso,
}: {
  aviso: AvisoAprobacionesPedido | null;
}) {
  if (!aviso) return null;
  const resto = aviso.totalPedidos - aviso.pedidos.length;
  return (
    <p
      role="status"
      className="w-full rounded-md border border-sky-300 bg-sky-50 px-4 py-2 text-sm text-sky-900"
      data-testid="aviso-aprobaciones-pedido"
    >
      <span className="font-semibold">Respondieron tus aprobaciones:</span>{" "}
      {aviso.pedidos.map((p, i) => (
        <span key={p.pedidoId}>
          {i > 0 && " · "}
          <Link
            href={`/ventas/pedidos/${p.pedidoId}`}
            className="font-semibold underline underline-offset-2"
            data-testid="aviso-aprobacion-pedido"
          >
            {p.numero}
          </Link>{" "}
          ({respuesta(p)})
        </span>
      ))}
      {resto > 0 && ` y ${resto === 1 ? "1 pedido más" : `${String(resto)} pedidos más`}`}.{" "}
      {aviso.totalPedidos === 1 ? "Ábrelo" : "Ábrelos"} para ver el detalle.
    </p>
  );
}
