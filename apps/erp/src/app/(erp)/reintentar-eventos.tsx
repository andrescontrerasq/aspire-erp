"use client";

import { Button } from "@aspire/ui/button";
import { useState, useTransition } from "react";
import { accionReintentarEventos } from "./acciones-eventos-tienda";

/**
 * «Reintentar» los eventos fallidos a la tienda web, con confirmación como «Reanudar». Lo autoriza
 * `core`. Al reintentar, el encabezado se refresca y la franja se va (vuelve si la copia también
 * falla).
 */
export function ReintentarEventos() {
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, startTransition] = useTransition();

  function reintentar() {
    startTransition(async () => {
      const r = await accionReintentarEventos();
      setError(r.error ?? null);
      setConfirmando(false);
    });
  }

  return (
    <div className="space-y-2" data-testid="reintentar-eventos">
      {error && (
        <p role="alert" className="font-semibold text-destructive">
          {error}
        </p>
      )}
      {confirmando ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            ¿La tienda web ya responde? Se vuelven a enviar los cambios con su último dato.
          </span>
          <Button type="button" size="sm" onClick={reintentar} disabled={enviando}>
            {enviando ? "Reintentando…" : "Sí, reintentar"}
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
          variant="outline"
          onClick={() => {
            setError(null);
            setConfirmando(true);
          }}
        >
          Reintentar
        </Button>
      )}
    </div>
  );
}
