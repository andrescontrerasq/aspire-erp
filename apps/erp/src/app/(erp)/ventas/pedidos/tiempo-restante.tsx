"use client";

import { segundosRestantes, vencePronto } from "@aspire/core/cliente";
import { cn } from "@aspire/ui/utils";
import { useEffect, useState } from "react";

function texto(segundos: number): string {
  const minutos = Math.ceil(segundos / 60);
  if (minutos < 60) return `${String(minutos)} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto === 0 ? `${String(horas)} h` : `${String(horas)} h ${String(resto)} min`;
}

/**
 * Cuánto falta para que venza la reserva (3 horas sin pago). Se actualiza solo cada 30 segundos y
 * se resalta cuando faltan menos de 30 minutos (pedidos-mensaje.md, sección 5).
 */
export function TiempoRestante({ venceEn }: { venceEn: string }) {
  const vence = new Date(venceEn);
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => {
      setAhora(new Date());
    }, 30_000);
    return () => {
      clearInterval(t);
    };
  }, []);
  const segundos = segundosRestantes(vence, ahora);
  const pronto = vencePronto(vence, ahora);
  return (
    <span
      className={cn(
        "text-xs font-semibold",
        segundos === 0 ? "text-red-700" : pronto ? "text-red-700" : "text-muted-foreground",
      )}
      // La hora del servidor y la del navegador difieren por segundos: es esperado.
      suppressHydrationWarning
      data-testid="tiempo-restante"
      data-pronto={pronto || segundos === 0 ? "si" : "no"}
    >
      {segundos === 0 ? "Venció" : `Quedan ${texto(segundos)}`}
    </span>
  );
}
