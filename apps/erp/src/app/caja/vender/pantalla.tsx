"use client";

import type { Cotizacion, LineaCotizada, QuienAtiende, SkuParaVender } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { accionBuscarParaVender, accionCobrar, accionCotizar, type Respuesta } from "./acciones";
import { Cobro, type PagoDigitado } from "./cobro";

/** Lo que la caja guarda del carrito: solo SKU y cantidad. Precios y montos los da el servidor. */
interface LineaCarrito {
  skuId: string;
  cantidad: number;
  /** Para mostrar algo mientras llega la cotización. */
  nombre: string;
}

interface CarritoGuardado {
  lineas: LineaCarrito[];
  vendedoraId: string;
}

const MAX_CANTIDAD = 9999;
const RUTA = "/caja/vender";

function nombreSku(s: SkuParaVender): string {
  return [s.producto, s.talla, s.color].filter(Boolean).join(" ");
}

/** El carrito vive en `sessionStorage` de la pestaña: si la sesión vence, sigue ahí al volver. */
function leerGuardado(clave: string): CarritoGuardado | null {
  try {
    const crudo = sessionStorage.getItem(clave);
    if (!crudo) return null;
    const datos = JSON.parse(crudo) as Partial<CarritoGuardado>;
    if (!Array.isArray(datos.lineas) || typeof datos.vendedoraId !== "string") return null;
    const lineas = datos.lineas.filter(
      (l): l is LineaCarrito =>
        typeof l.skuId === "string" &&
        Number.isInteger(l.cantidad) &&
        l.cantidad > 0 &&
        l.cantidad <= MAX_CANTIDAD &&
        typeof l.nombre === "string",
    );
    return { lineas, vendedoraId: datos.vendedoraId };
  } catch {
    return null;
  }
}

function guardar(clave: string, carrito: CarritoGuardado | null): void {
  try {
    if (carrito === null || carrito.lineas.length === 0) sessionStorage.removeItem(clave);
    else sessionStorage.setItem(clave, JSON.stringify(carrito));
  } catch {
    // Sin almacenamiento (ventana privada): el carrito solo vive en la pantalla.
  }
}

const sinSuscripcion = () => () => undefined;

interface Props {
  atienden: QuienAtiende[];
  usuarioId: string;
  cajaId: string;
}

/**
 * El carrito se arma solo en el navegador: así se recupera el guardado de la pestaña desde el
 * primer render, sin una vuelta vacía.
 */
export function PantallaVenta(props: Props) {
  const enNavegador = useSyncExternalStore(
    sinSuscripcion,
    () => true,
    () => false,
  );
  if (!enNavegador) {
    return <p className="p-8 text-center text-muted-foreground">Preparando la caja…</p>;
  }
  const clave = `aspire-pos-carrito:${props.cajaId}`;
  return <Carrito {...props} clave={clave} inicial={leerGuardado(clave)} />;
}

function Carrito({
  atienden,
  usuarioId,
  clave,
  inicial,
}: Props & { clave: string; inicial: CarritoGuardado | null }) {
  const router = useRouter();
  const lector = useRef<HTMLInputElement>(null);
  const [lineas, setLineas] = useState<LineaCarrito[]>(inicial?.lineas ?? []);
  const [vendedoraId, setVendedoraId] = useState(() =>
    inicial && atienden.some((a) => a.id === inicial.vendedoraId) ? inicial.vendedoraId : usuarioId,
  );
  const [seleccion, setSeleccion] = useState<string | null>(inicial?.lineas.at(-1)?.skuId ?? null);
  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState<SkuParaVender[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  /** La última cotización y para qué carrito es (si no es el de ahora, se está cotizando). */
  const [resultado, setResultado] = useState<{
    para: LineaCarrito[];
    cotizacion: Cotizacion | null;
    error: { error: string; skuIds: string[] } | null;
  } | null>(null);
  const [cobrando, setCobrando] = useState(false);
  const pedido = useRef(0);

  const enfocarLector = useCallback(() => {
    requestAnimationFrame(() => lector.current?.focus());
  }, []);

  /** Si la sesión venció, manda a ingresar; el carrito ya quedó guardado en la pestaña. */
  const revisar = useCallback(
    <T,>(r: Respuesta<T>): r is Extract<Respuesta<T>, { ok: true }> => {
      if (!r.ok && r.sesionVencida) router.push(`/ingresar?desde=${encodeURIComponent(RUTA)}`);
      return r.ok;
    },
    [router],
  );

  useEffect(() => {
    guardar(clave, { lineas, vendedoraId });
  }, [clave, lineas, vendedoraId]);

  // Cada cambio del carrito se cotiza en el servidor; solo vale la respuesta del último pedido.
  useEffect(() => {
    const numero = ++pedido.current;
    void accionCotizar({
      clienteId: null,
      lineas: lineas.map(({ skuId, cantidad }) => ({ skuId, cantidad })),
    }).then((r) => {
      if (numero !== pedido.current) return;
      if (revisar(r)) setResultado({ para: lineas, cotizacion: r.datos, error: null });
      else if (!r.sesionVencida) {
        setResultado({
          para: lineas,
          cotizacion: null,
          error: { error: r.error, skuIds: r.skuIds ?? [] },
        });
      }
    });
  }, [lineas, revisar]);

  const cotizando = resultado?.para !== lineas;
  const cotizacion = resultado?.cotizacion ?? null;
  const errorCotizacion = cotizando ? null : (resultado?.error ?? null);

  const agregar = useCallback(
    (s: SkuParaVender) => {
      setResultados(null);
      setTexto("");
      if (s.precioBase === null) {
        setAviso(`${nombreSku(s)} no tiene precio en la lista base: no se puede vender.`);
        enfocarLector();
        return;
      }
      setAviso(null);
      setLineas((actuales) => {
        const existe = actuales.find((l) => l.skuId === s.skuId);
        if (!existe) return [...actuales, { skuId: s.skuId, cantidad: 1, nombre: nombreSku(s) }];
        return actuales.map((l) =>
          l.skuId === s.skuId ? { ...l, cantidad: Math.min(l.cantidad + 1, MAX_CANTIDAD) } : l,
        );
      });
      setSeleccion(s.skuId);
      enfocarLector();
    },
    [enfocarLector],
  );

  async function buscar() {
    const t = texto.trim();
    if (t.length < 2 || buscando) return;
    setBuscando(true);
    const r = await accionBuscarParaVender(t);
    setBuscando(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setAviso(r.error);
      return;
    }
    const [unico] = r.datos.resultados;
    if (r.datos.porCodigo && unico) {
      agregar(unico);
      return;
    }
    if (r.datos.resultados.length === 0) {
      setAviso(`No hay productos para «${t}».`);
      setResultados(null);
      return;
    }
    setAviso(null);
    setResultados(r.datos.resultados);
  }

  const quitar = useCallback(
    (skuId: string) => {
      const quedan = lineas.filter((l) => l.skuId !== skuId);
      setLineas(quedan);
      setSeleccion(quedan.at(-1)?.skuId ?? null);
      enfocarLector();
    },
    [lineas, enfocarLector],
  );

  function cambiarCantidad(skuId: string, cantidad: number) {
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) return;
    setLineas((actuales) => actuales.map((l) => (l.skuId === skuId ? { ...l, cantidad } : l)));
  }

  function cancelarVenta() {
    if (lineas.length === 0) return;
    if (!window.confirm("¿Cancelar la venta? Se vacía el carrito.")) return;
    setLineas([]);
    setSeleccion(null);
    setAviso(null);
    enfocarLector();
  }

  const cotizadas = new Map((cotizacion?.lineas ?? []).map((l) => [l.skuId, l]));
  const alDia =
    !cotizando &&
    cotizacion !== null &&
    lineas.every((l) => cotizadas.get(l.skuId)?.cantidad === l.cantidad);
  const problemaDe = (l: LineaCotizada | undefined): string | null => {
    if (!l) return null;
    if (l.stock < l.cantidad) return `Stock insuficiente: hay ${String(l.stock)}`;
    if (l.bajoCosto) return "Requiere aprobación de admin";
    if (l.aprobacionDescuento !== "ninguna") return "El descuento requiere aprobación";
    return null;
  };
  const hayProblemas = lineas.some((l) => problemaDe(cotizadas.get(l.skuId)) !== null);
  const puedeCobrar = lineas.length > 0 && alDia && !errorCotizacion && !hayProblemas;
  const unidades = lineas.reduce((suma, l) => suma + l.cantidad, 0);

  // Atajos de la caja (sección 12): F4 cobra; Esc quita la línea elegida.
  const abrirCobro = useCallback(() => {
    if (puedeCobrar) setCobrando(true);
  }, [puedeCobrar]);
  useEffect(() => {
    if (cobrando) return;
    function alPresionar(e: globalThis.KeyboardEvent) {
      if (e.key === "F4") {
        e.preventDefault();
        abrirCobro();
      } else if (e.key === "Escape") {
        if (resultados) {
          setResultados(null);
        } else if (texto === "" && seleccion) {
          quitar(seleccion);
        }
      }
    }
    window.addEventListener("keydown", alPresionar);
    return () => window.removeEventListener("keydown", alPresionar);
  }, [cobrando, abrirCobro, resultados, texto, seleccion, quitar]);

  async function cobrar(pagos: PagoDigitado[]): Promise<string | null> {
    const r = await accionCobrar({
      clienteId: null,
      tipoComprobante: "03",
      vendedoraId: vendedoraId === usuarioId ? null : vendedoraId,
      lineas: lineas.map(({ skuId, cantidad }) => ({ skuId, cantidad })),
      pagos: pagos.map((p) => ({
        medio: p.medio,
        monto: p.monto,
        numeroOperacion: p.numeroOperacion || null,
      })),
    });
    if (!revisar(r)) {
      if (r.sesionVencida) return null;
      // Algo cambió desde la cotización (otra caja vendió el último, por ejemplo): se recotiza.
      setLineas((actuales) => [...actuales]);
      return r.error;
    }
    guardar(clave, null);
    router.push(`/hojas/ticket/${r.datos.ventaId}?imprimir=1`);
    return null;
  }

  function alEscribir(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      void buscar();
    } else if (e.key === "Escape" && texto !== "") {
      e.stopPropagation();
      setTexto("");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <section className="flex min-h-[70dvh] flex-col rounded-xl border bg-card">
        <div className="border-b p-4">
          <label htmlFor="lector" className="mb-2 block text-sm font-semibold">
            Código o nombre
          </label>
          <div className="flex gap-2">
            <Input
              id="lector"
              ref={lector}
              autoFocus
              autoComplete="off"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={alEscribir}
              placeholder="Escanea o escribe y presiona Enter"
              className="h-12 text-lg"
              data-testid="lector"
            />
            <Button
              type="button"
              className="h-12"
              onClick={() => void buscar()}
              disabled={buscando}
            >
              Buscar
            </Button>
          </div>
          {aviso && (
            <p
              role="alert"
              data-testid="aviso"
              className="mt-2 text-sm font-semibold text-destructive"
            >
              {aviso}
            </p>
          )}
          {resultados && (
            <ul
              className="mt-3 max-h-72 divide-y overflow-y-auto rounded-md border"
              data-testid="resultados"
            >
              {resultados.map((s) => (
                <li key={s.skuId}>
                  <button
                    type="button"
                    onClick={() => agregar(s)}
                    className="flex w-full items-center justify-between gap-4 px-3 py-2 text-left text-sm hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none"
                    data-testid={`resultado-${s.codigoSku}`}
                  >
                    <span>
                      <span className="font-semibold">{nombreSku(s)}</span>{" "}
                      <span className="text-muted-foreground">{s.codigoSku}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      {s.precioBase ? formatoSoles(s.precioBase) : "Sin precio"}
                      <span className="block text-xs text-muted-foreground">
                        Stock {String(s.stock)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex-1 overflow-x-auto">
          {lineas.length === 0 ? (
            <p className="p-8 text-center text-muted-foreground" data-testid="carrito-vacio">
              Escanea un producto para empezar.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-secondary/50 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-semibold">Producto</th>
                  <th className="w-28 px-2 py-2 font-semibold">Cantidad</th>
                  <th className="px-2 py-2 text-right font-semibold">Precio</th>
                  <th className="px-2 py-2 text-right font-semibold">Total</th>
                  <th className="w-10 px-2 py-2">
                    <span className="sr-only">Quitar</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lineas.map((l) => {
                  const c = cotizadas.get(l.skuId);
                  const problema = problemaDe(c);
                  const conError = errorCotizacion?.skuIds.includes(l.skuId) ?? false;
                  return (
                    <tr
                      key={l.skuId}
                      onClick={() => setSeleccion(l.skuId)}
                      className={cn(
                        "border-b align-top",
                        seleccion === l.skuId && "bg-aspire-lavanda",
                        (problema || conError) && "bg-red-50",
                      )}
                      data-testid={`linea-${c?.codigoSku ?? l.skuId}`}
                      aria-selected={seleccion === l.skuId}
                    >
                      <td className="px-4 py-3">
                        <p className="font-semibold">{c?.descripcion ?? l.nombre}</p>
                        <p className="text-xs text-muted-foreground">
                          {c?.codigoSku}
                          {c && ` · stock ${String(c.stock)}`}
                        </p>
                        {problema && (
                          <p
                            className="mt-1 text-xs font-semibold text-destructive"
                            data-testid="problema"
                          >
                            {problema}
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <CampoCantidad
                          key={l.cantidad}
                          cantidad={l.cantidad}
                          etiqueta={`Cantidad de ${c?.descripcion ?? l.nombre}`}
                          onCambiar={(n) => cambiarCantidad(l.skuId, n)}
                          onListo={enfocarLector}
                        />
                      </td>
                      <td className="px-2 py-3 text-right whitespace-nowrap">
                        {c ? formatoSoles(c.precioUnitario) : "…"}
                        {c?.origenPrecio === "escala" && (
                          <span className="block text-xs text-aspire-indigo" data-testid="escala">
                            Por volumen (antes {formatoSoles(c.precioLista)})
                          </span>
                        )}
                      </td>
                      <td
                        className="px-2 py-3 text-right font-semibold whitespace-nowrap"
                        data-testid="total-linea"
                      >
                        {c ? formatoSoles(c.total) : "…"}
                      </td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            quitar(l.skuId);
                          }}
                          className="rounded px-2 py-1 text-lg leading-none text-muted-foreground hover:bg-secondary hover:text-destructive"
                          aria-label={`Quitar ${c?.descripcion ?? l.nombre}`}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          <kbd className="font-semibold">F4</kbd> cobrar · <kbd className="font-semibold">Esc</kbd>{" "}
          quitar la línea marcada · escanear de nuevo suma una unidad
        </p>
      </section>

      <aside className="space-y-4">
        <section className="space-y-4 rounded-xl border bg-card p-4">
          <div className="space-y-2">
            <label htmlFor="atendio" className="block text-sm font-semibold">
              Atendió
            </label>
            <Selector
              id="atendio"
              value={vendedoraId}
              onChange={(e) => {
                setVendedoraId(e.target.value);
                enfocarLector();
              }}
            >
              {atienden.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id === usuarioId ? `${a.nombre} (cobra)` : a.nombre}
                </option>
              ))}
            </Selector>
          </div>
          <p className="text-sm text-muted-foreground">Boleta a VARIOS</p>
          <dl className="space-y-1 border-t pt-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Unidades</dt>
              <dd data-testid="unidades">{unidades}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Op. gravada</dt>
              <dd>{cotizacion ? formatoSoles(cotizacion.baseImponible) : "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">IGV 18 %</dt>
              <dd>{cotizacion ? formatoSoles(cotizacion.igv) : "—"}</dd>
            </div>
            <div className="flex items-baseline justify-between border-t pt-3">
              <dt className="font-semibold">Total</dt>
              <dd
                className="font-display text-3xl font-bold text-aspire-azul"
                data-testid="total-venta"
              >
                {cotizacion ? formatoSoles(cotizacion.total) : "—"}
              </dd>
            </div>
          </dl>
          {errorCotizacion && (
            <p
              role="alert"
              className="text-sm font-semibold text-destructive"
              data-testid="error-cotizacion"
            >
              {errorCotizacion.error}
            </p>
          )}
          <Button
            type="button"
            className="h-14 w-full text-lg"
            disabled={!puedeCobrar}
            onClick={abrirCobro}
          >
            Cobrar (F4)
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={lineas.length === 0}
            onClick={cancelarVenta}
          >
            Cancelar venta
          </Button>
        </section>
      </aside>

      {cobrando && cotizacion && (
        <Cobro
          total={cotizacion.total}
          onCobrar={cobrar}
          onCerrar={() => {
            setCobrando(false);
            enfocarLector();
          }}
        />
      )}
    </div>
  );
}

/** La cantidad se escribe y se aplica con Enter o al salir del campo; luego el foco vuelve al lector. */
function CampoCantidad({
  cantidad,
  etiqueta,
  onCambiar,
  onListo,
}: {
  cantidad: number;
  etiqueta: string;
  onCambiar: (n: number) => void;
  onListo: () => void;
}) {
  // La línea lo monta de nuevo (con `key`) cuando la cantidad cambia por otro lado (escaneo).
  const [borrador, setBorrador] = useState(String(cantidad));

  function aplicar() {
    const n = /^\d+$/.test(borrador.trim()) ? Number(borrador.trim()) : Number.NaN;
    if (Number.isInteger(n) && n >= 1 && n <= MAX_CANTIDAD) onCambiar(n);
    else setBorrador(String(cantidad));
  }

  return (
    <Input
      type="text"
      inputMode="numeric"
      aria-label={etiqueta}
      value={borrador}
      onChange={(e) => setBorrador(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={aplicar}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          aplicar();
          onListo();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setBorrador(String(cantidad));
          onListo();
        }
      }}
      className="h-9 w-20 text-center"
    />
  );
}
