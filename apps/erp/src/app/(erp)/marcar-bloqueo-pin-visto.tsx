"use client";

import { Button } from "@aspire/ui/button";
import { useState, useTransition } from "react";
import { accionMarcarBloqueoPinVisto } from "./acciones-bloqueo-pin";

/**
 * «Marcar como visto» los bloqueos del PIN que muestra el aviso (pos.md, sección 7). No borra nada:
 * queda quién lo vio y cuándo. Lo autoriza `core`.
 */
export function MarcarBloqueoPinVisto({ ids }: { ids: string[] }) {
  const [error, setError] = useState<string | null>(null);
  const [enviando, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="font-semibold text-destructive">
          {error}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={enviando}
        data-testid="marcar-bloqueo-pin-visto"
        onClick={() => {
          startTransition(async () => {
            const r = await accionMarcarBloqueoPinVisto(ids);
            setError(r.error ?? null);
          });
        }}
      >
        {enviando ? "Marcando…" : "Marcar como visto"}
      </Button>
    </div>
  );
}
