"use client";

import type { Cotizacion, DatosCotizacion } from "@aspire/core";
import {
  aTexto,
  comparar,
  monto,
  MOTIVOS_DESCUENTO,
  type MotivoDescuento,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_MOTIVO_DESCUENTO } from "@/componentes/nombres";
import type { Respuesta } from "../respuesta";
import { accionCotizar } from "./acciones";
import { Dialogo } from "./dialogo";

/** El descuento de una línea tal como lo pidió la caja (sección 5). */
export interface DescuentoLinea {
  tipo: "monto" | "porcentaje";
  valor: string;
  motivo: MotivoDescuento;
  motivoTexto: string | null;
}

/** El descuento sobre el total: el total final que se pidió (sección 5). */
export interface DescuentoTotal {
  total: string;
  motivo: MotivoDescuento;
  motivoTexto: string | null;
}

export type Revisar = <T>(r: Respuesta<T>) => r is Extract<Respuesta<T>, { ok: true }>;

export function esMotivo(valor: unknown): valor is MotivoDescuento {
  return typeof valor === "string" && (MOTIVOS_DESCUENTO as readonly string[]).includes(valor);
}

/** "3,8" o "3.80" → "3.80"; `null` si no es un monto mayor que cero. */
export function leerMonto(texto: string): string | null {
  const limpio = texto.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(limpio)) return null;
  const valor = monto(limpio);
  return comparar(valor, monto("0")) > 0 ? aTexto(valor) : null;
}

/** "10" o "7,5" → "7.5"; `null` si no es un porcentaje entre 0 y 100. */
function leerPorcentaje(texto: string): string | null {
  const limpio = texto.trim().replace(",", ".").replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(limpio)) return null;
  const valor = monto(limpio);
  if (comparar(valor, monto("0")) <= 0 || comparar(valor, monto("100")) > 0) return null;
  return limpio;
}

/** Lo que dice la caja sobre la aprobación que haría falta (sin costos). */
export function textoAprobacion(l: {
  aprobacionDescuento: "ninguna" | "encargada" | "admin";
  bajoCosto: boolean;
}): string | null {
  if (l.bajoCosto) return "Requiere aprobación de admin";
  if (l.aprobacionDescuento === "admin") return "El descuento requiere aprobación de admin";
  if (l.aprobacionDescuento === "encargada") {
    return "El descuento requiere aprobación de una encargada";
  }
  return null;
}

/**
 * Cotiza en el servidor lo que el diálogo propone, sin tocar el carrito (una vuelta por cambio,
 * con una pausa corta para no cotizar cada tecla). Solo vale la respuesta del último pedido.
 */
function useVistaPrevia(datos: DatosCotizacion | null, revisar: Revisar) {
  const [estado, setEstado] = useState<{
    para: string;
    cotizacion: Cotizacion | null;
    error: string | null;
  } | null>(null);
  const clave = datos ? JSON.stringify(datos) : "";
  const pedido = useRef(0);
  useEffect(() => {
    if (!datos) return;
    const numero = ++pedido.current;
    const espera = setTimeout(() => {
      void accionCotizar(datos).then((r) => {
        if (numero !== pedido.current) return;
        if (revisar(r)) setEstado({ para: clave, cotizacion: r.datos, error: null });
        else if (!r.sesionVencida) setEstado({ para: clave, cotizacion: null, error: r.error });
      });
    }, 250);
    return () => clearTimeout(espera);
    // `clave` resume `datos`: cotizar de nuevo solo cuando cambia lo pedido.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, revisar]);
  const vigente = datos !== null && estado?.para === clave;
  return {
    cotizacion: vigente ? estado.cotizacion : null,
    error: vigente ? estado.error : null,
    cargando: datos !== null && !vigente,
  };
}

function CampoMotivo({
  base,
  motivo,
  texto,
  onMotivo,
  onTexto,
}: {
  base: string;
  motivo: MotivoDescuento | "";
  texto: string;
  onMotivo: (m: MotivoDescuento | "") => void;
  onTexto: (t: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <label htmlFor={`${base}-motivo`} className="block text-sm font-semibold">
          Motivo
        </label>
        <Selector
          id={`${base}-motivo`}
          value={motivo}
          onChange={(e) => onMotivo(esMotivo(e.target.value) ? e.target.value : "")}
        >
          <option value="">Elige el motivo</option>
          {MOTIVOS_DESCUENTO.map((m) => (
            <option key={m} value={m}>
              {NOMBRE_MOTIVO_DESCUENTO[m]}
            </option>
          ))}
        </Selector>
      </div>
      {motivo === "otro" && (
        <div className="space-y-1">
          <label htmlFor={`${base}-texto`} className="block text-sm font-semibold">
            ¿Cuál?
          </label>
          <Input
            id={`${base}-texto`}
            autoComplete="off"
            maxLength={200}
            value={texto}
            onChange={(e) => onTexto(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}

function motivoListo(motivo: MotivoDescuento | "", texto: string): string | null {
  if (motivo === "") return "Elige el motivo del descuento.";
  if (motivo === "otro" && texto.trim() === "") return "Escribe el motivo del descuento.";
  return null;
}

function Aviso({ texto, tono }: { texto: string; tono: "error" | "aviso" | "ok" }) {
  return (
    <p
      className={cn(
        "text-sm font-semibold",
        tono === "error" && "text-destructive",
        tono === "aviso" && "text-amber-700",
        tono === "ok" && "text-emerald-700",
      )}
      data-testid="descuento-aviso"
    >
      {texto}
    </p>
  );
}

/** Descuento de una línea (F3): monto o porcentaje del bruto, con motivo (sección 5). */
export function DialogoDescuentoLinea({
  skuId,
  cantidad,
  nombre,
  clienteId,
  actual,
  revisar,
  onAplicar,
  onCerrar,
}: {
  skuId: string;
  cantidad: number;
  nombre: string;
  /** El cliente del carrito (su lista puede cambiar el precio); `null` = VARIOS. */
  clienteId: string | null;
  actual: DescuentoLinea | null;
  revisar: Revisar;
  onAplicar: (d: DescuentoLinea | null) => void;
  onCerrar: () => void;
}) {
  const base = useId();
  const [tipo, setTipo] = useState<DescuentoLinea["tipo"]>(actual?.tipo ?? "porcentaje");
  const [valor, setValor] = useState(actual?.valor ?? "");
  const [motivo, setMotivo] = useState<MotivoDescuento | "">(actual?.motivo ?? "");
  const [texto, setTexto] = useState(actual?.motivoTexto ?? "");

  const leido = tipo === "monto" ? leerMonto(valor) : leerPorcentaje(valor);
  const vista = useVistaPrevia(
    leido === null
      ? null
      : {
          clienteId,
          lineas: [
            {
              skuId,
              cantidad,
              descuento: { tipo, valor: leido },
              // La vista previa necesita un motivo; el que vale es el que se elija.
              motivo: motivo || "ajuste_precio",
              motivoTexto: motivo === "otro" ? texto.trim() || "—" : null,
            },
          ],
        },
    revisar,
  );
  const linea = vista.cotizacion?.lineas[0] ?? null;
  const faltaMotivo = motivoListo(motivo, texto);
  const sinEfecto = linea !== null && comparar(monto(linea.descuento), monto("0")) === 0;
  const puedeAplicar = leido !== null && linea !== null && !faltaMotivo && !sinEfecto;

  function aplicar(e: FormEvent) {
    e.preventDefault();
    if (!puedeAplicar || motivo === "") return;
    onAplicar({ tipo, valor: leido, motivo, motivoTexto: motivo === "otro" ? texto.trim() : null });
  }

  const aprobacion = linea ? textoAprobacion(linea) : null;
  return (
    <Dialogo titulo="Descuento de la línea" testId="dialogo-descuento" onCerrar={onCerrar}>
      <p className="text-sm text-muted-foreground">
        {nombre} · {cantidad} {cantidad === 1 ? "unidad" : "unidades"}
      </p>
      <form onSubmit={aplicar} className="space-y-4">
        <div className="flex gap-2" role="radiogroup" aria-label="Tipo de descuento">
          {(["porcentaje", "monto"] as const).map((t) => (
            <Button
              key={t}
              type="button"
              role="radio"
              aria-checked={tipo === t}
              variant={tipo === t ? "default" : "outline"}
              size="sm"
              onClick={() => setTipo(t)}
            >
              {t === "porcentaje" ? "Porcentaje (%)" : "Monto (S/)"}
            </Button>
          ))}
        </div>
        <div className="space-y-1">
          <label htmlFor={`${base}-valor`} className="block text-sm font-semibold">
            {tipo === "porcentaje" ? "Descuento (%)" : "Descuento (S/)"}
          </label>
          <Input
            id={`${base}-valor`}
            autoFocus
            data-autofocus
            inputMode="decimal"
            autoComplete="off"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            className="h-12 text-lg"
          />
        </div>
        <CampoMotivo
          base={base}
          motivo={motivo}
          texto={texto}
          onMotivo={setMotivo}
          onTexto={setTexto}
        />

        <div className="space-y-1 rounded-lg bg-secondary p-4 text-sm" aria-live="polite">
          {valor.trim() !== "" && leido === null && (
            <Aviso
              tono="error"
              texto={
                tipo === "porcentaje"
                  ? "Escribe un porcentaje como 5 o 7.5."
                  : "Escribe un monto como 5 o 3.80."
              }
            />
          )}
          {vista.error && <Aviso tono="error" texto={vista.error} />}
          {vista.cargando && <p className="text-muted-foreground">Calculando…</p>}
          {linea && (
            <>
              <p className="flex justify-between">
                <span className="text-muted-foreground">Sin descuento</span>
                <span>{formatoSoles(linea.bruto)}</span>
              </p>
              <p className="flex justify-between">
                <span className="text-muted-foreground">Descuento</span>
                <span data-testid="vista-descuento">
                  −{formatoSoles(linea.descuento)} ({linea.porcentajeDescuento} %)
                </span>
              </p>
              <p className="flex items-baseline justify-between border-t pt-2">
                <span className="font-semibold">Total de la línea</span>
                <span
                  className="font-display text-2xl font-bold text-aspire-azul"
                  data-testid="vista-total"
                >
                  {formatoSoles(linea.total)}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                El total sube a múltiplos de S/ 0.10: el descuento nunca pasa lo pedido.
              </p>
              {sinEfecto ? (
                <Aviso tono="error" texto="El descuento es menor a S/ 0.10: no cambia el total." />
              ) : aprobacion ? (
                <Aviso tono="aviso" texto={aprobacion} />
              ) : (
                <Aviso tono="ok" texto="Dentro de tu tope: no necesita aprobación." />
              )}
            </>
          )}
        </div>
        {leido !== null && faltaMotivo && <Aviso tono="error" texto={faltaMotivo} />}

        <div className="flex flex-wrap justify-end gap-3">
          {actual && (
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              onClick={() => onAplicar(null)}
            >
              Quitar descuento
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onCerrar}>
            Volver
          </Button>
          <Button type="submit" disabled={!puedeAplicar}>
            Aplicar descuento
          </Button>
        </div>
      </form>
    </Dialogo>
  );
}

/**
 * Descuento sobre el total (F6, «te dejo las tres en S/ 200»): se escribe el total final y el
 * servidor lo reparte entre las líneas. Reemplaza los descuentos por línea.
 */
export function DialogoDescuentoTotal({
  lineas,
  sinDescuento,
  clienteId,
  actual,
  revisar,
  onAplicar,
  onCerrar,
}: {
  lineas: { skuId: string; cantidad: number; nombre: string }[];
  /** `null` = VARIOS. */
  clienteId: string | null;
  /** El total del carrito sin ningún descuento. */
  sinDescuento: string | null;
  actual: DescuentoTotal | null;
  revisar: Revisar;
  onAplicar: (d: DescuentoTotal | null) => void;
  onCerrar: () => void;
}) {
  const base = useId();
  const [total, setTotal] = useState(actual?.total ?? "");
  const [motivo, setMotivo] = useState<MotivoDescuento | "">(actual?.motivo ?? "");
  const [texto, setTexto] = useState(actual?.motivoTexto ?? "");
  const leido = leerMonto(total);
  const vista = useVistaPrevia(
    leido === null
      ? null
      : {
          clienteId,
          lineas: lineas.map(({ skuId, cantidad }) => ({ skuId, cantidad })),
          descuentoTotal: {
            total: leido,
            motivo: motivo || "ajuste_precio",
            motivoTexto: motivo === "otro" ? texto.trim() || "—" : null,
          },
        },
    revisar,
  );
  const cotizacion = vista.cotizacion;
  const faltaMotivo = motivoListo(motivo, texto);
  const puedeAplicar = leido !== null && cotizacion !== null && !faltaMotivo;
  const nombreDe = new Map(lineas.map((l) => [l.skuId, l.nombre]));
  const aprobaciones = new Set(
    (cotizacion?.lineas ?? []).flatMap((l) => {
      const t = textoAprobacion(l);
      return t ? [t] : [];
    }),
  );

  function aplicar(e: FormEvent) {
    e.preventDefault();
    if (!puedeAplicar || motivo === "") return;
    onAplicar({
      total: cotizacion.total,
      motivo,
      motivoTexto: motivo === "otro" ? texto.trim() : null,
    });
  }

  return (
    <Dialogo
      titulo="Descuento sobre el total"
      testId="dialogo-descuento-total"
      ancho="max-w-xl"
      onCerrar={onCerrar}
    >
      <p className="text-sm text-muted-foreground">
        Escribe cuánto paga el cliente por todo. El descuento se reparte entre las líneas y
        reemplaza los descuentos que tuvieran.
        {sinDescuento && <> Sin descuento: {formatoSoles(sinDescuento)}.</>}
      </p>
      <form onSubmit={aplicar} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor={`${base}-total`} className="block text-sm font-semibold">
            Total final (S/)
          </label>
          <Input
            id={`${base}-total`}
            autoFocus
            data-autofocus
            inputMode="decimal"
            autoComplete="off"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            className="h-12 text-lg"
          />
        </div>
        <CampoMotivo
          base={base}
          motivo={motivo}
          texto={texto}
          onMotivo={setMotivo}
          onTexto={setTexto}
        />
        <div className="space-y-2 rounded-lg bg-secondary p-4 text-sm" aria-live="polite">
          {total.trim() !== "" && leido === null && (
            <Aviso tono="error" texto="Escribe un monto como 200 o 199.90." />
          )}
          {vista.error && <Aviso tono="error" texto={vista.error} />}
          {vista.cargando && <p className="text-muted-foreground">Calculando…</p>}
          {cotizacion && (
            <>
              <ul className="space-y-1" data-testid="vista-reparto">
                {cotizacion.lineas.map((l) => (
                  <li key={l.skuId} className="flex justify-between gap-4">
                    <span className="truncate">{nombreDe.get(l.skuId) ?? l.descripcion}</span>
                    <span className="shrink-0">
                      {formatoSoles(l.total)}{" "}
                      <span className="text-muted-foreground">(−{l.porcentajeDescuento} %)</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="flex items-baseline justify-between border-t pt-2">
                <span className="font-semibold">Total</span>
                <span
                  className="font-display text-2xl font-bold text-aspire-azul"
                  data-testid="vista-total"
                >
                  {formatoSoles(cotizacion.total)}
                </span>
              </p>
              {leido !== null && comparar(monto(cotizacion.total), monto(leido)) !== 0 && (
                <p className="text-xs text-muted-foreground">
                  El total sube a múltiplos de S/ 0.10.
                </p>
              )}
              {aprobaciones.size > 0 ? (
                [...aprobaciones].map((t) => <Aviso key={t} tono="aviso" texto={t} />)
              ) : (
                <Aviso tono="ok" texto="Dentro de tu tope: no necesita aprobación." />
              )}
            </>
          )}
        </div>
        {leido !== null && faltaMotivo && <Aviso tono="error" texto={faltaMotivo} />}
        <div className="flex flex-wrap justify-end gap-3">
          {actual && (
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              onClick={() => onAplicar(null)}
            >
              Quitar descuento
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onCerrar}>
            Volver
          </Button>
          <Button type="submit" disabled={!puedeAplicar}>
            Aplicar descuento
          </Button>
        </div>
      </form>
    </Dialogo>
  );
}
