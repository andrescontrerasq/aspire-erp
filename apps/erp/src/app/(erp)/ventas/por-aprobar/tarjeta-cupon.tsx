"use client";

import { Button } from "@aspire/ui/button";
import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { accionResponderCupon } from "../cupones/acciones";

export interface CuponEnTarjeta {
  id: string;
  codigo: string;
  descripcion: string;
  descuento: string;
  alcance: string;
  creadoPor: string;
  creado: string;
  /** Quien lo creó no lo aprueba (lo vuelve a verificar `core`). */
  esPropio: boolean;
}

/**
 * Un cupón que deja productos bajo costo y que guardó un gerente (docs/modulos/cupones.md, CU-58):
 * el admin lo aprueba (queda activo) o lo rechaza (queda desactivado). Sin costos en la tarjeta.
 */
export function TarjetaCupon({ cupon }: { cupon: CuponEnTarjeta }) {
  const base = useId();
  const [pendiente, iniciar] = useTransition();
  const [resultado, setResultado] = useState<{ ok?: string; error?: string } | null>(null);

  function responder(aprobar: boolean) {
    iniciar(async () => {
      setResultado(await accionResponderCupon({ id: cupon.id, aprobar }));
    });
  }

  return (
    <article
      className="space-y-3 rounded-xl border bg-card p-4"
      data-testid={`cupon-por-aprobar-${cupon.codigo}`}
      aria-labelledby={`${base}-titulo`}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id={`${base}-titulo`} className="font-semibold">
            Cupón{" "}
            <Link
              href={`/ventas/cupones/${cupon.id}`}
              className="font-mono text-aspire-indigo hover:underline"
            >
              {cupon.codigo}
            </Link>
          </h2>
          <p className="text-sm text-muted-foreground">
            Lo creó {cupon.creadoPor} el {cupon.creado}
          </p>
        </div>
        <p className="font-display text-xl font-bold text-aspire-azul">{cupon.descuento}</p>
      </header>
      <p className="text-sm">
        {cupon.alcance}
        {cupon.descripcion && <span className="text-muted-foreground"> · {cupon.descripcion}</span>}
      </p>
      <p className="text-sm text-amber-900">
        Deja productos bajo costo. Si lo apruebas, se puede usar; si lo rechazas, queda desactivado.
      </p>
      {resultado?.ok ? (
        <p
          role="status"
          className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
        >
          {resultado.ok}
        </p>
      ) : cupon.esPropio ? (
        <p className="text-sm text-muted-foreground">
          Lo creaste tú: lo tiene que aprobar otro admin.
        </p>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button disabled={pendiente} onClick={() => responder(true)}>
            Aprobar cupón
          </Button>
          <Button variant="outline" disabled={pendiente} onClick={() => responder(false)}>
            Rechazar
          </Button>
        </div>
      )}
      {resultado?.error && (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {resultado.error}
        </p>
      )}
    </article>
  );
}
