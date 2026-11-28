"use client";

import { Button } from "@aspire/ui/button";
import { useState, useTransition } from "react";
import { accionReintentar } from "./acciones";

/**
 * «Reintentar» con confirmación: tiene efecto tributario, así que se pide con el motivo de la
 * detención a la vista (facturacion.md, sección 8, E2). Solo admin y contador lo ven.
 *
 * La página lo monta siempre: si el reintento termina el comprobante, `disponible` pasa a `false`
 * al refrescarse y el botón se va, pero el resultado se queda a la vista.
 */
export function Reintentar({
  comprobanteId,
  motivo,
  disponible,
}: {
  comprobanteId: string;
  motivo: string | null;
  disponible: boolean;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<{ ok?: string; error?: string } | null>(null);
  const [enviando, startTransition] = useTransition();

  function reintentar() {
    startTransition(async () => {
      const r = await accionReintentar(comprobanteId);
      setResultado(r);
      setConfirmando(false);
    });
  }

  if (!disponible && !resultado) return null;

  return (
    <div className="space-y-3" data-testid="reintentar">
      {resultado?.ok && (
        <p
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900"
          data-testid="reintento-ok"
        >
          {resultado.ok}
        </p>
      )}
      {resultado?.error && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive"
          data-testid="reintento-error"
        >
          {resultado.error}
        </p>
      )}
      {!disponible ? null : confirmando ? (
        <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">¿Enviar este comprobante a Nubefact otra vez?</p>
          {motivo && <p>Se detuvo por: {motivo}</p>}
          <p>Queda registrado con tu nombre. Si el documento tiene un defecto, volverá a fallar.</p>
          <div className="flex gap-2">
            <Button type="button" onClick={reintentar} disabled={enviando}>
              {enviando ? "Enviando…" : "Sí, reintentar"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmando(false)}
              disabled={enviando}
            >
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setResultado(null);
            setConfirmando(true);
          }}
        >
          Reintentar
        </Button>
      )}
    </div>
  );
}
