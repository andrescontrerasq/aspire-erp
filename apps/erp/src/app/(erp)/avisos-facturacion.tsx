// Avisos de facturación en el encabezado (docs/modulos/facturacion.md, sección 8, puntos 4 y 5;
// E2b): «N comprobantes por revisar» y, si el worker pausó la cola, el aviso en rojo con
// «Reanudar» para el admin. Los ve quien ve la lista de comprobantes; lo decide `core`.
import { textoGuiasPorRevisar, textoPorRevisar, type AvisosFacturacion } from "@aspire/core";
import Link from "next/link";
import { formatoFechaHora } from "@/componentes/nombres";
import { ReanudarCola } from "./reanudar-cola";

/** El enlace «N comprobantes por revisar», junto al usuario. */
export function EnlacePorRevisar({ avisos }: { avisos: AvisosFacturacion | null }) {
  const texto = avisos ? textoPorRevisar(avisos.porRevisar) : null;
  if (!texto) return null;
  return (
    <Link
      href="/ventas/comprobantes?estado=por_revisar"
      className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
      data-testid="aviso-por-revisar"
    >
      {texto}
    </Link>
  );
}

/** «N guías por revisar» (13.13, pantalla 6), para quien puede hacer algo con ellas. */
export function EnlaceGuiasPorRevisar({ cantidad }: { cantidad: number }) {
  const texto = textoGuiasPorRevisar(cantidad);
  if (!texto) return null;
  return (
    <Link
      href="/inventario/guias?estado=por_revisar"
      className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
      data-testid="aviso-guias-por-revisar"
    >
      {texto}
    </Link>
  );
}

/** La franja roja de la cola pausada, a todo el ancho del encabezado. */
export function AvisoColaPausada({ avisos }: { avisos: AvisosFacturacion | null }) {
  const pausa = avisos?.colaPausada;
  if (!pausa) return null;
  return (
    <div
      role="alert"
      className="flex w-full flex-wrap items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800"
      data-testid="aviso-cola-pausada"
    >
      <p>
        <span className="font-semibold">Envío a SUNAT pausado: revisar la cuenta de Nubefact.</span>{" "}
        Desde el {formatoFechaHora(pausa.desde)}
        {pausa.comprobante ? `, con el ${pausa.comprobante}` : ""}. Los comprobantes esperan y salen
        al reanudar.
      </p>
      {avisos.puedeReanudar && <ReanudarCola />}
    </div>
  );
}
