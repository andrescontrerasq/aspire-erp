"use client";

import type { VentaDelTurno } from "@aspire/core";
import { MEDIOS_PAGO, pideNumeroOperacion, type MedioPago } from "@aspire/core/cliente";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type RefObject,
} from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";
import type { Respuesta } from "../respuesta";
import { accionListarAprobadores } from "../vender/acciones";
import { Dialogo } from "../vender/dialogo";
import { accionAnularVenta, accionCorregirPago } from "./acciones";

export type FilaVenta = Omit<VentaDelTurno, "fecha"> & { hora: string };

const RUTA = "/caja/ventas";
type Revisar = <T>(r: Respuesta<T>) => r is Extract<Respuesta<T>, { ok: true }>;
type Pedido = { tipo: "anular" | "corregir"; venta: FilaVenta };

/** Medios a los que se puede pasar un pago (nunca a nota de crédito). */
type MedioCorregible = Exclude<MedioPago, "nota_credito">;
const MEDIOS_CORREGIBLES = MEDIOS_PAGO.filter((m): m is MedioCorregible => m !== "nota_credito");

/**
 * Lista de ventas del turno con «Ticket», «Anular» y «Corregir pago» (pos.md, secciones 6 y 8).
 * Tras anular o corregir, la página se vuelve a leer del servidor.
 */
export function ListaVentas({
  filas,
  puedeCorregir,
  usuarioId,
}: {
  filas: FilaVenta[];
  puedeCorregir: boolean;
  usuarioId: string;
}) {
  const router = useRouter();
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  /** Si la sesión venció, manda a ingresar y vuelve aquí. */
  const revisar: Revisar = useCallback(
    <T,>(r: Respuesta<T>): r is Extract<Respuesta<T>, { ok: true }> => {
      if (!r.ok && r.sesionVencida) router.push(`/ingresar?desde=${encodeURIComponent(RUTA)}`);
      return r.ok;
    },
    [router],
  );

  /** El aviso y la lista nueva se muestran juntos, cuando el servidor ya la devolvió. */
  function hecho(mensaje: string) {
    startTransition(() => {
      setPedido(null);
      setAviso(mensaje);
      router.refresh();
    });
  }

  if (filas.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="sin-ventas">
        Todavía no hay ventas en este turno.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {aviso && (
        <p
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900"
          data-testid="aviso-ventas"
        >
          {aviso}
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="ventas-del-turno">
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-semibold">Hora</th>
              <th className="px-3 py-2 font-semibold">Comprobante</th>
              <th className="px-3 py-2 font-semibold">Cliente</th>
              <th className="px-3 py-2 font-semibold">Atendió</th>
              <th className="px-3 py-2 font-semibold">Pagos</th>
              <th className="px-3 py-2 text-right font-semibold">Total</th>
              <th className="px-3 py-2">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filas.map((v) => {
              const anulada = v.estado === "anulada";
              const corregibles = v.pagos.filter((p) => p.medio !== "nota_credito");
              return (
                <tr
                  key={v.ventaId}
                  className={cn(anulada && "text-muted-foreground")}
                  data-testid="venta-turno"
                  data-comprobante={v.comprobante.numero}
                >
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{v.hora}</td>
                  <td className="px-3 py-2">
                    <span className={cn("font-semibold", anulada && "line-through")}>
                      {v.comprobante.numero}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {v.comprobante.tipo === "01" ? "Factura" : "Boleta"}
                      {anulada && " · Anulada"}
                      {v.conDevolucion && " · Con devolución"}
                    </span>
                  </td>
                  <td className="px-3 py-2">{v.clienteNombre}</td>
                  <td className="px-3 py-2">{v.atendio}</td>
                  <td className="px-3 py-2" data-testid="venta-pagos">
                    {v.pagos.map((p) => (
                      <span key={p.id} className="block whitespace-nowrap">
                        {NOMBRE_MEDIO_PAGO[p.medio]}
                        {p.notaCredito ? ` ${p.notaCredito}` : ""} {formatoSoles(p.monto)}
                        {p.corregido && (
                          <span className="text-xs text-amber-700"> (corregido)</span>
                        )}
                      </span>
                    ))}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold whitespace-nowrap tabular-nums">
                    {formatoSoles(v.total)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2">
                      {/* <a> y no <Link>: el ticket trae sus estilos con el nonce de la CSP de
                          su propia página, así que se abre con carga completa. */}
                      <a
                        href={`/hojas/ticket/${v.ventaId}?desde=turno`}
                        className={variantesBoton({ variant: "outline", size: "sm" })}
                      >
                        Ticket
                      </a>
                      {puedeCorregir && !anulada && corregibles.length > 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setAviso(null);
                            setPedido({ tipo: "corregir", venta: v });
                          }}
                        >
                          Corregir pago
                        </Button>
                      )}
                      {puedeCorregir && !anulada && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={v.noAnulable !== null}
                          title={v.noAnulable ?? undefined}
                          onClick={() => {
                            setAviso(null);
                            setPedido({ tipo: "anular", venta: v });
                          }}
                        >
                          Anular
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pedido?.tipo === "anular" && (
        <DialogoAnular
          venta={pedido.venta}
          usuarioId={usuarioId}
          revisar={revisar}
          onHecho={() => {
            hecho(
              `Venta ${pedido.venta.comprobante.numero} anulada: el stock volvió y el comprobante queda para dar de baja.`,
            );
          }}
          onCerrar={() => {
            setPedido(null);
          }}
        />
      )}
      {pedido?.tipo === "corregir" && (
        <DialogoCorregir
          venta={pedido.venta}
          usuarioId={usuarioId}
          revisar={revisar}
          onHecho={(medio) => {
            hecho(
              `Pago de la venta ${pedido.venta.comprobante.numero} corregido a ${NOMBRE_MEDIO_PAGO[medio]}.`,
            );
          }}
          onCerrar={() => {
            setPedido(null);
          }}
        />
      )}
    </div>
  );
}

function DialogoAnular({
  venta,
  usuarioId,
  revisar,
  onHecho,
  onCerrar,
}: {
  venta: FilaVenta;
  usuarioId: string;
  revisar: Revisar;
  onHecho: () => void;
  onCerrar: () => void;
}) {
  const base = useId();
  const [motivo, setMotivo] = useState("");
  const { campoPin, ...aprobacion } = useAprobacion({ venta, usuarioId, revisar });
  const listo = motivo.trim() !== "" && aprobacion.listo;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!listo) return;
    await aprobacion.enviar(
      () =>
        accionAnularVenta({
          ventaId: venta.ventaId,
          motivo,
          aprobadorId: aprobacion.aprobadorId,
          pin: aprobacion.pin,
        }),
      onHecho,
    );
  }

  return (
    <Dialogo
      titulo={`Anular ${venta.comprobante.numero}`}
      testId="dialogo-anular"
      ocupado={aprobacion.enviando}
      onCerrar={onCerrar}
    >
      <p className="text-sm">
        {venta.clienteNombre} · <span className="font-semibold">{formatoSoles(venta.total)}</span>
        <span className="block text-muted-foreground">
          El stock vuelve, los pagos dejan de contar en el arqueo y el comprobante se da de baja.
          Úsalo solo si se cobró lo que no era; para un cambio, haz una devolución.
        </span>
      </p>
      <form onSubmit={(e) => void enviar(e)} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor={`${base}-motivo`} className="block text-sm font-semibold">
            Motivo
          </label>
          <Input
            id={`${base}-motivo`}
            data-autofocus
            maxLength={300}
            placeholder="Se cobró otro modelo"
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value);
            }}
          />
        </div>
        <CamposAprobacion a={aprobacion} campoPin={campoPin} />
        <Botones enviando={aprobacion.enviando} listo={listo} onCerrar={onCerrar}>
          Anular venta
        </Botones>
      </form>
    </Dialogo>
  );
}

function DialogoCorregir({
  venta,
  usuarioId,
  revisar,
  onHecho,
  onCerrar,
}: {
  venta: FilaVenta;
  usuarioId: string;
  revisar: Revisar;
  onHecho: (medio: MedioPago) => void;
  onCerrar: () => void;
}) {
  const base = useId();
  const pagos = venta.pagos.filter((p) => p.medio !== "nota_credito");
  const [pagoId, setPagoId] = useState(pagos[0]?.id ?? "");
  const pago = pagos.find((p) => p.id === pagoId);
  const opciones = MEDIOS_CORREGIBLES.filter((m) => m !== pago?.medio);
  const [medio, setMedio] = useState<MedioCorregible>(opciones[0] ?? "efectivo");
  const [numeroOperacion, setNumeroOperacion] = useState("");
  const [motivo, setMotivo] = useState("");
  const { campoPin, ...aprobacion } = useAprobacion({ venta, usuarioId, revisar });
  const pideNumero = pideNumeroOperacion(medio);
  const listo =
    pago !== undefined &&
    medio !== pago.medio &&
    (!pideNumero || numeroOperacion.trim() !== "") &&
    motivo.trim() !== "" &&
    aprobacion.listo;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!listo) return;
    await aprobacion.enviar(
      () =>
        accionCorregirPago({
          ventaPagoId: pagoId,
          medio,
          numeroOperacion: pideNumero ? numeroOperacion : null,
          motivo,
          aprobadorId: aprobacion.aprobadorId,
          pin: aprobacion.pin,
        }),
      () => {
        onHecho(medio);
      },
    );
  }

  return (
    <Dialogo
      titulo={`Corregir el pago de ${venta.comprobante.numero}`}
      testId="dialogo-corregir"
      ocupado={aprobacion.enviando}
      onCerrar={onCerrar}
    >
      <p className="text-sm text-muted-foreground">
        El monto no cambia, solo el medio. El comprobante tampoco cambia: el medio de pago no va en
        él.
      </p>
      <form onSubmit={(e) => void enviar(e)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${base}-pago`} className="block text-sm font-semibold">
              Pago registrado
            </label>
            <Selector
              id={`${base}-pago`}
              value={pagoId}
              onChange={(e) => {
                const nuevo = pagos.find((p) => p.id === e.target.value);
                setPagoId(e.target.value);
                if (nuevo && nuevo.medio === medio) {
                  setMedio(MEDIOS_CORREGIBLES.find((m) => m !== nuevo.medio) ?? "efectivo");
                }
              }}
            >
              {pagos.map((p) => (
                <option key={p.id} value={p.id}>
                  {NOMBRE_MEDIO_PAGO[p.medio]} {formatoSoles(p.monto)}
                </option>
              ))}
            </Selector>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${base}-medio`} className="block text-sm font-semibold">
              Se pagó con
            </label>
            <Selector
              id={`${base}-medio`}
              data-autofocus
              value={medio}
              onChange={(e) => {
                setMedio(e.target.value as MedioCorregible);
              }}
            >
              {opciones.map((m) => (
                <option key={m} value={m}>
                  {NOMBRE_MEDIO_PAGO[m]}
                </option>
              ))}
            </Selector>
          </div>
        </div>
        {pideNumero && (
          <div className="space-y-1">
            <label htmlFor={`${base}-operacion`} className="block text-sm font-semibold">
              {medio === "tarjeta" ? "Número del voucher" : "Número de operación"}
            </label>
            <Input
              id={`${base}-operacion`}
              maxLength={40}
              autoComplete="off"
              value={numeroOperacion}
              onChange={(e) => {
                setNumeroOperacion(e.target.value);
              }}
            />
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor={`${base}-motivo`} className="block text-sm font-semibold">
            Motivo
          </label>
          <Input
            id={`${base}-motivo`}
            maxLength={300}
            placeholder="Se marcó Yape y pagó en efectivo"
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value);
            }}
          />
        </div>
        <CamposAprobacion a={aprobacion} campoPin={campoPin} />
        <Botones enviando={aprobacion.enviando} listo={listo} onCerrar={onCerrar}>
          Corregir pago
        </Botones>
      </form>
    </Dialogo>
  );
}

/**
 * Quién aprueba y su PIN (sección 7): las encargadas de la tienda y los admins con PIN, sin quien
 * pide ni quien cobró la venta (punto 26). El servidor lo vuelve a revisar.
 */
function useAprobacion({
  venta,
  usuarioId,
  revisar,
}: {
  venta: FilaVenta;
  usuarioId: string;
  revisar: Revisar;
}) {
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
        .filter((a) => a.id !== venta.cobradaPor && a.id !== usuarioId)
        .map((a) => ({
          id: a.id,
          etiqueta: `${a.nombre} (${a.rol === "admin" ? "admin" : "encargada"})`,
        }));
      setAprobadores(posibles);
      setAprobadorId(posibles[0]?.id ?? "");
    });
  }, [revisar, venta.cobradaPor, usuarioId]);

  async function enviar<T>(llamar: () => Promise<Respuesta<T>>, onOk: () => void) {
    if (enviando) return;
    setEnviando(true);
    setError(null);
    const r = await llamar();
    // Si salió bien, el diálogo sigue ocupado hasta que se cierra con la lista nueva.
    if (revisar(r)) {
      onOk();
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

function CamposAprobacion({
  a,
  campoPin,
}: {
  a: Omit<ReturnType<typeof useAprobacion>, "campoPin">;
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

function Botones({
  enviando,
  listo,
  onCerrar,
  children,
}: {
  enviando: boolean;
  listo: boolean;
  onCerrar: () => void;
  children: string;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-3">
      <Button type="button" variant="outline" onClick={onCerrar} disabled={enviando}>
        Volver
      </Button>
      <Button type="submit" disabled={!listo} className="min-w-32">
        {enviando ? "Revisando…" : children}
      </Button>
    </div>
  );
}
