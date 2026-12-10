"use client";

import { Button } from "@aspire/ui/button";
import { useState, useTransition } from "react";
import { accionMarcarReconciliacionVista } from "./acciones-eventos-tienda";

/**
 * «Marcar como visto» las diferencias de la reconciliación de la web (docs/modulos/tienda.md,
 * sección 8.1). No borra nada: el informe queda con quién lo vio. Lo autoriza `core`.
 */
export function MarcarReconciliacionVista() {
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
        onClick={() => {
          startTransition(async () => {
            const r = await accionMarcarReconciliacionVista();
            setError(r.error ?? null);
          });
        }}
      >
        {enviando ? "Marcando…" : "Marcar como visto"}
      </Button>
    </div>
  );
}
