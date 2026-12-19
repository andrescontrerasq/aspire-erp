"use client";

import type { DatosCotizacion, PuntosEnCaja } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState, type FormEvent } from "react";
import { formatoSoles } from "@/componentes/formatos";
import type { Respuesta } from "../respuesta";
import {
  accionConfirmarCodigoPuntos,
  accionInscribirPuntos,
  accionLiberarCanje,
  accionPedirCodigoPuntos,
} from "./acciones";

/** El canje reservado en este carrito, como lo devuelve la cotización. */
interface CanjeEnCarrito {
  id: string;
  puntos: number;
  monto: string;
}

type Paso =
  | { tipo: "nada" }
  | { tipo: "inscribir"; acepta: boolean }
  | { tipo: "puntos"; valor: string }
  | { tipo: "codigo"; canjeId: string; correo: string; monto: string; puntos: number };

const puntosTexto = (n: number) => n.toLocaleString("es-PE");

/**
 * Bajo el cliente: sus puntos (puntos.md, entrega 7.1d). Inscribir con los términos marcados,
 * ver el saldo y canjear con el código que llega a su correo. El canje se aplica al cobrar.
 * Nunca muestra el documento completo ni el correo sin enmascarar.
 */
export function PuntosCliente({
  clienteId,
  puntos,
  canje,
  avisoCanje,
  carrito,
  revisar,
  onCanje,
  onCambio,
}: {
  clienteId: string;
  puntos: PuntosEnCaja | null;
  canje: CanjeEnCarrito | null;
  avisoCanje: string | null;
  /** El carrito sin el canje, para medir el tope en el servidor. */
  carrito: DatosCotizacion;
  revisar: <T>(r: Respuesta<T>) => r is Extract<Respuesta<T>, { ok: true }>;
  /** El canje reservado (o `null` al quitarlo). */
  onCanje: (canjeId: string | null) => void;
  /** Algo cambió en la cuenta (se inscribió): hay que volver a cotizar. */
  onCambio: () => void;
}) {
  const [paso, setPaso] = useState<Paso>({ tipo: "nada" });
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [nota, setNota] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  if (puntos === null) return null;

  async function correr<T>(accion: () => Promise<Respuesta<T>>): Promise<T | null> {
    setOcupado(true);
    setError(null);
    const r = await accion();
    setOcupado(false);
    if (revisar(r)) return r.datos;
    if (!r.sesionVencida) setError(r.error);
    return null;
  }

  async function inscribir(acepta: boolean) {
    const r = await correr(() => accionInscribirPuntos(clienteId, acepta));
    if (!r) return;
    setPaso({ tipo: "nada" });
    setNota(
      r.terminosEnviados
        ? "Inscrito. Le enviamos los términos a su correo."
        : "Inscrito. No tiene correo en su ficha: entrégale los términos impresos.",
    );
    onCambio();
  }

  async function pedirCodigo(e: FormEvent) {
    e.preventDefault();
    if (paso.tipo !== "puntos") return;
    const cuantos = Number(paso.valor);
    if (!Number.isInteger(cuantos) || cuantos <= 0) {
      setError("Escribe cuántos puntos usa.");
      return;
    }
    const r = await correr(() => accionPedirCodigoPuntos({ puntos: cuantos, carrito }));
    if (!r) return;
    setCodigo("");
    setPaso({ tipo: "codigo", ...r });
  }

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (paso.tipo !== "codigo") return;
    const canjeId = paso.canjeId;
    const r = await correr(() => accionConfirmarCodigoPuntos({ canjeId, codigo }));
    if (!r) return;
    setPaso({ tipo: "nada" });
    setNota(null);
    onCanje(canjeId);
  }

  async function quitar(canjeId: string) {
    await correr(() => accionLiberarCanje(canjeId));
    setPaso({ tipo: "nada" });
    onCanje(null);
  }

  const { saldo, maximo } = puntos;
  return (
    <div className="mt-2 space-y-2 rounded-md border p-2 text-xs" data-testid="puntos-cliente">
      {puntos.estado !== "inscrito" ? (
        puntos.puedeInscribirse ? (
          paso.tipo === "inscribir" ? (
            <div className="space-y-2">
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={paso.acepta}
                  onChange={(e) => setPaso({ tipo: "inscribir", acepta: e.target.checked })}
                  data-testid="puntos-acepta"
                />
                <span>El cliente acepta los términos del programa de puntos.</span>
              </label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={!paso.acepta || ocupado}
                  onClick={() => void inscribir(paso.acepta)}
                  data-testid="puntos-inscribir-confirmar"
                >
                  Inscribir
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPaso({ tipo: "nada" })}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {puntos.estado === "retirado"
                  ? "Se retiró del programa de puntos."
                  : "No está en el programa de puntos."}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPaso({ tipo: "inscribir", acepta: false })}
                data-testid="puntos-inscribir"
              >
                Inscribir
              </Button>
            </div>
          )
        ) : null
      ) : (
        <>
          <p data-testid="puntos-saldo">
            <span className="font-semibold">{puntosTexto(saldo.disponible)} puntos</span>{" "}
            disponibles ({formatoSoles(puntos.valorDisponible)})
            {saldo.porLiberar > 0 && (
              <span className="text-muted-foreground">
                {" "}
                · {puntosTexto(saldo.porLiberar)} por liberar
              </span>
            )}
          </p>
          {canje ? (
            <div className="flex items-center justify-between gap-2" data-testid="puntos-canje">
              <span>
                Canje de {puntosTexto(canje.puntos)} puntos: −{formatoSoles(canje.monto)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={ocupado}
                onClick={() => void quitar(canje.id)}
                data-testid="puntos-quitar"
              >
                Quitar
              </Button>
            </div>
          ) : paso.tipo === "puntos" ? (
            <form className="flex items-center gap-2" onSubmit={(e) => void pedirCodigo(e)}>
              <Input
                aria-label="Puntos que usa"
                inputMode="numeric"
                className="h-8 w-24"
                value={paso.valor}
                onChange={(e) => setPaso({ tipo: "puntos", valor: e.target.value })}
                data-testid="puntos-cantidad"
              />
              <Button type="submit" size="sm" disabled={ocupado} data-testid="puntos-pedir">
                Enviar código
              </Button>
            </form>
          ) : paso.tipo === "codigo" ? (
            <form className="space-y-2" onSubmit={(e) => void confirmar(e)}>
              <p>
                Enviamos un código a {paso.correo} para usar {puntosTexto(paso.puntos)} puntos (
                {formatoSoles(paso.monto)}). Vence en 10 minutos.
              </p>
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Código"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="h-8 w-28"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
                  data-testid="puntos-codigo"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={ocupado || codigo.length !== 6}
                  data-testid="puntos-confirmar"
                >
                  Confirmar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={ocupado}
                  onClick={() => void quitar(paso.canjeId)}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          ) : maximo.puntos > 0 ? (
            puntos.correo === null ? (
              <p className="text-muted-foreground" data-testid="puntos-sin-correo">
                Para canjear, registra un correo en su ficha.
              </p>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  Puede usar hasta {puntosTexto(maximo.puntos)} ({formatoSoles(maximo.monto)})
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPaso({ tipo: "puntos", valor: String(maximo.puntos) })}
                  data-testid="puntos-canjear"
                >
                  Canjear
                </Button>
              </div>
            )
          ) : null}
        </>
      )}
      {avisoCanje && (
        <p role="alert" className="font-semibold text-destructive" data-testid="puntos-aviso">
          {avisoCanje}
        </p>
      )}
      {error && (
        <p role="alert" className="font-semibold text-destructive" data-testid="puntos-error">
          {error}
        </p>
      )}
      {nota && <p data-testid="puntos-nota">{nota}</p>}
    </div>
  );
}
