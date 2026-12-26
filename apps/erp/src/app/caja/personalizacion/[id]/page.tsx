import { verPedidoPersonalizacion } from "@aspire/core";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_ESTADO_PERSONALIZACION } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../../estado";
import { Entrega } from "./entrega";

export const metadata: Metadata = { title: "Entregar pedido" };

// Entregar un pedido de personalización (personalizacion.md, 6.3): se cobra el saldo y sale el
// comprobante que descuenta el adelanto. `core` vuelve a validar estado, tienda y pagos.
export default async function PaginaEntregarPedido({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista") redirect("/caja");
  const { localId } = caja.estado.caja;
  if (!puedeEn(actor, "personalizacion.registrar", localId)) return <SinPermiso />;
  const p = await verPedidoPersonalizacion(actor, id);
  if (!p || p.localId !== localId) notFound();

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Entregar {p.numero}</h1>
      <Tarjeta>
        <p className="text-sm">
          {p.clienta.nombre} · {NOMBRE_ESTADO_PERSONALIZACION[p.estado]}
        </p>
        <ul className="mt-3 space-y-1 text-sm">
          {p.lineas.map((l, i) => (
            <li key={i}>
              {l.cantidad} × {l.descripcion}
              {l.detalle && <span className="text-muted-foreground"> · {l.detalle}</span>}
            </li>
          ))}
        </ul>
        <dl className="mt-4 grid max-w-sm grid-cols-2 gap-1 text-sm">
          <dt className="text-muted-foreground">Total</dt>
          <dd className="text-right tabular-nums">{formatoSoles(p.total)}</dd>
          <dt className="text-muted-foreground">Adelanto</dt>
          <dd className="text-right tabular-nums">{formatoSoles(p.adelanto)}</dd>
          <dt className="font-semibold">Saldo</dt>
          <dd className="text-right font-semibold tabular-nums" data-testid="saldo-entrega">
            {formatoSoles(p.saldo)}
          </dd>
        </dl>
      </Tarjeta>
      {p.estado === "listo" ? (
        <Entrega pedidoId={p.id} saldo={p.saldo} />
      ) : (
        <Tarjeta>
          <p className="text-sm text-muted-foreground">
            Solo se entrega un pedido listo para recoger.
          </p>
        </Tarjeta>
      )}
    </div>
  );
}
