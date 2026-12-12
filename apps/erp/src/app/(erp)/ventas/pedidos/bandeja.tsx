"use client";

import type { EstadoPedido } from "@aspire/core/cliente";
import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { useState } from "react";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_CANAL_BANDEJA, NOMBRE_ESTADO_PEDIDO } from "@/componentes/nombres";
import { TiempoRestante } from "./tiempo-restante";

export interface PedidoDeBandeja {
  id: string;
  /** Del chat o de la tienda web: el web abre su detalle de solo lectura. */
  origen: "mensaje" | "web";
  numero: string;
  canal: keyof typeof NOMBRE_CANAL_BANDEJA;
  estado: EstadoPedido;
  nombre: string;
  entrega: "despacho" | "recojo";
  /** Nulo en un pedido web: no lo atiende nadie del ERP. */
  atendidoPorNombre: string | null;
  /** ISO; solo en un pedido que espera pago. */
  venceEn: string | null;
  total: string;
}

const COLUMNAS: EstadoPedido[] = [
  "nuevo",
  "esperando_pago",
  "pagado",
  "despachado",
  "vencido",
  "cancelado",
];

/**
 * La bandeja: una columna por estado (pedidos-mensaje.md, sección 12). En pantalla chica se ve una
 * sola columna a la vez, que se elige con las pestañas.
 */
export function Bandeja({ pedidos }: { pedidos: PedidoDeBandeja[] }) {
  const [activa, setActiva] = useState<EstadoPedido>("esperando_pago");
  const de = (estado: EstadoPedido) => pedidos.filter((p) => p.estado === estado);
  return (
    <div className="space-y-4" data-testid="bandeja">
      <div className="flex flex-wrap gap-2 lg:hidden" role="tablist" aria-label="Estados">
        {COLUMNAS.map((estado) => (
          <button
            key={estado}
            type="button"
            role="tab"
            aria-selected={activa === estado}
            onClick={() => {
              setActiva(estado);
            }}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-semibold",
              activa === estado
                ? "border-aspire-azul bg-aspire-azul text-white"
                : "bg-background text-foreground",
            )}
          >
            {NOMBRE_ESTADO_PEDIDO[estado]} ({de(estado).length})
          </button>
        ))}
      </div>
      <div className="gap-4 lg:flex lg:overflow-x-auto lg:pb-2">
        {COLUMNAS.map((estado) => (
          <section
            key={estado}
            data-testid={`columna-${estado}`}
            className={cn(
              "space-y-2 lg:w-60 lg:shrink-0",
              activa === estado ? "block" : "hidden lg:block",
            )}
          >
            <h2 className="hidden text-sm font-semibold lg:block">
              {NOMBRE_ESTADO_PEDIDO[estado]}{" "}
              <span className="text-muted-foreground">({de(estado).length})</span>
            </h2>
            <div className="space-y-2 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1">
              {de(estado).length === 0 && (
                <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
                  Sin pedidos.
                </p>
              )}
              {de(estado).map((p) => (
                <Link
                  key={p.id}
                  href={
                    p.origen === "web" ? `/ventas/pedidos/web/${p.id}` : `/ventas/pedidos/${p.id}`
                  }
                  data-testid={`pedido-${p.numero}`}
                  className="block space-y-1 rounded-xl border bg-card p-3 text-sm shadow-sm hover:border-aspire-azul"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-2">
                    <span className="font-semibold whitespace-nowrap">{p.numero}</span>
                    <span className="text-xs text-muted-foreground">
                      {NOMBRE_CANAL_BANDEJA[p.canal]}
                    </span>
                  </div>
                  <p>{p.nombre}</p>
                  <p className="font-semibold">{formatoSoles(p.total)}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.entrega === "recojo" ? "Recojo" : "Despacho"} ·{" "}
                    {p.atendidoPorNombre ?? "Tienda web"}
                  </p>
                  {p.estado === "esperando_pago" && p.venceEn && (
                    <TiempoRestante venceEn={p.venceEn} />
                  )}
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
