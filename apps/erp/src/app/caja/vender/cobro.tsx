"use client";

import type { NotaCreditoConsultada } from "@aspire/core";
import {
  aTexto,
  comparar,
  esErrorDeNegocio,
  monto,
  pideNumeroOperacion,
  restar,
  sumar,
  validarPagoConNota,
  validarPagos,
  type MedioPago,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";
import { leerNumeroComprobante } from "../numero";
import { accionConsultarNota } from "./acciones";
import type { Revisar } from "./descuento";

/** Los medios que se escriben. La nota de crédito va aparte: se busca y se usa entera. */
const MEDIOS: readonly PagoDigitado["medio"][] = [
  "efectivo",
  "yape",
  "plin",
  "tarjeta",
  "transferencia",
];
const BILLETES = ["20", "50", "100", "200"] as const;
/** Revisión mínima en pantalla; el servidor valida con Zod. */
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** El correo que la cliente aceptó (facturacion.md, sección 8, E1). */
export interface CorreoEnCobro {
  email: string;
  acepta: true;
}

export interface PagoDigitado {
  /** La pasarela es solo de la tienda web: la caja no la cobra. */
  medio: Exclude<MedioPago, "pasarela">;
  monto: string;
  numeroOperacion: string;
  /** Solo en `nota_credito`. */
  notaCreditoId?: string;
}

/** La nota que trae el cliente y cuándo la vio la caja (para saber si ya venció). */
export interface NotaEnCobro {
  consultada: NotaCreditoConsultada;
  vistaEn: Date;
}

interface Fila extends PagoDigitado {
  id: number;
}

/**
 * Lo que paga la nota en esta venta, con la regla de `core` (entera, una vez, en su tienda, sin
 * vencer y en una compra de igual o mayor total). La venta lo vuelve a validar.
 */
function revisarNota(
  nota: NotaEnCobro,
  total: string,
): { monto: string; problema: null } | { monto: null; problema: string } {
  const c = nota.consultada;
  try {
    const r = validarPagoConNota({
      nota: {
        id: c.notaCreditoId,
        total: c.total,
        localId: c.deOtraTienda ? "otra" : "esta",
        venceEn: new Date(c.venceEn),
        usada: c.usada,
      },
      totalVenta: total,
      localId: "esta",
      ahora: nota.vistaEn,
    });
    return { monto: r.montoNota, problema: null };
  } catch (error) {
    if (!esErrorDeNegocio(error)) throw error;
    return { monto: null, problema: error.message };
  }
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
  nota,
  revisar,
  onNota,
  onCobrar,
  clienteConFicha,
  onCerrar,
}: {
  total: string;
  /** La nota de crédito elegida; queda en el carrito si se vuelve a agregar productos. */
  nota: NotaEnCobro | null;
  revisar: Revisar;
  onNota: (nota: NotaEnCobro | null) => void;
  /** Devuelve el error del servidor, o `null` si se cobró. */
  onCobrar: (
    pagos: PagoDigitado[],
    correo: CorreoEnCobro | null,
    guardarCorreoEnFicha: boolean,
  ) => Promise<string | null>;
  /** Hay un cliente con ficha (no VARIOS): se puede ofrecer guardar su correo. */
  clienteConFicha: boolean;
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
  /** Buscar la nota: se escribe su serie y número o se escanea la nota impresa. */
  const [buscarNota, setBuscarNota] = useState(false);
  const [numeroNota, setNumeroNota] = useState("");
  const [consultandoNota, setConsultandoNota] = useState(false);
  const [errorNota, setErrorNota] = useState<string | null>(null);
  /** «Enviar al correo»: solo si la cliente lo pide y acepta recibirlo ahí (Ley 29733). */
  const [conCorreo, setConCorreo] = useState(false);
  const [correo, setCorreo] = useState("");
  const [aceptaCorreo, setAceptaCorreo] = useState(false);
  /** Segunda casilla, opcional: guardar este correo en la ficha (nunca con VARIOS). */
  const [guardarEnFicha, setGuardarEnFicha] = useState(false);

  useEffect(() => {
    const d = dialogo.current;
    if (d && !d.open) d.showModal();
    primerMonto.current?.focus();
  }, []);

  const notaRevisada = nota ? revisarNota(nota, total) : null;
  const pagoNota: PagoDigitado[] =
    nota && notaRevisada?.monto
      ? [
          {
            medio: "nota_credito",
            monto: notaRevisada.monto,
            numeroOperacion: "",
            notaCreditoId: nota.consultada.notaCreditoId,
          },
        ]
      : [];
  const conMonto = filas.flatMap((f) => {
    const valor = leerMonto(f.monto);
    return valor === null ? [] : [{ ...f, monto: valor }];
  });
  const malEscritos = filas.some((f) => f.monto.trim() !== "" && leerMonto(f.monto) === null);
  let vuelto: string | null = null;
  let problema: string | null = null;
  if (notaRevisada?.problema) {
    problema = notaRevisada.problema;
  } else if (malEscritos) {
    problema = "Escribe los montos como 50 o 50.50.";
  } else {
    try {
      vuelto = validarPagos(
        total,
        [...pagoNota, ...conMonto].map((f) => ({
          medio: f.medio,
          monto: f.monto,
          numeroOperacion: f.numeroOperacion.trim() || null,
          ...(f.notaCreditoId ? { notaCreditoId: f.notaCreditoId } : {}),
        })),
      ).vuelto;
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      problema = error.message;
    }
  }

  const correoEscrito = conCorreo ? correo.trim() : "";
  const problemaCorreo =
    correoEscrito === ""
      ? null
      : !CORREO.test(correoEscrito)
        ? "Revisa el correo."
        : !aceptaCorreo
          ? "Marca que la cliente acepta recibir el comprobante en este correo."
          : null;
  const correoAceptado: CorreoEnCobro | null =
    correoEscrito !== "" && problemaCorreo === null ? { email: correoEscrito, acepta: true } : null;

  const pagado = sumar(monto("0"), ...[...pagoNota, ...conMonto].map((f) => monto(f.monto)));
  const falta = restar(monto(total), pagado);

  async function consultarNota() {
    const leido = leerNumeroComprobante(numeroNota);
    if (!leido) {
      setErrorNota("Escribe la serie y el número de la nota, por ejemplo B001-15.");
      return;
    }
    setConsultandoNota(true);
    setErrorNota(null);
    const r = await accionConsultarNota(leido);
    setConsultandoNota(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setErrorNota(r.error);
      return;
    }
    setErrorServidor(null);
    onNota({ consultada: r.datos, vistaEn: new Date() });
    setBuscarNota(false);
    setNumeroNota("");
    primerMonto.current?.focus();
  }

  /** Enter en el número de la nota la busca; no cobra. */
  function alEscribirNota(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      void consultarNota();
    }
  }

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
      ...pagoNota.map((f) => monto(f.monto)),
      ...conMonto.filter((f) => f.id !== efectivo.id).map((f) => monto(f.monto)),
    );
    const resto = restar(monto(total), otros);
    cambiar(efectivo.id, { monto: comparar(resto, monto("0")) > 0 ? aTexto(resto) : "" });
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (problema !== null || problemaCorreo !== null || enviando) return;
    setEnviando(true);
    const error = await onCobrar(
      [...pagoNota, ...conMonto],
      correoAceptado,
      clienteConFicha && guardarEnFicha && correoAceptado !== null,
    );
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
                    onChange={(e) =>
                      cambiar(f.id, { medio: e.target.value as PagoDigitado["medio"] })
                    }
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

        {nota ? (
          <div
            className="flex items-center justify-between gap-3 rounded-lg border border-aspire-indigo/40 bg-aspire-lavanda/40 p-3"
            data-testid="pago-nota"
          >
            <div className="text-sm">
              <p className="font-semibold">Nota de crédito {nota.consultada.numero}</p>
              <p className="text-xs text-muted-foreground">
                Vence {formatoFechaHora(new Date(nota.consultada.venceEn))} · se usa entera
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-semibold">{formatoSoles(nota.consultada.total)}</span>
              <button
                type="button"
                onClick={() => onNota(null)}
                className="h-10 rounded px-2 text-lg text-muted-foreground hover:bg-secondary hover:text-destructive"
                aria-label="Quitar la nota de crédito"
              >
                ×
              </button>
            </div>
          </div>
        ) : (
          buscarNota && (
            <div className="space-y-1 rounded-lg border p-3">
              <label htmlFor={`${base}-nota`} className="block text-xs font-semibold">
                N.º de la nota de crédito
              </label>
              <div className="flex gap-2">
                <Input
                  id={`${base}-nota`}
                  autoFocus
                  autoComplete="off"
                  maxLength={15}
                  placeholder="B001-15"
                  value={numeroNota}
                  onChange={(e) => {
                    setNumeroNota(e.target.value);
                    setErrorNota(null);
                  }}
                  onKeyDown={alEscribirNota}
                  data-testid="numero-nota"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={consultandoNota}
                  onClick={() => void consultarNota()}
                >
                  Buscar
                </Button>
              </div>
              {errorNota && (
                <p className="text-xs font-semibold text-destructive" data-testid="error-nota">
                  {errorNota}
                </p>
              )}
            </div>
          )
        )}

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
          {!nota && !buscarNota && (
            <Button type="button" variant="outline" size="sm" onClick={() => setBuscarNota(true)}>
              + Nota de crédito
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

        {conCorreo ? (
          <fieldset className="space-y-2 rounded-lg border p-3" data-testid="cobro-correo">
            <legend className="px-1 text-sm font-semibold">Enviar el comprobante al correo</legend>
            <label className="block space-y-1 text-sm">
              <span>Correo de la cliente</span>
              <Input
                type="email"
                inputMode="email"
                autoComplete="off"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                maxLength={254}
                disabled={enviando}
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={aceptaCorreo}
                onChange={(e) => setAceptaCorreo(e.target.checked)}
                disabled={enviando}
                className="mt-0.5 size-4 accent-aspire-azul"
              />
              <span>La cliente acepta recibir su comprobante en este correo.</span>
            </label>
            {clienteConFicha && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={guardarEnFicha}
                  onChange={(e) => setGuardarEnFicha(e.target.checked)}
                  disabled={enviando}
                  className="mt-0.5 size-4 accent-aspire-azul"
                  data-testid="guardar-correo-ficha"
                />
                <span>
                  Guardar este correo en la ficha del cliente, si todavía no tiene uno (opcional).
                </span>
              </label>
            )}
            {problemaCorreo && (
              <p className="text-sm font-semibold text-destructive" data-testid="correo-problema">
                {problemaCorreo}
              </p>
            )}
          </fieldset>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConCorreo(true)}
            disabled={enviando}
          >
            Enviar al correo
          </Button>
        )}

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
          <Button
            type="submit"
            disabled={problema !== null || problemaCorreo !== null || enviando}
            className="min-w-40"
          >
            {enviando ? "Emitiendo comprobante…" : "Confirmar cobro"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
