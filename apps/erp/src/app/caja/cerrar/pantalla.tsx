"use client";

import {
  comparar,
  MEDIOS_ARQUEO,
  monto,
  NOMBRE_MEDIO_ARQUEO,
  type MedioArqueo,
} from "@aspire/core/cliente";
import type { ResultadoCierre } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { cerrarSesion } from "../../acciones-sesion";
import { EVENTO_TURNO_CERRADO } from "../etiqueta-turno";
import { accionCerrarTurno } from "./acciones";

const RUTA = "/caja/cerrar";
const VACIO = Object.fromEntries(MEDIOS_ARQUEO.map((m) => [m, ""])) as Record<MedioArqueo, string>;

const AYUDA: Record<MedioArqueo, string> = {
  efectivo: "Todo el efectivo del cajón, con el fondo.",
  yape: "Del reporte del día en la app.",
  plin: "Del reporte del día en la app.",
  tarjeta: "Del cierre del POS del banco.",
  transferencia: "De los abonos del día en la cuenta.",
};

const sinSuscripcion = () => () => undefined;

function hayCarrito(cajaId: string): boolean {
  try {
    return sessionStorage.getItem(`aspire-pos-carrito:${cajaId}`) !== null;
  } catch {
    return false;
  }
}

/**
 * Arqueo ciego (pos.md, sección 10): se escribe lo contado sin ver lo esperado. Si hay
 * diferencia y falta la observación, `core` dice en qué medio, sin el monto (punto 46). Al
 * cerrar se ven las diferencias, se imprime el reporte y «Terminar» cierra la sesión (punto 48).
 */
export function PantallaCierre({ cajaId }: { cajaId: string }) {
  const router = useRouter();
  const [contado, setContado] = useState(VACIO);
  const [observacion, setObservacion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pideObservacion, setPideObservacion] = useState(false);
  const [resultado, setResultado] = useState<ResultadoCierre | null>(null);
  const [enviando, startTransition] = useTransition();
  const refObservacion = useRef<HTMLTextAreaElement>(null);

  // El carrito de la venta vive en esta pestaña (pos.md, sección 4: no se cierra con una venta
  // a medio cobrar). En el servidor no hay sessionStorage: no se avisa.
  const carritoPendiente = useSyncExternalStore(
    sinSuscripcion,
    () => hayCarrito(cajaId),
    () => false,
  );

  useEffect(() => {
    if (pideObservacion) refObservacion.current?.focus();
  }, [pideObservacion]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    setError(null);
    startTransition(async () => {
      const r = await accionCerrarTurno({
        contado: Object.fromEntries(
          MEDIOS_ARQUEO.map((m) => [m, contado[m].replace(",", ".")]),
        ) as Record<MedioArqueo, string>,
        observacion,
      });
      if (r.ok) {
        try {
          sessionStorage.removeItem(`aspire-pos-carrito:${cajaId}`);
        } catch {
          // Sin sessionStorage no hay carrito que borrar.
        }
        window.dispatchEvent(new Event(EVENTO_TURNO_CERRADO));
        setResultado(r.datos);
        return;
      }
      if (r.sesionVencida) {
        router.push(`/ingresar?desde=${encodeURIComponent(RUTA)}`);
        return;
      }
      setError(r.error);
      if (r.error.startsWith("Hay una diferencia")) setPideObservacion(true);
    });
  }

  if (resultado) return <Resultado resultado={resultado} />;

  return (
    <form onSubmit={enviar} className="space-y-6" data-testid="form-cierre">
      {carritoPendiente && (
        <p
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          data-testid="aviso-carrito"
        >
          Hay un carrito sin cobrar en la venta: cóbralo o vacíalo antes de cerrar. Si cierras, se
          pierde.
        </p>
      )}
      <Tarjeta titulo="Lo contado">
        <p className="mb-4 text-sm text-muted-foreground">
          Cuenta cada medio y escribe cuánto es. No se muestra lo esperado: lo verás al cerrar. Deja
          en blanco el medio que no tuvo movimiento.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {MEDIOS_ARQUEO.map((medio) => (
            <div key={medio} className="space-y-1">
              <label htmlFor={`contado-${medio}`} className="block text-sm font-medium">
                {NOMBRE_MEDIO_ARQUEO[medio]} (S/)
              </label>
              <Input
                id={`contado-${medio}`}
                name={medio}
                inputMode="decimal"
                autoComplete="off"
                autoFocus={medio === "efectivo"}
                value={contado[medio]}
                onChange={(e) => setContado({ ...contado, [medio]: e.target.value })}
                className={cn("w-40", medio === "efectivo" && "text-lg font-semibold")}
                data-testid={`contado-${medio}`}
              />
              <p className="text-xs text-muted-foreground">{AYUDA[medio]}</p>
            </div>
          ))}
        </div>
      </Tarjeta>

      <Tarjeta titulo="Observación">
        <textarea
          ref={refObservacion}
          id="observacion"
          name="observacion"
          aria-label="Observación"
          rows={3}
          maxLength={500}
          value={observacion}
          onChange={(e) => setObservacion(e.target.value)}
          className={cn(
            "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
            pideObservacion && "border-amber-400",
          )}
          data-testid="observacion-cierre"
        />
        <p className="mt-2 text-xs text-muted-foreground">
          Obligatoria si hay una diferencia: anota qué pasó. La diferencia no impide cerrar.
        </p>
      </Tarjeta>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
          data-testid="error-cierre"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={enviando} data-testid="cerrar-turno">
          {enviando ? "Cerrando…" : "Cerrar turno"}
        </Button>
        <p className="text-sm text-muted-foreground">
          Al cerrar ya no se vende en este turno y se imprime el reporte.
        </p>
      </div>
    </form>
  );
}

function Resultado({ resultado }: { resultado: ResultadoCierre }) {
  const reporte = `/hojas/cierre/${resultado.turnoId}`;
  return (
    <div className="space-y-6" data-testid="cierre-hecho">
      <p
        role="status"
        className={cn(
          "rounded-md border p-3 text-sm",
          resultado.hayDiferencia
            ? "border-amber-300 bg-amber-50 text-amber-900"
            : "border-emerald-300 bg-emerald-50 text-emerald-900",
        )}
      >
        {resultado.hayDiferencia
          ? "Turno cerrado con diferencias. Quedaron registradas con tu observación."
          : "Turno cerrado. El arqueo cuadra."}
      </p>

      <Tarjeta titulo="Arqueo">
        <table className="w-full text-sm" data-testid="tabla-arqueo">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="py-2 font-medium">Medio</th>
              <th className="py-2 text-right font-medium">Esperado</th>
              <th className="py-2 text-right font-medium">Contado</th>
              <th className="py-2 text-right font-medium">Diferencia</th>
            </tr>
          </thead>
          <tbody>
            {resultado.filas.map((f) => {
              const signo = comparar(monto(f.diferencia), monto("0"));
              return (
                <tr key={f.medio} className="border-b last:border-0" data-medio={f.medio}>
                  <td className="py-2">{NOMBRE_MEDIO_ARQUEO[f.medio]}</td>
                  <td className="py-2 text-right tabular-nums">{formatoSoles(f.esperado)}</td>
                  <td className="py-2 text-right tabular-nums">{formatoSoles(f.contado)}</td>
                  <td
                    className={cn(
                      "py-2 text-right font-semibold tabular-nums",
                      signo < 0 && "text-red-700",
                      signo > 0 && "text-amber-700",
                    )}
                    data-testid={`diferencia-${f.medio}`}
                  >
                    {signo === 0
                      ? "—"
                      : `${formatoSoles(f.diferencia)} ${signo < 0 ? "(falta)" : "(sobra)"}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Tarjeta>

      <Tarjeta titulo="Efectivo">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">Queda en la caja</dt>
          <dd className="font-semibold" data-testid="fondo-queda">
            {formatoSoles(resultado.fondoQueda)}
          </dd>
          <dt className="text-muted-foreground">Retiro a bóveda</dt>
          <dd className="text-lg font-bold text-aspire-azul" data-testid="retiro-boveda">
            {formatoSoles(resultado.retiroBoveda)}
          </dd>
        </dl>
        {resultado.faltaFondo && (
          <p className="mt-3 text-sm text-amber-900" data-testid="falta-fondo">
            Lo contado no alcanza para el fondo: queda todo en la caja y no hay retiro.
          </p>
        )}
      </Tarjeta>

      <div className="flex flex-wrap gap-3">
        {/* Carga completa: la hoja trae su propio <style> con el nonce de su página (CSP). */}
        <a
          href={`${reporte}?imprimir=1`}
          className={variantesBoton()}
          data-testid="imprimir-cierre"
        >
          Imprimir reporte de cierre
        </a>
        <form action={cerrarSesion}>
          <Button type="submit" variant="outline" data-testid="terminar">
            Terminar
          </Button>
        </form>
      </div>
      <p className="text-sm text-muted-foreground">«Terminar» cierra tu sesión en esta caja.</p>
    </div>
  );
}
