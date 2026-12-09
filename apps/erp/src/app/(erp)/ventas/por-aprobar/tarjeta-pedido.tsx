"use client";

import type { LineaPorAprobarPedido } from "@aspire/core";
import { comparar, monto } from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import { useId, useState, useTransition } from "react";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { NOMBRE_CANAL_PEDIDO, NOMBRE_MOTIVO_DESCUENTO } from "@/componentes/nombres";
import { accionResponderSolicitudPedido } from "./acciones";

export interface SolicitudPedidoEnTarjeta {
  ids: string[];
  numero: string;
  canal: keyof typeof NOMBRE_CANAL_PEDIDO;
  clienta: string;
  local: string;
  solicitante: string;
  pedida: string;
  vence: string;
  total: string;
  lineas: LineaPorAprobarPedido[];
}

const NOMBRE_TIPO = {
  venta_bajo_costo: "Bajo costo",
  descuento_sobre_tope: "Descuento sobre el tope",
} as const;

/** "cliente_frecuente: texto" → "Cliente frecuente: texto". */
function nombreMotivo(motivo: string | null): string | null {
  if (!motivo) return null;
  const [codigo = "", ...resto] = motivo.split(": ");
  const nombre = (NOMBRE_MOTIVO_DESCUENTO as Record<string, string>)[codigo] ?? codigo;
  return resto.length > 0 ? `${nombre}: ${resto.join(": ")}` : nombre;
}

/**
 * La solicitud de un pedido por mensaje: se aprueba o se rechaza (con motivo) entera. Los costos
 * y el margen solo llegan a quien puede verlos (la encargada no los ve).
 */
export function TarjetaSolicitudPedido({ solicitud }: { solicitud: SolicitudPedidoEnTarjeta }) {
  const base = useId();
  const [pendiente, iniciar] = useTransition();
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [resultado, setResultado] = useState<{ ok?: string; error?: string } | null>(null);

  function responder(aprobar: boolean) {
    iniciar(async () => {
      setResultado(
        await accionResponderSolicitudPedido({
          ids: solicitud.ids,
          aprobar,
          motivo: aprobar ? null : motivo.trim() || null,
        }),
      );
    });
  }

  return (
    <article
      className="space-y-4 rounded-xl border bg-card p-4"
      data-testid="solicitud-pedido"
      aria-labelledby={`${base}-titulo`}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id={`${base}-titulo`} className="font-semibold">
            Pedido {solicitud.numero} · {NOMBRE_CANAL_PEDIDO[solicitud.canal]}
          </h2>
          <p className="text-sm text-muted-foreground">
            {solicitud.clienta} · sale de {solicitud.local}
          </p>
          <p className="text-sm text-muted-foreground">
            Pide {solicitud.solicitante} a las {solicitud.pedida} · vence a las {solicitud.vence}
          </p>
        </div>
        <p className="font-display text-2xl font-bold text-aspire-azul">
          {formatoSoles(solicitud.total)}
        </p>
      </header>

      <ul className="divide-y rounded-lg border">
        {solicitud.lineas.map((l) => {
          const perdida = l.margen !== null && comparar(monto(l.margen), monto("0")) < 0;
          const conDescuento = comparar(monto(l.descuento), monto("0")) > 0;
          const veCostos = l.costoUnitario !== null || l.margen !== null;
          return (
            <li
              key={l.skuId}
              className="space-y-2 p-3 text-sm"
              data-testid={`solicitud-${l.codigoSku}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p>
                  <span className="font-semibold">{l.producto}</span>{" "}
                  <span className="text-muted-foreground">{l.codigoSku}</span>
                </p>
                <p className="flex flex-wrap gap-1">
                  {l.tipos.map((t) => (
                    <span
                      key={t}
                      className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800"
                    >
                      {NOMBRE_TIPO[t]}
                    </span>
                  ))}
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Cantidad × precio</dt>
                  <dd>
                    {l.cantidad} × {formatoSoles(l.precioUnitario)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Descuento</dt>
                  <dd>
                    {conDescuento
                      ? `−${formatoSoles(l.descuento)} (${l.porcentajeDescuento} %)`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Total de la línea</dt>
                  <dd className="font-semibold">{formatoSoles(l.totalLinea)}</dd>
                </div>
                {veCostos && (
                  <>
                    <div>
                      <dt className="text-xs text-muted-foreground">Costo unit.</dt>
                      <dd>{l.costoUnitario ? formatoCosto(l.costoUnitario) : "Sin costo"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Margen</dt>
                      <dd
                        className={cn("font-semibold", perdida && "text-destructive")}
                        data-testid="margen"
                      >
                        {l.margen === null ? "—" : formatoSoles(l.margen)}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
              {l.motivo && (
                <p className="text-xs text-muted-foreground">Motivo: {nombreMotivo(l.motivo)}</p>
              )}
            </li>
          );
        })}
      </ul>

      {resultado?.ok ? (
        <p role="status" className="text-sm font-semibold text-emerald-700">
          {resultado.ok}
        </p>
      ) : (
        <>
          {resultado?.error && (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {resultado.error}
            </p>
          )}
          {rechazando ? (
            <div className="space-y-2">
              <label htmlFor={`${base}-motivo`} className="block text-sm font-semibold">
                Motivo del rechazo (lo ve quien armó el pedido)
              </label>
              <textarea
                id={`${base}-motivo`}
                autoFocus
                maxLength={200}
                rows={2}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRechazando(false)}
                  disabled={pendiente}
                >
                  Volver
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => responder(false)}
                  disabled={pendiente || motivo.trim() === ""}
                >
                  Rechazar
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-12"
                onClick={() => setRechazando(true)}
                disabled={pendiente}
              >
                Rechazar…
              </Button>
              <Button
                type="button"
                className="h-12"
                onClick={() => responder(true)}
                disabled={pendiente}
              >
                {pendiente ? "Guardando…" : "Aprobar"}
              </Button>
            </div>
          )}
        </>
      )}
    </article>
  );
}
