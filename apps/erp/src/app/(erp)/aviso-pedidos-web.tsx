// Avisos del pedido web en el encabezado (docs/modulos/pago-web.md, DW-01, DW-02, DW-04, P5, P14;
// entrega 5.2b). `core` decide a quién le toca (`avisosPedidosWeb`): quien despacha o entrega ve
// cuántos pedidos esperan; el admin, además, los pagos a revisar y las devoluciones fallidas.
import type { AvisosPedidosWeb } from "@aspire/core";
import Link from "next/link";

function plural(n: number, uno: string, varios: string): string {
  return `${String(n)} ${n === 1 ? uno : varios}`;
}

export function AvisoPedidosWeb({ avisos }: { avisos: AvisosPedidosWeb | null }) {
  if (!avisos) return null;
  const porDespachar = avisos.porDespachar.reduce((suma, f) => suma + f.cantidad, 0);
  const revisar = avisos.pagosARevisar ?? 0;
  const fallidas = avisos.devolucionesFallidas ?? 0;
  if (porDespachar === 0 && revisar === 0 && fallidas === 0) return null;
  return (
    <div
      role="alert"
      className="flex w-full flex-col gap-1 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900"
      data-testid="aviso-pedidos-web"
    >
      {porDespachar > 0 && (
        <p data-testid="aviso-por-despachar">
          <Link
            href="/ventas/pedidos?canal=web&estado=pagado"
            className="font-semibold underline underline-offset-2"
          >
            {plural(porDespachar, "pedido web por despachar", "pedidos web por despachar")}
          </Link>
          {avisos.porDespachar.length > 1 || avisos.porDespachar.some((f) => f.tipo === "recojo")
            ? ` (${avisos.porDespachar
                .map(
                  (f) =>
                    `${f.local}: ${String(f.cantidad)}${f.tipo === "recojo" ? " por recoger" : ""}`,
                )
                .join(" · ")})`
            : ""}
        </p>
      )}
      {revisar > 0 && (
        <p data-testid="aviso-pago-a-revisar">
          <Link
            href="/ventas/pedidos/web/pagos"
            className="font-semibold underline underline-offset-2"
          >
            {plural(revisar, "pago web a revisar", "pagos web a revisar")}
          </Link>
          : la pasarela cobró y el pedido no se pudo confirmar.
        </p>
      )}
      {fallidas > 0 && (
        <p data-testid="aviso-devolucion-fallida">
          <Link
            href="/ventas/pedidos/web/pagos"
            className="font-semibold underline underline-offset-2"
          >
            {plural(fallidas, "devolución web fallida", "devoluciones web fallidas")}
          </Link>
          : la pasarela no devolvió el dinero tras tres intentos.
        </p>
      )}
    </div>
  );
}
