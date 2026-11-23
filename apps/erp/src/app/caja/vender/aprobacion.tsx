"use client";

import type { AprobacionesPedidas, Aprobador, LineaAAprobar } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import {
  accionAprobarConPin,
  accionListarAprobadores,
  accionSolicitarAprobacion,
} from "./acciones";
import type { Revisar } from "./descuento";
import { Dialogo } from "./dialogo";

/** Una línea del carrito que necesita aprobación, tal como se va a pedir. */
export interface LineaPorAprobar extends LineaAAprobar {
  descripcion: string;
  /** Lo que dice la caja (sin costos): «Requiere aprobación de admin»… */
  razon: string;
  /** Si solo la aprueba el admin (bajo costo, o descuento sobre el 15 % o sin otra encargada). */
  soloAdmin: boolean;
}

/**
 * Pedir la aprobación de las líneas que la necesitan (secciones 5 y 7): con el PIN de quien
 * aprueba, sin cerrar la sesión de quien vende, o, si hace falta el admin, desde su celular en
 * «Por aprobar». Todas las líneas van juntas (punto 32 de la revisión).
 */
export function DialogoAprobacion({
  lineas,
  revisar,
  onAprobado,
  onSolicitado,
  onCerrar,
}: {
  lineas: LineaPorAprobar[];
  revisar: Revisar;
  onAprobado: (r: AprobacionesPedidas) => void;
  onSolicitado: (r: AprobacionesPedidas) => void;
  onCerrar: () => void;
}) {
  const base = useId();
  const campoPin = useRef<HTMLInputElement>(null);
  const soloAdmin = lineas.some((l) => l.soloAdmin);
  const [aprobadores, setAprobadores] = useState<Aprobador[] | null>(null);
  const [aprobadorId, setAprobadorId] = useState("");
  const [pin, setPin] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void accionListarAprobadores().then((r) => {
      if (!revisar(r)) {
        if (!r.sesionVencida) setError(r.error);
        return;
      }
      const posibles = soloAdmin ? r.datos.filter((a) => a.rol === "admin") : r.datos;
      setAprobadores(posibles);
      setAprobadorId(posibles[0]?.id ?? "");
    });
  }, [revisar, soloAdmin]);

  const datosLineas = lineas.map(({ skuId, cantidad, total, clienteId, motivo, motivoTexto }) => ({
    skuId,
    cantidad,
    total,
    clienteId,
    motivo,
    motivoTexto,
  }));

  async function aprobar(e: FormEvent) {
    e.preventDefault();
    if (enviando || !aprobadorId || !/^\d{6}$/.test(pin)) return;
    setEnviando(true);
    setError(null);
    const r = await accionAprobarConPin({ aprobadorId, pin, lineas: datosLineas });
    setEnviando(false);
    if (revisar(r)) {
      onAprobado(r.datos);
      return;
    }
    if (r.sesionVencida) return;
    setError(r.error);
    setPin("");
    campoPin.current?.focus();
  }

  async function pedirAlAdmin() {
    if (enviando) return;
    setEnviando(true);
    setError(null);
    const r = await accionSolicitarAprobacion(datosLineas);
    setEnviando(false);
    if (revisar(r)) onSolicitado(r.datos);
    else if (!r.sesionVencida) setError(r.error);
  }

  return (
    <Dialogo
      titulo="Pedir aprobación"
      testId="dialogo-aprobacion"
      ancho="max-w-xl"
      ocupado={enviando}
      onCerrar={onCerrar}
    >
      <ul className="divide-y rounded-lg border text-sm" data-testid="lineas-por-aprobar">
        {lineas.map((l) => (
          <li key={l.skuId} className="flex justify-between gap-4 px-3 py-2">
            <span>
              <span className="font-semibold">{l.descripcion}</span>
              <span className="block text-xs text-amber-700">{l.razon}</span>
            </span>
            <span className="shrink-0 text-right">
              {l.cantidad} {l.cantidad === 1 ? "unidad" : "unidades"} · {formatoSoles(l.total)}
            </span>
          </li>
        ))}
      </ul>

      <form onSubmit={(e) => void aprobar(e)} className="space-y-4">
        <h3 className="text-sm font-semibold">
          {soloAdmin ? "Con el PIN del admin, si está en la tienda" : "Con el PIN de quien aprueba"}
        </h3>
        {aprobadores === null && !error && (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        )}
        {aprobadores?.length === 0 && (
          <p className="text-sm text-muted-foreground" data-testid="sin-aprobadores">
            {soloAdmin
              ? "No hay otro admin con PIN de aprobación."
              : "No hay otra persona con PIN de aprobación en esta tienda."}
          </p>
        )}
        {aprobadores && aprobadores.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
            <div className="space-y-1">
              <label htmlFor={`${base}-aprobador`} className="block text-sm font-semibold">
                Aprueba
              </label>
              <Selector
                id={`${base}-aprobador`}
                value={aprobadorId}
                onChange={(e) => {
                  setAprobadorId(e.target.value);
                  setError(null);
                }}
              >
                {aprobadores.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre} ({a.rol === "admin" ? "admin" : "encargada"})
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
                autoFocus
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, ""));
                  setError(null);
                }}
                className="text-center text-lg tracking-widest"
              />
            </div>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="text-sm font-semibold text-destructive"
            data-testid="error-aprobacion"
          >
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="outline" onClick={onCerrar} disabled={enviando}>
            Volver
          </Button>
          <Button
            type="submit"
            disabled={enviando || !aprobadorId || !/^\d{6}$/.test(pin)}
            className="min-w-32"
          >
            {enviando ? "Revisando…" : "Aprobar"}
          </Button>
        </div>
      </form>

      {soloAdmin && (
        <div className="space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">O desde el celular del admin</h3>
          <p className="text-sm text-muted-foreground">
            El admin la ve en «Por aprobar». La caja espera hasta 10 minutos y se actualiza sola.
          </p>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={enviando}
            onClick={() => void pedirAlAdmin()}
          >
            Pedir al admin desde su celular
          </Button>
        </div>
      )}
    </Dialogo>
  );
}

/** El estado de una solicitud remota en la caja. */
export interface SolicitudEnCaja {
  ids: string[];
  /** Lo que se pidió, por línea (vale solo si la línea sigue igual). */
  lineas: { skuId: string; cantidad: number; total: string; ids: string[] }[];
  venceEn: string | null;
  estado: "pendiente" | "rechazada" | "vencida";
  motivo: string | null;
}

function restante(venceEn: string | null, ahora: number): string | null {
  if (!venceEn) return null;
  const s = Math.max(0, Math.round((new Date(venceEn).getTime() - ahora) / 1000));
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, "0")}`;
}

/** «Esperando aprobación de admin» en la caja, con lo que falta para que venza. */
export function EsperaAprobacion({
  solicitud,
  onCancelar,
  onEntendido,
}: {
  solicitud: SolicitudEnCaja;
  onCancelar: () => void;
  onEntendido: () => void;
}) {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    if (solicitud.estado !== "pendiente") return;
    const reloj = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(reloj);
  }, [solicitud.estado]);

  if (solicitud.estado === "pendiente") {
    const falta = restante(solicitud.venceEn, ahora);
    return (
      <div
        className="space-y-2 rounded-lg border border-aspire-indigo bg-aspire-lavanda p-3 text-sm"
        role="status"
        data-testid="esperando-aprobacion"
      >
        <p className="font-semibold">Esperando aprobación de admin</p>
        <p className="text-muted-foreground">
          El admin la ve en «Por aprobar», en su celular.
          {falta && <> Vence en {falta}.</>}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onCancelar}>
          Cancelar solicitud
        </Button>
      </div>
    );
  }
  return (
    <div
      className="space-y-2 rounded-lg border border-destructive bg-red-50 p-3 text-sm"
      role="alert"
      data-testid="solicitud-respondida"
    >
      <p className="font-semibold text-destructive">
        {solicitud.estado === "rechazada"
          ? "El admin rechazó la aprobación"
          : "La solicitud venció sin respuesta"}
      </p>
      {solicitud.motivo && <p>Motivo: {solicitud.motivo}</p>}
      <Button type="button" variant="outline" size="sm" onClick={onEntendido}>
        Entendido
      </Button>
    </div>
  );
}
