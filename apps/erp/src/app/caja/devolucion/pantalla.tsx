"use client";

import type { DevolucionCotizada, VentaParaDevolver } from "@aspire/core";
import { pideNumeroOperacion, type MedioPago } from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CampoSeries } from "@/componentes/campo-series";
import { Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima, NOMBRE_MEDIO_PAGO, ultimoDiaDeSaldo } from "@/componentes/nombres";
import { CamposAprobacionPin, useAprobacionPin, type Revisar } from "../aprobacion-pin";
import type { Respuesta } from "../respuesta";
import { accionBuscarVenta, accionCotizarDevolucion, accionRegistrarDevolucion } from "./acciones";

const RUTA = "/caja/devolucion";
const PLAZO_DIAS = 15;
type MedioReembolso = Exclude<MedioPago, "nota_credito" | "pasarela">;
type Motivo = "cambio" | "falla";

/** Días de calendario en Lima desde la venta hasta hoy. */
function diasDesde(fecha: Date): number {
  return Math.round(
    (Date.parse(hoyLima()) - Date.parse(hoyLima(new Date(fecha)))) / (24 * 60 * 60 * 1000),
  );
}

/**
 * Devolución con nota de crédito (pos.md, sección 9): se busca la venta escaneando el ticket, se
 * marca solo lo que el cliente devuelve, se ve el monto de la nota antes de registrar y, al
 * registrar, se imprime la nota. Con `conPin`, quien está en la caja (la vendedora) la registra
 * con el PIN de la encargada (punto 42).
 */
export function PantallaDevolucion({ conPin, usuarioId }: { conPin: boolean; usuarioId: string }) {
  const router = useRouter();
  const revisar: Revisar = useCallback(
    <T,>(r: Respuesta<T>): r is Extract<Respuesta<T>, { ok: true }> => {
      if (!r.ok && r.sesionVencida) router.push(`/ingresar?desde=${encodeURIComponent(RUTA)}`);
      return r.ok;
    },
    [router],
  );
  const [venta, setVenta] = useState<VentaParaDevolver | null>(null);

  if (!venta) return <BuscarVenta revisar={revisar} onVenta={setVenta} />;
  return (
    <FormularioDevolucion
      key={venta.ventaId}
      venta={venta}
      conPin={conPin}
      usuarioId={usuarioId}
      revisar={revisar}
      onOtra={() => {
        setVenta(null);
      }}
    />
  );
}

function BuscarVenta({
  revisar,
  onVenta,
}: {
  revisar: Revisar;
  onVenta: (v: VentaParaDevolver) => void;
}) {
  const id = useId();
  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);

  async function buscar(e: FormEvent) {
    e.preventDefault();
    if (buscando || texto.trim() === "") return;
    setBuscando(true);
    setError(null);
    const r = await accionBuscarVenta(texto);
    setBuscando(false);
    if (revisar(r)) {
      onVenta(r.datos);
      return;
    }
    if (r.sesionVencida) return;
    setError(r.error);
    setTexto("");
    campo.current?.focus();
  }

  return (
    <Tarjeta titulo="Buscar la venta">
      <form onSubmit={(e) => void buscar(e)} className="space-y-3">
        <label htmlFor={id} className="block text-sm font-semibold">
          Escanea el ticket o escribe su número
        </label>
        <div className="flex max-w-md gap-3">
          <Input
            id={id}
            ref={campo}
            autoFocus
            autoComplete="off"
            placeholder="B001-15"
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              setError(null);
            }}
            data-testid="buscar-comprobante"
          />
          <Button type="submit" disabled={buscando || texto.trim() === ""}>
            {buscando ? "Buscando…" : "Buscar"}
          </Button>
        </div>
        {error && (
          <p
            role="alert"
            className="text-sm font-semibold text-destructive"
            data-testid="error-buscar"
          >
            {error}
          </p>
        )}
      </form>
    </Tarjeta>
  );
}

function FormularioDevolucion({
  venta,
  conPin,
  usuarioId,
  revisar,
  onOtra,
}: {
  venta: VentaParaDevolver;
  conPin: boolean;
  usuarioId: string;
  revisar: Revisar;
  onOtra: () => void;
}) {
  const base = useId();
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  /** Las series que vuelven, por línea (garantias.md 4.3): deben ser de esa venta. */
  const [seriesDevueltas, setSeriesDevueltas] = useState<Record<string, string[]>>({});
  const [motivo, setMotivo] = useState<Motivo>("cambio");
  const [condiciones, setCondiciones] = useState(false);
  const [reembolsar, setReembolsar] = useState(false);
  const [incluirEnvio, setIncluirEnvio] = useState(false);
  // garantias.md 6.1: la unidad fallada va al almacén de garantía y no queda vendible en la tienda.
  const [aGarantia, setAGarantia] = useState(false);
  // Una venta por chat (pedido por WhatsApp, Instagram, Facebook o teléfono) se devuelve en la tienda, pero el
  // dinero no pasó por esta caja: solo vuelve por el medio con que se pagó, nunca en efectivo.
  const esChat = venta.canal !== "tienda";
  // La compra de la tienda web se pagó con tarjeta por la pasarela: el dinero vuelve a la tarjeta
  // o queda como saldo de nota; nunca en efectivo, Yape ni Plin (pago-web.md, DW-11 y P15).
  const esWeb = venta.canal === "web";
  const noSalio = esChat && venta.pedido?.estado !== "despachado";
  const medios: MedioReembolso[] = esChat
    ? venta.medios
    : ["efectivo", ...venta.medios.filter((m): m is MedioReembolso => m !== "efectivo")];
  const [medio, setMedio] = useState<MedioReembolso>(
    esChat ? (venta.medios[0] ?? "yape") : "efectivo",
  );
  const [numeroOperacion, setNumeroOperacion] = useState("");
  const [aLaTarjeta, setALaTarjeta] = useState(false);
  const [cotizacion, setCotizacion] = useState<{
    clave: string;
    datos: DevolucionCotizada | null;
    error: string | null;
  } | null>(null);
  const [registrando, setRegistrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { campoPin, ...aprobacion } = useAprobacionPin({ excluir: [usuarioId], revisar });

  const lineas = venta.lineas
    .map((l) => ({ ventaLineaId: l.ventaLineaId, cantidad: cantidades[l.ventaLineaId] ?? 0 }))
    .filter((l) => l.cantidad > 0);
  const conEnvio = motivo === "falla" && incluirEnvio && venta.envio !== null;
  const clave = JSON.stringify({ lineas, motivo, conEnvio });

  // La nota que saldría: la misma cuenta del servidor, sin guardar nada.
  useEffect(() => {
    if (lineas.length === 0) return;
    let vigente = true;
    void accionCotizarDevolucion({
      ventaId: venta.ventaId,
      lineas,
      motivo,
      incluirEnvio: conEnvio,
    }).then((r) => {
      if (!vigente) return;
      if (revisar(r)) setCotizacion({ clave, datos: r.datos, error: null });
      else if (!r.sesionVencida) setCotizacion({ clave, datos: null, error: r.error });
    });
    return () => {
      vigente = false;
    };
    // `clave` resume `lineas` y `motivo`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, venta.ventaId, revisar]);

  const actual = lineas.length > 0 && cotizacion?.clave === clave ? cotizacion : null;
  const aPasarela = esWeb && venta.reembolsoPasarela && aLaTarjeta;
  const conReembolso = aPasarela || (!esWeb && motivo === "falla" && reembolsar);
  const pideNumero = !esWeb && conReembolso && pideNumeroOperacion(medio);
  const anulada = venta.estado === "anulada";
  // El plazo de un pedido por chat corre desde que salió, no desde que se pagó.
  const desde = venta.pedido?.despachadoEn ?? venta.fecha;
  const dias = diasDesde(desde);
  const ocupado = registrando || aprobacion.enviando;
  const listo =
    !anulada &&
    !noSalio &&
    actual?.datos != null &&
    (motivo === "falla" || condiciones) &&
    (!pideNumero || numeroOperacion.trim() !== "") &&
    (!conPin || aprobacion.listo) &&
    !ocupado;

  function cambiarCantidad(ventaLineaId: string, cantidad: number) {
    setError(null);
    setCantidades((actuales) => ({ ...actuales, [ventaLineaId]: cantidad }));
  }

  async function registrar(e: FormEvent) {
    e.preventDefault();
    if (!listo) return;
    const datos = {
      ventaId: venta.ventaId,
      lineas: lineas.map((l) =>
        venta.lineas.find((v) => v.ventaLineaId === l.ventaLineaId)?.controlaSerie
          ? { ...l, series: seriesDevueltas[l.ventaLineaId] ?? [] }
          : l,
      ),
      motivo,
      incluirEnvio: conEnvio,
      ...(motivo === "falla" && aGarantia ? { aGarantia: true } : {}),
      condicionesConfirmadas: motivo === "cambio" && condiciones,
      reembolso: aPasarela
        ? { medio: "pasarela" as const, numeroOperacion: null }
        : conReembolso
          ? { medio, numeroOperacion: pideNumero ? numeroOperacion : null }
          : null,
    };
    // Carga completa: la nota trae sus estilos con el nonce de la CSP de su propia página.
    const imprimir = (r: { notaCreditoId: string }) => {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a propósito.
      window.location.assign(`/hojas/nota-credito/${r.notaCreditoId}?imprimir=1`);
    };
    if (conPin) {
      await aprobacion.enviar(
        () =>
          accionRegistrarDevolucion({
            ...datos,
            aprobacion: { aprobadorId: aprobacion.aprobadorId, pin: aprobacion.pin },
          }),
        imprimir,
      );
      return;
    }
    setRegistrando(true);
    setError(null);
    const r = await accionRegistrarDevolucion(datos);
    if (revisar(r)) {
      imprimir(r.datos);
      return;
    }
    setRegistrando(false);
    if (!r.sesionVencida) setError(r.error);
  }

  return (
    <form onSubmit={(e) => void registrar(e)} className="space-y-6">
      <Tarjeta titulo={`Venta ${venta.comprobante}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Cliente</dt>
            <dd>{venta.clienteNombre}</dd>
            <dt className="text-muted-foreground">{esChat ? "Despachado" : "Fecha"}</dt>
            <dd data-testid="devolucion-fecha">
              {formatoFecha(hoyLima(new Date(desde)))} ·{" "}
              {dias === 0 ? "hoy" : dias === 1 ? "hace 1 día" : `hace ${String(dias)} días`}
            </dd>
            <dt className="text-muted-foreground">Total</dt>
            <dd>{formatoSoles(venta.total)}</dd>
          </dl>
          <Button type="button" variant="outline" onClick={onOtra} disabled={ocupado}>
            Buscar otra venta
          </Button>
        </div>
        {esChat && (
          <p className="mt-4 text-sm text-muted-foreground" data-testid="venta-chat">
            {esWeb ? "Es una compra de la tienda web" : "Es un pedido por mensaje"}: el stock entra
            a esta tienda y el saldo de la nota vale en cualquier tienda.
          </p>
        )}
        {noSalio && !anulada && (
          <p
            className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="pedido-no-salio"
          >
            Este pedido todavía no salió: no se devuelve en tienda. Si la cliente ya no lo quiere,
            el gerente o el admin lo cancela con reembolso desde «Pedidos».
          </p>
        )}
        {anulada && (
          <p className="mt-4 text-sm font-semibold text-destructive" data-testid="venta-anulada">
            Esta venta está anulada: no tiene devolución.
          </p>
        )}
        {!anulada && dias > PLAZO_DIAS && (
          <p
            className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="fuera-de-plazo"
          >
            Pasaron más de {PLAZO_DIAS} días desde la compra: ya no se registra la devolución.
          </p>
        )}
      </Tarjeta>

      {!anulada && !noSalio && (
        <>
          <Tarjeta titulo="¿Qué devuelve el cliente?">
            <p className="mb-3 text-sm text-muted-foreground">
              Marca solo lo que cambia: la nota de crédito es por eso, no por toda la compra.
            </p>
            <ul className="divide-y rounded-lg border">
              {venta.lineas.map((l) => {
                const disponible = l.cantidadVendida - l.cantidadDevuelta;
                const cantidad = cantidades[l.ventaLineaId] ?? 0;
                const marcada = cantidad > 0;
                const montoLinea = actual?.datos?.lineas.find(
                  (d) => d.ventaLineaId === l.ventaLineaId,
                )?.total;
                return (
                  <li
                    key={l.ventaLineaId}
                    className={cn(
                      "flex flex-wrap items-center gap-3 px-3 py-2",
                      marcada && "bg-secondary",
                    )}
                    data-testid="linea-devolver"
                    data-descripcion={l.descripcion}
                  >
                    <label className="flex min-w-0 flex-1 items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 size-4"
                        disabled={disponible === 0 || ocupado}
                        checked={marcada}
                        onChange={(e) => {
                          cambiarCantidad(l.ventaLineaId, e.target.checked ? 1 : 0);
                        }}
                        aria-label={`Devolver ${l.descripcion}`}
                      />
                      <span className="min-w-0 text-sm">
                        <span className="font-semibold">{l.descripcion}</span>
                        <span className="block text-xs text-muted-foreground">
                          Vendidas {l.cantidadVendida} · {formatoSoles(l.total)}
                          {l.cantidadDevuelta > 0 &&
                            ` · ya devueltas ${String(l.cantidadDevuelta)}`}
                        </span>
                        {!l.admiteCambio && (
                          <span className="block text-xs font-semibold text-amber-700">
                            Sin cambio: solo por falla.
                          </span>
                        )}
                        {l.enLiquidacion && (
                          <span className="block text-xs font-semibold text-amber-700">
                            En liquidación: el saldo vale solo hoy.
                          </span>
                        )}
                        {disponible === 0 && (
                          <span className="block text-xs text-muted-foreground">
                            Ya se devolvió todo.
                          </span>
                        )}
                      </span>
                    </label>
                    {marcada && (
                      <div className="flex items-center gap-2">
                        <label htmlFor={`${base}-${l.ventaLineaId}`} className="text-sm">
                          Cantidad
                        </label>
                        <Input
                          id={`${base}-${l.ventaLineaId}`}
                          inputMode="numeric"
                          className="w-16 text-center"
                          value={String(cantidad)}
                          disabled={ocupado}
                          onChange={(e) => {
                            const n = Number(e.target.value.replace(/\D/g, ""));
                            cambiarCantidad(l.ventaLineaId, Math.min(Math.max(n, 1), disponible));
                          }}
                        />
                        <span className="text-xs text-muted-foreground">de {disponible}</span>
                      </div>
                    )}
                    {marcada && montoLinea && (
                      <span className="w-24 text-right text-sm font-semibold tabular-nums">
                        {formatoSoles(montoLinea)}
                      </span>
                    )}
                    {marcada && l.controlaSerie && (
                      <div className="w-full space-y-1">
                        <CampoSeries
                          etiqueta={`Series que vuelven de ${l.descripcion}`}
                          series={seriesDevueltas[l.ventaLineaId] ?? []}
                          esperadas={cantidad}
                          alCambiar={(series) => {
                            setError(null);
                            setSeriesDevueltas((actuales) => ({
                              ...actuales,
                              [l.ventaLineaId]: series,
                            }));
                          }}
                        />
                        {l.seriesVendidas.length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            Vendidas en esta compra: {l.seriesVendidas.join(", ")}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Tarjeta>

          <Tarjeta titulo="Motivo">
            <div className="space-y-4">
              <fieldset className="flex flex-wrap gap-6 text-sm">
                <legend className="sr-only">Motivo</legend>
                {(
                  [
                    ["cambio", "Cambio (talla, modelo, no le gustó)"],
                    ["falla", "Falla del producto"],
                  ] as const
                ).map(([valor, texto]) => (
                  <label key={valor} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`${base}-motivo`}
                      className="size-4"
                      checked={motivo === valor}
                      disabled={ocupado}
                      onChange={() => {
                        setMotivo(valor);
                        setError(null);
                      }}
                    />
                    {texto}
                  </label>
                ))}
              </fieldset>
              {motivo === "cambio" ? (
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4"
                    checked={condiciones}
                    disabled={ocupado}
                    onChange={(e) => {
                      setCondiciones(e.target.checked);
                    }}
                  />
                  <span>
                    Revisé que la prenda está{" "}
                    <strong>sin uso, con sus etiquetas y en su empaque</strong>, y que el cliente
                    trae el comprobante.
                  </span>
                </label>
              ) : (
                <div className="space-y-3">
                  {!esWeb && (
                    <label className="flex items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4"
                        checked={reembolsar}
                        disabled={ocupado}
                        onChange={(e) => {
                          setReembolsar(e.target.checked);
                        }}
                      />
                      <span>
                        El cliente pide <strong>la devolución del dinero</strong> (por ley, solo con
                        falla). Si no, queda como saldo.
                      </span>
                    </label>
                  )}
                  <label className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4"
                      checked={aGarantia}
                      disabled={ocupado}
                      onChange={(e) => {
                        setAGarantia(e.target.checked);
                      }}
                      data-testid="va-a-garantia"
                    />
                    <span>
                      <strong>Va a garantía con el proveedor</strong>: la unidad entra al almacén de
                      garantía y no se vende de nuevo.
                    </span>
                  </label>
                  <p className="text-xs text-muted-foreground">
                    ¿Pasaron los 15 días, la unidad tiene serie o hay que revisarla antes de
                    decidir?{" "}
                    <Link
                      href={`/garantias/consulta?comprobante=${encodeURIComponent(venta.comprobante)}`}
                      className="font-semibold text-aspire-indigo hover:underline"
                      data-testid="recibir-en-garantia"
                    >
                      Recibir en garantía
                    </Link>
                  </p>
                  {venta.envio && (
                    <label className="flex items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4"
                        checked={incluirEnvio}
                        disabled={ocupado}
                        onChange={(e) => {
                          setIncluirEnvio(e.target.checked);
                        }}
                        data-testid="incluir-envio"
                      />
                      <span>
                        Devolver también{" "}
                        <strong>el envío ({formatoSoles(venta.envio.total)})</strong>: la falla es
                        de la empresa (prenda con defecto o equivocada).
                      </span>
                    </label>
                  )}
                  {!esWeb && reembolsar && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label htmlFor={`${base}-medio`} className="block text-sm font-semibold">
                          Se devuelve con
                        </label>
                        <Selector
                          id={`${base}-medio`}
                          value={medio}
                          disabled={ocupado}
                          onChange={(e) => {
                            setMedio(e.target.value as MedioReembolso);
                          }}
                        >
                          {medios.map((m) => (
                            <option key={m} value={m}>
                              {NOMBRE_MEDIO_PAGO[m]}
                            </option>
                          ))}
                        </Selector>
                      </div>
                      {pideNumero && (
                        <div className="space-y-1">
                          <label
                            htmlFor={`${base}-operacion`}
                            className="block text-sm font-semibold"
                          >
                            Número de operación
                          </label>
                          <Input
                            id={`${base}-operacion`}
                            maxLength={40}
                            autoComplete="off"
                            value={numeroOperacion}
                            disabled={ocupado}
                            onChange={(e) => {
                              setNumeroOperacion(e.target.value);
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              {esWeb && (
                <fieldset className="space-y-2 border-t pt-4 text-sm" data-testid="destino-web">
                  <legend className="font-semibold">¿Cómo se devuelve el dinero?</legend>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`${base}-destino`}
                      className="size-4"
                      checked={aPasarela}
                      disabled={ocupado || !venta.reembolsoPasarela}
                      onChange={() => {
                        setALaTarjeta(true);
                        setError(null);
                      }}
                      data-testid="reembolso-tarjeta"
                    />
                    Reembolso a la tarjeta (pasarela)
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`${base}-destino`}
                      className="size-4"
                      checked={!aPasarela}
                      disabled={ocupado}
                      onChange={() => {
                        setALaTarjeta(false);
                        setError(null);
                      }}
                      data-testid="reembolso-saldo"
                    />
                    Saldo de nota
                  </label>
                  {!venta.reembolsoPasarela && (
                    <p
                      className="text-xs text-muted-foreground"
                      data-testid="sin-reembolso-tarjeta"
                    >
                      Esta compra ya tuvo un reembolso por la pasarela: esta devolución queda como
                      saldo de nota.
                    </p>
                  )}
                </fieldset>
              )}
            </div>
          </Tarjeta>

          <Tarjeta titulo="Nota de crédito">
            <div className="space-y-4">
              {lineas.length === 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="nota-sin-lineas">
                  Marca lo que el cliente devuelve.
                </p>
              ) : !actual ? (
                <p className="text-sm text-muted-foreground">Calculando…</p>
              ) : actual.error ? (
                <p
                  role="alert"
                  className="text-sm font-semibold text-destructive"
                  data-testid="error-cotizacion"
                >
                  {actual.error}
                </p>
              ) : (
                actual.datos && (
                  <div className="text-sm" data-testid="vista-nota">
                    <p
                      className="font-display text-2xl font-bold text-aspire-azul"
                      data-testid="monto-nota"
                    >
                      {formatoSoles(actual.datos.total)}
                    </p>
                    <p className="text-muted-foreground">
                      {aPasarela
                        ? "Se devuelve a la tarjeta con que se pagó, por la pasarela: demora hasta 15 días y no sale de la caja de este turno."
                        : conReembolso
                          ? esChat
                            ? `Se devuelve por ${NOMBRE_MEDIO_PAGO[medio]}, el mismo medio del pago: anota el número de operación del reembolso. No sale de la caja de este turno.`
                            : `Se devuelve en ${NOMBRE_MEDIO_PAGO[medio].toLowerCase()}: sale de la caja de este turno.`
                          : `Queda como saldo para una sola compra ${esChat ? "en cualquier tienda" : "en esta tienda"}, de igual o mayor valor. Vale hasta el ${ultimoDiaDeSaldo(new Date(actual.datos.saldoVenceEn))}.`}
                    </p>
                  </div>
                )
              )}
              {conPin && (
                <div className="space-y-3 border-t pt-4">
                  <h3 className="text-sm font-semibold">La aprueba la encargada con su PIN</h3>
                  <CamposAprobacionPin a={aprobacion} campoPin={campoPin} />
                </div>
              )}
              {error && (
                <p
                  role="alert"
                  className="text-sm font-semibold text-destructive"
                  data-testid="error-devolucion"
                >
                  {error}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={!listo} className="min-w-48">
                  {ocupado ? "Registrando…" : "Registrar devolución"}
                </Button>
              </div>
            </div>
          </Tarjeta>
        </>
      )}
    </form>
  );
}
