"use client";

import { cn } from "@aspire/ui/utils";
import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * Diálogo modal de la caja (descuento, aprobación). El foco va al control con `data-autofocus`.
 * Esc lo cierra, salvo mientras espera al servidor. El atajo global de la pantalla no corre
 * mientras hay un diálogo abierto.
 */
export function Dialogo({
  titulo,
  testId,
  ocupado = false,
  ancho = "max-w-lg",
  onCerrar,
  children,
}: {
  titulo: string;
  testId: string;
  ocupado?: boolean;
  ancho?: string;
  onCerrar: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // `showModal` lleva el foco al primer control; el campo marcado es el que se escribe primero.
    d?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!ocupado) onCerrar();
      }}
      aria-labelledby={id}
      className={cn(
        "m-auto w-full rounded-xl border bg-card p-0 text-foreground backdrop:bg-black/40",
        ancho,
      )}
      data-testid={testId}
    >
      <div className="space-y-5 p-6">
        <h2 id={id} className="font-display text-xl font-bold text-aspire-azul">
          {titulo}
        </h2>
        {children}
      </div>
    </dialog>
  );
}
