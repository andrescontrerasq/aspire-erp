"use client";

import { Button } from "@aspire/ui/button";
import { useState, useTransition } from "react";
import { accionReanudarCola } from "./acciones-facturacion";

/**
 * «Reanudar» la cola de envío a SUNAT, con confirmación como «Reintentar» (facturacion.md,
 * sección 8, E2b). Solo lo ve el admin; lo autoriza `core`. Al reanudar, el encabezado se
 * refresca y la franja roja se va.
 */
export function ReanudarCola() {
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, startTransition] = useTransition();

  function reanudar() {
    startTransition(async () => {
      const r = await accionReanudarCola();
      setError(r.error ?? null);
      setConfirmando(false);
    });
  }

  return (
    <div className="space-y-2" data-testid="reanudar-cola">
      {error && (
        <p role="alert" className="font-semibold text-destructive">
          {error}
        </p>
      )}
      {confirmando ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>¿Ya revisaste la cuenta de Nubefact? Se envían los comprobantes que esperan.</span>
          <Button type="button" size="sm" onClick={reanudar} disabled={enviando}>
            {enviando ? "Reanudando…" : "Sí, reanudar"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setConfirmando(false)}
            disabled={enviando}
          >
            Cancelar
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          onClick={() => {
            setError(null);
            setConfirmando(true);
          }}
        >
          Reanudar
        </Button>
      )}
    </div>
  );
}
