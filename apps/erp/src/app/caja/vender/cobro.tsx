"use client";

import {
  aTexto,
  comparar,
  esErrorDeNegocio,
  monto,
  pideNumeroOperacion,
  restar,
  sumar,
  validarPagos,
  type MedioPago,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";

/** Medios de la C2a. La nota de crédito llega con la C2c. */
const MEDIOS: readonly MedioPago[] = ["efectivo", "yape", "plin", "tarjeta", "transferencia"];
const BILLETES = ["20", "50", "100", "200"] as const;

export interface PagoDigitado {
  medio: MedioPago;
  monto: string;
  numeroOperacion: string;
}

interface Fila extends PagoDigitado {
  id: number;
}

/** "50", "50,5" o "50.50" → "50.50"; `null` si no es un monto. */
function leerMonto(texto: string): string | null {
  const limpio = texto.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(limpio)) return null;
  return aTexto(monto(limpio));
}

/**
 * Cobro con uno o varios medios (sección 6). El vuelto y lo que falta se calculan aquí con la
 * misma regla de `core` (`validarPagos`); la venta la vuelve a validar en el servidor.
 */
export function Cobro({
  total,
  onCobrar,
  onCerrar,
}: {
  total: string;
  /** Devuelve el error del servidor, o `null` si se cobró. */
  onCobrar: (pagos: PagoDigitado[]) => Promise<string | null>;
  onCerrar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const primerMonto = useRef<HTMLInputElement>(null);
  const base = useId();
  const siguiente = useRef(1);
  const [filas, setFilas] = useState<Fila[]>([
    { id: 0, medio: "efectivo", monto: "", numeroOperacion: "" },
  ]);
  /** El medio recién agregado: el foco va a su número de operación. */
  const [agregado, setAgregado] = useState<number | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [errorServidor, setErrorServidor] = useState<string | null>(null);

  useEffect(() => {
    const d = dialogo.current;
    if (d && !d.open) d.showModal();
    primerMonto.current?.focus();
  }, []);

  const conMonto = filas.flatMap((f) => {
    const valor = leerMonto(f.monto);
    return valor === null ? [] : [{ ...f, monto: valor }];
  });
  const malEscritos = filas.some((f) => f.monto.trim() !== "" && leerMonto(f.monto) === null);
  let vuelto: string | null = null;
  let problema: string | null = null;
  if (malEscritos) {
    problema = "Escribe los montos como 50 o 50.50.";
  } else {
    try {
      vuelto = validarPagos(
        total,
        conMonto.map((f) => ({
          medio: f.medio,
          monto: f.monto,
          numeroOperacion: f.numeroOperacion.trim() || null,
        })),
      ).vuelto;
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      problema = error.message;
    }
  }

  const pagado = sumar(monto("0"), ...conMonto.map((f) => monto(f.monto)));
  const falta = restar(monto(total), pagado);

  function cambiar(id: number, cambios: Partial<PagoDigitado>) {
    setErrorServidor(null);
    setFilas((actuales) => actuales.map((f) => (f.id === id ? { ...f, ...cambios } : f)));
  }

  function agregarMedio() {
    const id = siguiente.current++;
    const resto = comparar(falta, monto("0")) > 0 ? aTexto(falta) : "";
    const usado = new Set(filas.map((f) => f.medio));
    const medio = MEDIOS.find((m) => m !== "efectivo" && !usado.has(m)) ?? "yape";
    setFilas((actuales) => [...actuales, { id, medio, monto: resto, numeroOperacion: "" }]);
    setAgregado(id);
  }

  /** Billete rápido: el efectivo recibido es ese billete. */
  function billete(valor: string) {
    const efectivo = filas.find((f) => f.medio === "efectivo");
    if (efectivo) cambiar(efectivo.id, { monto: valor });
    else {
      const id = siguiente.current++;
      setFilas((actuales) => [
        ...actuales,
        { id, medio: "efectivo", monto: valor, numeroOperacion: "" },
      ]);
    }
  }

  /** «Exacto»: el efectivo completa lo que falta, sin vuelto. */
  function exacto() {
    const efectivo = filas.find((f) => f.medio === "efectivo");
    if (!efectivo) return;
    const otros = sumar(
      monto("0"),
      ...conMonto.filter((f) => f.id !== efectivo.id).map((f) => monto(f.monto)),
    );
    const resto = restar(monto(total), otros);
    cambiar(efectivo.id, { monto: comparar(resto, monto("0")) > 0 ? aTexto(resto) : "" });
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (problema !== null || enviando) return;
    setEnviando(true);
    const error = await onCobrar(conMonto);
    setEnviando(false);
    if (error) setErrorServidor(error);
  }

  return (
    <dialog
      ref={dialogo}
      onCancel={(e) => {
        e.preventDefault();
        if (!enviando) onCerrar();
      }}
      aria-labelledby={`${base}-titulo`}
      className="m-auto w-full max-w-xl rounded-xl border bg-card p-0 text-foreground backdrop:bg-black/40"
      data-testid="cobro"
    >
      <form onSubmit={(e) => void enviar(e)} className="space-y-5 p-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id={`${base}-titulo`} className="font-display text-xl font-bold text-aspire-azul">
            Cobrar
          </h2>
          <p className="font-display text-3xl font-bold text-aspire-azul" data-testid="cobro-total">
            {formatoSoles(total)}
          </p>
        </div>

        <div className="space-y-3">
          {filas.map((f, i) => {
            const conOperacion = pideNumeroOperacion(f.medio);
            return (
              <div
                key={f.id}
                className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[9rem_1fr_1fr_auto] sm:items-end"
                data-testid={`pago-${String(i)}`}
              >
                <div className="space-y-1">
                  <label
                    htmlFor={`${base}-medio-${String(f.id)}`}
                    className="block text-xs font-semibold"
                  >
                    Medio
                  </label>
                  <Selector
                    id={`${base}-medio-${String(f.id)}`}
                    value={f.medio}
                    onChange={(e) => cambiar(f.id, { medio: e.target.value as MedioPago })}
                  >
                    {MEDIOS.map((m) => (
                      <option key={m} value={m}>
                        {NOMBRE_MEDIO_PAGO[m]}
                      </option>
                    ))}
                  </Selector>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${base}-monto-${String(f.id)}`}
                    className="block text-xs font-semibold"
                  >
                    {f.medio === "efectivo" ? "Recibido (S/)" : "Monto (S/)"}
                  </label>
                  <Input
                    id={`${base}-monto-${String(f.id)}`}
                    ref={i === 0 ? primerMonto : undefined}
                    inputMode="decimal"
                    autoComplete="off"
                    value={f.monto}
                    onChange={(e) => cambiar(f.id, { monto: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  {conOperacion && (
                    <>
                      <label
                        htmlFor={`${base}-operacion-${String(f.id)}`}
                        className="block text-xs font-semibold"
                      >
                        {f.medio === "tarjeta" ? "N.º de voucher" : "N.º de operación"}
                      </label>
                      <Input
                        id={`${base}-operacion-${String(f.id)}`}
                        autoFocus={f.id === agregado}
                        autoComplete="off"
                        maxLength={40}
                        value={f.numeroOperacion}
                        onChange={(e) => cambiar(f.id, { numeroOperacion: e.target.value })}
                      />
                    </>
                  )}
                </div>
                <div>
                  {filas.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setFilas((actuales) => actuales.filter((x) => x.id !== f.id))}
                      className="h-10 rounded px-2 text-lg text-muted-foreground hover:bg-secondary hover:text-destructive"
                      aria-label={`Quitar el pago con ${NOMBRE_MEDIO_PAGO[f.medio]}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filas.some((f) => f.medio === "efectivo") && (
            <>
              {BILLETES.map((b) => (
                <Button
                  key={b}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => billete(b)}
                >
                  S/ {b}
                </Button>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={exacto}>
                Exacto
              </Button>
            </>
          )}
          {filas.length < MEDIOS.length && (
            <Button type="button" variant="outline" size="sm" onClick={agregarMedio}>
              + Otro medio
            </Button>
          )}
        </div>

        <div className="rounded-lg bg-secondary p-4 text-sm" aria-live="polite">
          {vuelto !== null ? (
            <p className="flex items-baseline justify-between">
              <span className="font-semibold">Vuelto</span>
              <span
                className="font-display text-2xl font-bold text-aspire-azul"
                data-testid="vuelto"
              >
                {formatoSoles(vuelto)}
              </span>
            </p>
          ) : (
            <p className="font-semibold" data-testid="cobro-problema">
              {problema}
            </p>
          )}
        </div>

        {errorServidor && (
          <p
            role="alert"
            className="text-sm font-semibold text-destructive"
            data-testid="mensaje-error"
          >
            {errorServidor}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={onCerrar} disabled={enviando}>
            Volver al carrito
          </Button>
          <Button type="submit" disabled={problema !== null || enviando} className="min-w-40">
            {enviando ? "Cobrando…" : "Confirmar cobro"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
