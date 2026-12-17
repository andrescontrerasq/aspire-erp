"use client";

import type { ClienteEnCaja, CotizacionPedido, SkuParaVender } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import type { Respuesta } from "../../respuesta";
import { accionBuscarParaVender } from "../../vender/acciones";
import { DialogoCliente } from "../../vender/cliente";
import { accionCotizarPedido, accionRegistrarPedido } from "../acciones";
import { leerSoles, pagosParaEnviar, Pagos, resumenPagos, type FilaPago } from "../pagos";

const RUTA = "/caja/personalizacion/nuevo";

type Linea =
  | {
      clave: number;
      tipo: "prenda_stock";
      skuId: string;
      nombre: string;
      cantidad: number;
      detalle: string;
    }
  | {
      clave: number;
      tipo: "prenda_cliente";
      descripcion: string;
      cantidad: number;
      detalle: string;
    }
  | {
      clave: number;
      tipo: "servicio";
      tarifaId: string;
      nombre: string;
      cantidad: number;
      detalle: string;
    };

type SinClave<T> = T extends unknown ? Omit<T, "clave"> : never;

function paraEnviar(l: Linea) {
  const detalle = l.detalle.trim() || null;
  if (l.tipo === "prenda_stock") {
    return { tipo: l.tipo, skuId: l.skuId, cantidad: l.cantidad, detalle };
  }
  if (l.tipo === "prenda_cliente") {
    return { tipo: l.tipo, descripcion: l.descripcion, cantidad: l.cantidad, detalle };
  }
  return { tipo: l.tipo, tarifaId: l.tarifaId, cantidad: l.cantidad, detalle };
}

export function FormularioPedido({
  tarifas,
  fechaPorDefecto,
}: {
  tarifas: { id: string; nombre: string; precio: string }[];
  fechaPorDefecto: string;
}) {
  const router = useRouter();
  const base = useId();
  const [cliente, setCliente] = useState<ClienteEnCaja | null>(null);
  const [eligiendoCliente, setEligiendoCliente] = useState(false);
  const [tipoComprobante, setTipoComprobante] = useState<"01" | "03">("03");
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [siguiente, setSiguiente] = useState(1);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<SkuParaVender[]>([]);
  const [prendaCliente, setPrendaCliente] = useState("");
  const [tarifaId, setTarifaId] = useState(tarifas[0]?.id ?? "");
  const [fecha, setFecha] = useState(fechaPorDefecto);
  const [ultimaCotizacion, setCotizacion] = useState<CotizacionPedido | null>(null);
  /** Lo que escribió la vendedora; sin tocar, el adelanto sigue al mínimo de la cotización. */
  const [adelantoEscrito, setAdelanto] = useState<string | null>(null);
  const [pagos, setPagos] = useState<FilaPago[]>([
    { medio: "efectivo", monto: "", numeroOperacion: "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const revisar = useCallback(
    <T,>(r: Respuesta<T>): r is Extract<Respuesta<T>, { ok: true }> => {
      if (!r.ok && r.sesionVencida) router.push(`/ingresar?desde=${encodeURIComponent(RUTA)}`);
      return r.ok;
    },
    [router],
  );

  const agregar = (l: SinClave<Linea>) => {
    setLineas((ls) => [...ls, { ...l, clave: siguiente }]);
    setSiguiente((n) => n + 1);
  };

  // Total y adelanto mínimo con los precios del servidor (lista, escala y lista de la clienta).
  useEffect(() => {
    if (!cliente || lineas.length === 0) return;
    let vigente = true;
    void accionCotizarPedido({ clienteId: cliente.id, lineas: lineas.map(paraEnviar) }).then(
      (r) => {
        if (!vigente) return;
        if (revisar(r)) {
          setCotizacion(r.datos);
          setError(null);
        } else if (!r.sesionVencida) {
          setCotizacion(null);
          setError(r.error);
        }
      },
    );
    return () => {
      vigente = false;
    };
  }, [cliente, lineas, revisar]);

  async function buscar(e: FormEvent) {
    e.preventDefault();
    const r = await accionBuscarParaVender(texto);
    if (!revisar(r)) {
      if (!r.sesionVencida) setError(r.error);
      return;
    }
    setResultados(r.datos.resultados);
  }

  // Sin clienta o sin líneas no hay cotización vigente (la última queda guardada, no se muestra).
  const cotizacion = cliente && lineas.length > 0 ? ultimaCotizacion : null;
  const adelanto = adelantoEscrito ?? cotizacion?.adelantoMinimo ?? "";
  const adelantoValido = leerSoles(adelanto);
  const { falta } = resumenPagos(adelantoValido ?? "0", pagos);

  async function cobrar() {
    if (!cliente || !cotizacion || !adelantoValido || ocupado) return;
    setOcupado(true);
    setError(null);
    const r = await accionRegistrarPedido({
      clienteId: cliente.id,
      tipoComprobante,
      vendedoraId: null,
      fechaPrometida: fecha,
      lineas: lineas.map(paraEnviar),
      adelanto: adelantoValido,
      pagos: pagosParaEnviar(pagos),
    });
    setOcupado(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setError(r.error);
      return;
    }
    // Carga completa: el ticket trae sus estilos con el nonce de la CSP de su propia página.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a propósito.
    window.location.assign(`/hojas/ticket/${r.datos.ventaId}?imprimir=1`);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
      <div className="space-y-6">
        <Tarjeta titulo="Clienta">
          {cliente ? (
            <p className="text-sm" data-testid="clienta-elegida">
              <span className="font-semibold">{cliente.nombre}</span> · {cliente.numeroDocumento}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              El pedido va a nombre de una clienta identificada y con teléfono.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-3">
            <Button type="button" variant="outline" onClick={() => setEligiendoCliente(true)}>
              {cliente ? "Cambiar clienta" : "Elegir clienta"}
            </Button>
            <Selector
              aria-label="Comprobante"
              className="w-40"
              value={tipoComprobante}
              onChange={(e) => setTipoComprobante(e.target.value === "01" ? "01" : "03")}
            >
              <option value="03">Boleta</option>
              <option value="01">Factura</option>
            </Selector>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Prendas y servicios">
          <form onSubmit={(e) => void buscar(e)} className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm" htmlFor={`${base}-buscar`}>
              <span className="font-semibold">Prenda del stock</span>
              <Input
                id={`${base}-buscar`}
                className="w-72"
                placeholder="Código o nombre"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
              />
            </label>
            <Button type="submit" variant="outline">
              Buscar prenda
            </Button>
          </form>
          {resultados.length > 0 && (
            <ul className="mt-3 divide-y rounded-md border text-sm">
              {resultados.map((s) => (
                <li key={s.skuId} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span>
                    {[s.producto, s.talla, s.color].filter(Boolean).join(" ")} · stock {s.stock}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={s.stock < 1}
                    onClick={() => {
                      agregar({
                        tipo: "prenda_stock",
                        skuId: s.skuId,
                        nombre: [s.producto, s.talla, s.color].filter(Boolean).join(" "),
                        cantidad: 1,
                        detalle: "",
                      });
                      setResultados([]);
                      setTexto("");
                    }}
                  >
                    Agregar
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm" htmlFor={`${base}-propia`}>
              <span className="font-semibold">Prenda de la clienta</span>
              <Input
                id={`${base}-propia`}
                className="w-72"
                maxLength={200}
                placeholder="Camiseta blanca de algodón"
                value={prendaCliente}
                onChange={(e) => setPrendaCliente(e.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={prendaCliente.trim() === ""}
              onClick={() => {
                agregar({
                  tipo: "prenda_cliente",
                  descripcion: prendaCliente.trim(),
                  cantidad: 1,
                  detalle: "",
                });
                setPrendaCliente("");
              }}
            >
              Agregar prenda de la clienta
            </Button>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">Servicio</span>
              <Selector
                aria-label="Servicio"
                className="w-72"
                value={tarifaId}
                onChange={(e) => setTarifaId(e.target.value)}
              >
                {tarifas.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nombre} · {formatoSoles(t.precio)}
                  </option>
                ))}
              </Selector>
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={!tarifaId}
              onClick={() => {
                const t = tarifas.find((x) => x.id === tarifaId);
                if (t)
                  agregar({
                    tipo: "servicio",
                    tarifaId: t.id,
                    nombre: t.nombre,
                    cantidad: 1,
                    detalle: "",
                  });
              }}
            >
              Agregar servicio
            </Button>
          </div>

          {lineas.length > 0 && (
            <ul className="mt-6 space-y-3">
              {lineas.map((l, i) => (
                <li key={l.clave} className="rounded-md border p-3" data-testid="linea-pedido">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span className="font-semibold">
                      {l.tipo === "prenda_cliente"
                        ? `Prenda de la clienta: ${l.descripcion}`
                        : l.nombre}
                    </span>
                    <span className="tabular-nums">
                      {cotizacion?.lineas[i]?.total
                        ? formatoSoles(cotizacion.lineas[i].total)
                        : "—"}
                    </span>
                  </div>
                  <div className="mt-2 grid gap-3 sm:grid-cols-[6rem_1fr_auto]">
                    <Input
                      aria-label={`Cantidad ${i + 1}`}
                      inputMode="numeric"
                      value={String(l.cantidad)}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isInteger(n) && n >= 1 && n <= 999) {
                          setLineas((ls) =>
                            ls.map((x) => (x.clave === l.clave ? { ...x, cantidad: n } : x)),
                          );
                        }
                      }}
                    />
                    <Input
                      aria-label={`Detalle ${i + 1}`}
                      placeholder="Detalle: nombre, número, posición…"
                      maxLength={2000}
                      value={l.detalle}
                      onChange={(e) =>
                        setLineas((ls) =>
                          ls.map((x) =>
                            x.clave === l.clave ? { ...x, detalle: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}
                    >
                      Quitar
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>
      </div>

      <Tarjeta titulo="Adelanto">
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted-foreground">Total del pedido</dt>
            <dd className="text-right font-semibold tabular-nums" data-testid="total-pedido">
              {cotizacion ? formatoSoles(cotizacion.total) : "—"}
            </dd>
            <dt className="text-muted-foreground">Adelanto mínimo (50 %)</dt>
            <dd className="text-right tabular-nums">
              {cotizacion ? formatoSoles(cotizacion.adelantoMinimo) : "—"}
            </dd>
          </dl>
          <label className="flex flex-col gap-1 text-sm" htmlFor={`${base}-fecha`}>
            <span className="font-semibold">Prometido para</span>
            <Input
              id={`${base}-fecha`}
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm" htmlFor={`${base}-adelanto`}>
            <span className="font-semibold">Adelanto (S/)</span>
            <Input
              id={`${base}-adelanto`}
              inputMode="decimal"
              value={adelanto}
              onChange={(e) => setAdelanto(e.target.value)}
            />
          </label>
          <Pagos total={adelantoValido ?? "0"} filas={pagos} onCambiar={setPagos} />
          {error && (
            <p
              className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
              role="alert"
            >
              {error}
            </p>
          )}
          <Button
            type="button"
            className="w-full"
            disabled={!cliente || !cotizacion || !adelantoValido || falta !== "0.00" || ocupado}
            onClick={() => void cobrar()}
          >
            Cobrar adelanto {adelantoValido ? formatoSoles(adelantoValido) : ""}
          </Button>
        </div>
      </Tarjeta>

      {eligiendoCliente && (
        <DialogoCliente
          actual={cliente}
          motivo="Un pedido de personalización es a nombre de una clienta identificada."
          revisar={revisar}
          onElegir={(c) => {
            setCliente(c);
            setEligiendoCliente(false);
          }}
          onCerrar={() => setEligiendoCliente(false)}
        />
      )}
    </div>
  );
}
