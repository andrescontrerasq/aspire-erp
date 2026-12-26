"use client";

import { aTexto, comparar, monto, restar, sumar } from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useId } from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";

export type MedioCaja = "efectivo" | "yape" | "plin" | "tarjeta" | "transferencia";

export interface FilaPago {
  medio: MedioCaja;
  monto: string;
  numeroOperacion: string;
}

const MEDIOS: [MedioCaja, string][] = [
  ["efectivo", "Efectivo"],
  ["yape", "Yape"],
  ["plin", "Plin"],
  ["tarjeta", "Tarjeta"],
  ["transferencia", "Transferencia"],
];

/** `"12,5"` → `"12.50"`; vacío o inválido → `null`. */
export function leerSoles(texto: string): string | null {
  const limpio = texto.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(limpio)) return null;
  return aTexto(monto(limpio));
}

/** Lo que falta y el vuelto (solo del efectivo), como lo valida `core` al cobrar. */
export function resumenPagos(total: string, filas: readonly FilaPago[]) {
  const pagado = sumar(monto("0"), ...filas.map((f) => monto(leerSoles(f.monto) ?? "0")));
  const diferencia = restar(pagado, monto(total));
  return {
    falta: comparar(diferencia, monto("0")) < 0 ? aTexto(diferencia.negated()) : "0.00",
    vuelto: comparar(diferencia, monto("0")) > 0 ? aTexto(diferencia) : "0.00",
  };
}

/** Uno o varios medios de la caja (sin nota de crédito ni pasarela). */
export function Pagos({
  total,
  filas,
  onCambiar,
}: {
  total: string;
  filas: FilaPago[];
  onCambiar: (filas: FilaPago[]) => void;
}) {
  const base = useId();
  const { falta, vuelto } = resumenPagos(total, filas);
  const cambiar = (i: number, cambio: Partial<FilaPago>) =>
    onCambiar(filas.map((f, j) => (j === i ? { ...f, ...cambio } : f)));

  return (
    <div className="space-y-3">
      {filas.map((f, i) => (
        <div key={i} className="grid items-end gap-3 sm:grid-cols-[10rem_9rem_1fr_auto]">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Medio</span>
            <Selector
              aria-label={`Medio ${i + 1}`}
              value={f.medio}
              onChange={(e) => cambiar(i, { medio: e.target.value as MedioCaja })}
            >
              {MEDIOS.map(([clave, nombre]) => (
                <option key={clave} value={clave}>
                  {nombre}
                </option>
              ))}
            </Selector>
          </label>
          <label className="flex flex-col gap-1 text-sm" htmlFor={`${base}-monto-${i}`}>
            <span className="font-semibold">Monto (S/)</span>
            <Input
              id={`${base}-monto-${i}`}
              inputMode="decimal"
              value={f.monto}
              onChange={(e) => cambiar(i, { monto: e.target.value })}
            />
          </label>
          {f.medio === "efectivo" ? (
            <span />
          ) : (
            <label className="flex flex-col gap-1 text-sm" htmlFor={`${base}-op-${i}`}>
              <span className="font-semibold">N.° de operación</span>
              <Input
                id={`${base}-op-${i}`}
                maxLength={40}
                value={f.numeroOperacion}
                onChange={(e) => cambiar(i, { numeroOperacion: e.target.value })}
              />
            </label>
          )}
          {filas.length > 1 ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => onCambiar(filas.filter((_, j) => j !== i))}
            >
              Quitar
            </Button>
          ) : (
            <span />
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <Button
          type="button"
          variant="outline"
          onClick={() => onCambiar([...filas, { medio: "yape", monto: "", numeroOperacion: "" }])}
        >
          Otro medio
        </Button>
        <span data-testid="resumen-pago">
          {falta !== "0.00" ? `Falta ${formatoSoles(falta)}` : `Vuelto ${formatoSoles(vuelto)}`}
        </span>
      </div>
    </div>
  );
}

export function pagosParaEnviar(filas: readonly FilaPago[]) {
  return filas
    .filter((f) => leerSoles(f.monto) !== null)
    .map((f) => ({
      medio: f.medio,
      monto: leerSoles(f.monto) ?? "0",
      numeroOperacion: f.medio === "efectivo" ? null : f.numeroOperacion.trim() || null,
    }));
}
