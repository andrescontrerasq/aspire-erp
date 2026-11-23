"use client";

import { Input } from "@aspire/ui/input";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Selector } from "@/componentes/campos";
import type { Respuesta } from "./respuesta";
import { accionListarAprobadores } from "./vender/acciones";

export type Revisar = <T>(r: Respuesta<T>) => r is Extract<Respuesta<T>, { ok: true }>;

/**
 * Quién aprueba y su PIN (sección 7): las encargadas de la tienda y los admins con PIN, menos
 * `excluir` (quien pide, quien cobró la venta: punto 26). El servidor lo vuelve a revisar.
 * Sirve para anular, corregir el pago y devolver.
 */
export function useAprobacionPin({ excluir, revisar }: { excluir: string[]; revisar: Revisar }) {
  const excluidos = excluir.join(",");
  const [aprobadores, setAprobadores] = useState<{ id: string; etiqueta: string }[] | null>(null);
  const [aprobadorId, setAprobadorId] = useState("");
  const [pin, setPin] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campoPin = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void accionListarAprobadores().then((r) => {
      if (!revisar(r)) {
        if (!r.sesionVencida) setError(r.error);
        return;
      }
      const posibles = r.datos
        .filter((a) => !excluidos.split(",").includes(a.id))
        .map((a) => ({
          id: a.id,
          etiqueta: `${a.nombre} (${a.rol === "admin" ? "admin" : "encargada"})`,
        }));
      setAprobadores(posibles);
      setAprobadorId(posibles[0]?.id ?? "");
    });
  }, [revisar, excluidos]);

  async function enviar<T>(llamar: () => Promise<Respuesta<T>>, onOk: (datos: T) => void) {
    if (enviando) return;
    setEnviando(true);
    setError(null);
    const r = await llamar();
    // Si salió bien, sigue ocupado hasta que la pantalla cambia (lista nueva, otra página).
    if (revisar(r)) {
      onOk(r.datos);
      return;
    }
    setEnviando(false);
    if (r.sesionVencida) return;
    setError(r.error);
    setPin("");
    campoPin.current?.focus();
  }

  return {
    aprobadores,
    aprobadorId,
    setAprobadorId,
    pin,
    setPin,
    enviando,
    error,
    setError,
    campoPin,
    enviar,
    listo: aprobadorId !== "" && /^\d{6}$/.test(pin) && !enviando,
  };
}

/** Quién aprueba y su PIN. El ref del PIN va aparte: no se lee al dibujar. */
export function CamposAprobacionPin({
  a,
  campoPin,
}: {
  a: Omit<ReturnType<typeof useAprobacionPin>, "campoPin">;
  campoPin: RefObject<HTMLInputElement | null>;
}) {
  const base = useId();
  return (
    <>
      {a.aprobadores === null && !a.error && (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      )}
      {a.aprobadores?.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="sin-aprobadores">
          No hay otra persona con PIN de aprobación en esta tienda.
        </p>
      )}
      {a.aprobadores && a.aprobadores.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <div className="space-y-1">
            <label htmlFor={`${base}-aprobador`} className="block text-sm font-semibold">
              Aprueba
            </label>
            <Selector
              id={`${base}-aprobador`}
              value={a.aprobadorId}
              onChange={(e) => {
                a.setAprobadorId(e.target.value);
                a.setError(null);
              }}
            >
              {a.aprobadores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.etiqueta}
                </option>
              ))}
            </Selector>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${base}-pin`} className="block text-sm font-semibold">
              PIN
            </label>
            <Input
              id={`${base}-pin`}
              ref={campoPin}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={a.pin}
              onChange={(e) => {
                a.setPin(e.target.value.replace(/\D/g, ""));
                a.setError(null);
              }}
              className="text-center text-lg tracking-widest"
            />
          </div>
        </div>
      )}
      {a.error && (
        <p role="alert" className="text-sm font-semibold text-destructive" data-testid="error-pin">
          {a.error}
        </p>
      )}
    </>
  );
}
