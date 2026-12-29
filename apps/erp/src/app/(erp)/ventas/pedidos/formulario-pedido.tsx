"use client";

import {
  MOTIVOS_DESCUENTO,
  comparar,
  destinosDeTipo,
  monto,
  type MotivoDescuento,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useActionState, useEffect, useState } from "react";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { Mensaje } from "@/componentes/mensaje";
import { NOMBRE_CANAL_PEDIDO, NOMBRE_MOTIVO_DESCUENTO } from "@/componentes/nombres";
import { usePaginaLista } from "@/componentes/use-pagina-lista";
import type { ResultadoAccion } from "@/servidor/acciones";
import {
  accionBuscarSkuPedido,
  accionCotizarPedido,
  accionDisponiblePedido,
  accionSugerirEnvio,
  type ResultadoCotizacion,
} from "./acciones";
import { BuscadorProductos, descripcionDeSku } from "./buscador-productos";
import { SeccionCliente, type ClienteDelPedido } from "./seccion-cliente";

export interface OrigenForm {
  id: string;
  nombre: string;
  local: string;
}

export interface TiendaForm {
  localId: string;
  codigo: string;
  nombre: string;
  almacenId: string;
}

interface LineaForm {
  skuId: string;
  codigoSku: string;
  descripcion: string;
  cantidad: string;
  descuentoTipo: "" | "monto" | "porcentaje";
  descuentoValor: string;
  motivo: MotivoDescuento | "";
}

/** Lo que trae un pedido ya guardado, para editarlo. */
export interface PedidoParaEditar {
  canal: keyof typeof NOMBRE_CANAL_PEDIDO;
  cliente: ClienteDelPedido | null;
  tipoComprobante: "01" | "03";
  entrega: "despacho" | "recojo";
  almacenOrigenId: string;
  localRecojoId: string | null;
  nombre: string;
  telefono: string;
  direccion: string;
  distrito: string;
  costoEnvio: string;
  /** El código del cupón del pedido. */
  cupon: string | null;
  lineas: LineaForm[];
}

type Accion = (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;

/**
 * El formulario para armar o editar un pedido por mensaje (docs/modulos/pedidos-mensaje.md,
 * sección 12). Los precios, el descuento y los totales los calcula `core` (se muestran con una
 * cotización); aquí solo se arma lo que se manda. «Guardar» lo deja `nuevo`; «Reservar y enviar a
 * pago» además reserva el stock.
 */
export function FormularioPedido({
  accion,
  origenes,
  tiendas,
  inicial,
}: {
  accion: Accion;
  origenes: OrigenForm[];
  tiendas: TiendaForm[];
  inicial?: PedidoParaEditar;
}) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState(accion, {});

  const central = origenes.find((o) => o.local === "CEN") ?? origenes[0];
  const [canal, setCanal] = useState<keyof typeof NOMBRE_CANAL_PEDIDO>(
    inicial?.canal ?? "whatsapp",
  );
  const [cliente, setCliente] = useState<ClienteDelPedido | null>(inicial?.cliente ?? null);
  const [tipoComprobante, setTipoComprobante] = useState<"01" | "03">(
    inicial?.tipoComprobante ?? "03",
  );
  const [entrega, setEntrega] = useState<"despacho" | "recojo">(inicial?.entrega ?? "despacho");
  // Si el pedido que se edita sale de un almacén que ya no se ofrece (local desactivado), no se
  // elige otro por la vendedora: el selector mostraría uno y se enviaría el anterior.
  const [almacenOrigenId, setAlmacenOrigenId] = useState(() => {
    if (!inicial) return central?.id ?? "";
    return origenes.some((o) => o.id === inicial.almacenOrigenId) ? inicial.almacenOrigenId : "";
  });
  const [localRecojoId, setLocalRecojoId] = useState(() => {
    if (!inicial?.localRecojoId) return tiendas[0]?.localId ?? "";
    return tiendas.some((t) => t.localId === inicial.localRecojoId) ? inicial.localRecojoId : "";
  });
  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [telefono, setTelefono] = useState(inicial?.telefono ?? "");
  const [direccion, setDireccion] = useState(inicial?.direccion ?? "");
  const [distrito, setDistrito] = useState(inicial?.distrito ?? "");
  const [costoEnvio, setCostoEnvio] = useState(inicial?.costoEnvio ?? "0");
  // El envío se precarga del tarifario (E2) hasta que la vendedora escribe otro monto. Un pedido
  // que se edita conserva el monto guardado hasta que se cambie el distrito.
  const [envioManual, setEnvioManual] = useState(inicial !== undefined);
  const [lineas, setLineas] = useState<LineaForm[]>(inicial?.lineas ?? []);
  const [cupon, setCupon] = useState<string | null>(inicial?.cupon ?? null);
  const [codigoCupon, setCodigoCupon] = useState("");
  const [errorCupon, setErrorCupon] = useState<string | null>(null);
  const [aplicandoCupon, setAplicandoCupon] = useState(false);

  // Un recojo sale del almacén de la tienda elegida y no lleva envío.
  const tiendaDelRecojo = tiendas.find((t) => t.localId === localRecojoId);
  const origenEfectivo =
    entrega === "recojo" ? (tiendaDelRecojo?.almacenId ?? "") : almacenOrigenId;
  const envioEfectivo =
    entrega === "recojo" ? "0" : costoEnvio.trim() === "" ? "0" : costoEnvio.trim();

  function elegirCliente(c: ClienteDelPedido | null) {
    setCliente(c);
    if (!c) return;
    // Lo que ya se sabe de la cliente se precarga; lo que la vendedora escribió no se pisa.
    setNombre((actual) => (actual.trim() === "" ? c.nombre : actual));
    setTelefono((actual) => (actual.trim() === "" && c.telefono ? c.telefono : actual));
    setDireccion((actual) =>
      actual.trim() === "" && c.direccion && c.tipoDocumento !== "6" ? c.direccion : actual,
    );
  }

  function agregarProducto(sku: {
    id: string;
    codigoSku: string;
    producto: string;
    talla: string | null;
    color: string | null;
  }) {
    setLineas((actual) =>
      actual.some((l) => l.skuId === sku.id)
        ? actual.map((l) =>
            l.skuId === sku.id ? { ...l, cantidad: String((Number(l.cantidad) || 0) + 1) } : l,
          )
        : [
            ...actual,
            {
              skuId: sku.id,
              codigoSku: sku.codigoSku,
              descripcion: descripcionDeSku(sku),
              cantidad: "1",
              descuentoTipo: "",
              descuentoValor: "",
              motivo: "",
            },
          ],
    );
  }

  function cambiarLinea(skuId: string, cambios: Partial<LineaForm>) {
    setLineas((actual) => actual.map((l) => (l.skuId === skuId ? { ...l, ...cambios } : l)));
  }

  /** Las líneas tal como las espera `core`; las que están a medio escribir no cuentan aún. */
  const lineasParaEnviar = lineas.map((l) => ({
    skuId: l.skuId,
    cantidad: Number(l.cantidad),
    descuento:
      l.descuentoTipo !== "" && l.descuentoValor.trim() !== ""
        ? { tipo: l.descuentoTipo, valor: l.descuentoValor.trim() }
        : null,
    motivo: l.motivo === "" ? null : l.motivo,
  }));
  const lineasValidas = lineasParaEnviar.every(
    (l) => Number.isInteger(l.cantidad) && l.cantidad > 0,
  );

  // Disponible por almacén de los productos agregados.
  const claveSkus = lineas
    .map((l) => l.skuId)
    .sort()
    .join(",");
  const [disponibles, setDisponibles] = useState<
    {
      skuId: string;
      almacenId: string;
      almacenNombre: string;
      localCodigo: string;
      disponible: number;
    }[]
  >([]);
  useEffect(() => {
    if (claveSkus === "") return;
    let vigente = true;
    void accionDisponiblePedido(claveSkus.split(",")).then((filas) => {
      if (vigente) setDisponibles(filas);
    });
    return () => {
      vigente = false;
    };
  }, [claveSkus]);

  // Cotización: se pide al servidor un instante después del último cambio.
  const [cotizacion, setCotizacion] = useState<ResultadoCotizacion | null>(null);
  const datosCotizacion = {
    clienteId: cliente?.id ?? null,
    costoEnvio: envioEfectivo,
    almacenOrigenId: origenEfectivo === "" ? undefined : origenEfectivo,
    lineas: lineasParaEnviar,
    entrega,
    cupon,
  };
  // Se compara por contenido: el objeto se rehace en cada render.
  const claveCotizacion = JSON.stringify(datosCotizacion);
  const hayQueCotizar = lineas.length > 0 && lineasValidas;
  useEffect(() => {
    if (!hayQueCotizar) return;
    let vigente = true;
    const t = setTimeout(() => {
      const datosActuales = JSON.parse(claveCotizacion) as Parameters<
        typeof accionCotizarPedido
      >[0];
      void accionCotizarPedido(datosActuales).then((r) => {
        if (vigente) setCotizacion(r);
      });
    }, 400);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [claveCotizacion, hayQueCotizar]);
  const cotizado = lineas.length > 0 && lineasValidas ? cotizacion : null;
  const lineaCotizada = (skuId: string) =>
    cotizado?.cotizado?.lineas.find((l) => l.skuId === skuId);
  const requiereAprobacion = cotizado?.cotizado?.lineas.some((l) => l.requiereAprobacion) ?? false;

  // Tarifa del tarifario para el distrito escrito, con el total de productos ya con cupón.
  const [sugerencia, setSugerencia] = useState<Awaited<
    ReturnType<typeof accionSugerirEnvio>
  > | null>(null);
  const totalProductos = cotizado?.cotizado?.totales.productos ?? "0.00";
  const distritoBuscado = entrega === "despacho" ? distrito.trim() : "";
  useEffect(() => {
    if (distritoBuscado === "") return;
    let vigente = true;
    const t = setTimeout(() => {
      void accionSugerirEnvio({ distrito: distritoBuscado, totalProductos }).then((s) => {
        if (!vigente) return;
        setSugerencia(s);
        if (s.tipo === "tarifa" && !envioManual) setCostoEnvio(s.costo);
      });
    }, 400);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [distritoBuscado, totalProductos, envioManual]);
  const sugerenciaVisible = distritoBuscado === "" ? null : sugerencia;

  /** Aplica el cupón solo si la cotización con él sale bien; si no, muestra el error de `core`. */
  async function aplicarCupon() {
    const codigo = codigoCupon.trim();
    if (codigo === "" || !hayQueCotizar) return;
    setAplicandoCupon(true);
    setErrorCupon(null);
    const r = await accionCotizarPedido({ ...datosCotizacion, cupon: codigo });
    setAplicandoCupon(false);
    if (r.error) {
      setErrorCupon(r.error);
      return;
    }
    setCupon(codigo.toUpperCase());
    setCodigoCupon("");
  }

  const datos = JSON.stringify({
    canal,
    clienteId: cliente?.id ?? null,
    tipoComprobante,
    entrega,
    localRecojoId: entrega === "recojo" ? localRecojoId : null,
    almacenOrigenId: origenEfectivo,
    nombre,
    telefono,
    direccion: entrega === "despacho" ? direccion : null,
    distrito: entrega === "despacho" ? distrito : null,
    costoEnvio: envioEfectivo,
    lineas: lineasParaEnviar,
    cupon,
  });

  const facturaSinRuc =
    tipoComprobante === "01" && cliente !== null && cliente.tipoDocumento !== "6";
  const puedeEnviar =
    cliente !== null && lineas.length > 0 && !requiereAprobacion && !facturaSinRuc;

  return (
    <form
      action={enviar}
      noValidate
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start"
    >
      <input type="hidden" name="datos" value={datos} />

      <div className="min-w-0 space-y-6">
        <Tarjeta titulo="Cliente">
          <SeccionCliente cliente={cliente} alElegir={elegirCliente} />
        </Tarjeta>

        <Tarjeta titulo="Productos">
          <div className="space-y-4">
            <BuscadorProductos buscar={accionBuscarSkuPedido} alAgregar={agregarProducto} />

            {lineas.length === 0 ? (
              <p className="text-sm text-muted-foreground">Agrega al menos un producto.</p>
            ) : (
              <ul className="space-y-3" data-testid="lineas-pedido">
                {lineas.map((l) => {
                  const c = lineaCotizada(l.skuId);
                  const filas = disponibles.filter((d) => d.skuId === l.skuId);
                  const aqui = filas.find((d) => d.almacenId === origenEfectivo);
                  const pedida = Number(l.cantidad) || 0;
                  return (
                    <li
                      key={l.skuId}
                      className="space-y-3 rounded-xl border p-3"
                      data-testid={`linea-${l.codigoSku}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-sm">
                          <span className="font-semibold">{l.codigoSku}</span>{" "}
                          <span className="text-muted-foreground">{l.descripcion}</span>
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setLineas((actual) => actual.filter((x) => x.skuId !== l.skuId));
                          }}
                          aria-label={`Quitar ${l.codigoSku}`}
                        >
                          Quitar
                        </Button>
                      </div>
                      {c?.conCupon && (
                        <p
                          className="text-sm text-aspire-indigo"
                          data-testid={`cupon-${l.codigoSku}`}
                        >
                          Cupón {cotizado?.cotizado?.cupon?.codigo}: −{formatoSoles(c.descuento)}
                        </p>
                      )}
                      {c?.avisoCupon && (
                        <p className="text-sm text-muted-foreground">{c.avisoCupon}</p>
                      )}
                      <div className="grid gap-3 sm:grid-cols-4">
                        <label className="flex flex-col gap-1 text-sm">
                          <span className="font-semibold">Cantidad</span>
                          <Input
                            value={l.cantidad}
                            inputMode="numeric"
                            maxLength={4}
                            onChange={(e) => {
                              cambiarLinea(l.skuId, { cantidad: e.currentTarget.value });
                            }}
                            data-testid={`cantidad-${l.codigoSku}`}
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-sm">
                          <span className="font-semibold">Descuento</span>
                          <Selector
                            value={l.descuentoTipo}
                            disabled={c?.conCupon === true}
                            title={
                              c?.conCupon ? "Esta línea ya tiene el descuento del cupón" : undefined
                            }
                            onChange={(e) => {
                              cambiarLinea(l.skuId, {
                                descuentoTipo: e.currentTarget.value as LineaForm["descuentoTipo"],
                              });
                            }}
                            aria-label={`Tipo de descuento de ${l.codigoSku}`}
                          >
                            <option value="">Sin descuento</option>
                            <option value="monto">En soles</option>
                            <option value="porcentaje">En %</option>
                          </Selector>
                        </label>
                        {l.descuentoTipo !== "" && (
                          <>
                            <label className="flex flex-col gap-1 text-sm">
                              <span className="font-semibold">
                                {l.descuentoTipo === "monto" ? "Monto (S/)" : "Porcentaje"}
                              </span>
                              <Input
                                value={l.descuentoValor}
                                inputMode="decimal"
                                maxLength={8}
                                onChange={(e) => {
                                  cambiarLinea(l.skuId, { descuentoValor: e.currentTarget.value });
                                }}
                                data-testid={`descuento-${l.codigoSku}`}
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-sm">
                              <span className="font-semibold">Motivo</span>
                              <Selector
                                value={l.motivo}
                                onChange={(e) => {
                                  cambiarLinea(l.skuId, {
                                    motivo: e.currentTarget.value as MotivoDescuento | "",
                                  });
                                }}
                                aria-label={`Motivo del descuento de ${l.codigoSku}`}
                              >
                                <option value="">Elige…</option>
                                {MOTIVOS_DESCUENTO.map((m) => (
                                  <option key={m} value={m}>
                                    {NOMBRE_MOTIVO_DESCUENTO[m]}
                                  </option>
                                ))}
                              </Selector>
                            </label>
                          </>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <p
                          className={
                            aqui && pedida > aqui.disponible
                              ? "font-semibold text-destructive"
                              : "text-muted-foreground"
                          }
                          data-testid={`disponible-${l.codigoSku}`}
                        >
                          {aqui
                            ? `Disponible aquí: ${String(aqui.disponible)}${pedida > aqui.disponible ? " (no alcanza)" : ""}`
                            : "Disponible: calculando…"}
                        </p>
                        {c && (
                          <p className="font-semibold" data-testid={`total-linea-${l.codigoSku}`}>
                            {formatoSoles(c.total)}
                          </p>
                        )}
                      </div>
                      {c?.requiereAprobacion && (
                        <p
                          className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900"
                          data-testid={`aprobacion-${l.codigoSku}`}
                        >
                          Este descuento requiere aprobación: no se puede enviar a pago todavía.
                          Guarda el pedido y pide la aprobación a una encargada o al admin desde el
                          detalle.
                        </p>
                      )}
                      {filas.length > 0 && (
                        <details className="text-xs text-muted-foreground">
                          <summary className="cursor-pointer font-semibold">
                            Otros almacenes
                          </summary>
                          <ul className="mt-1">
                            {filas.map((d) => (
                              <li key={d.almacenId}>
                                {d.localCodigo} · {d.almacenNombre}: {d.disponible}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="max-w-md space-y-2">
              <label htmlFor="cupon" className="block text-sm font-semibold">
                Cupón
              </label>
              {cupon ? (
                <div
                  className="flex items-center justify-between gap-2 rounded-lg bg-aspire-lavanda px-3 py-2 text-sm"
                  data-testid="cupon-activo"
                >
                  <span className="font-semibold">{cupon}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setCupon(null);
                      setErrorCupon(null);
                    }}
                  >
                    Quitar
                  </Button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input
                    id="cupon"
                    autoComplete="off"
                    value={codigoCupon}
                    maxLength={60}
                    className="uppercase"
                    placeholder="Código"
                    onChange={(e) => {
                      setCodigoCupon(e.currentTarget.value);
                      setErrorCupon(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void aplicarCupon();
                      }
                    }}
                    data-testid="cupon-codigo"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={aplicandoCupon || !hayQueCotizar || codigoCupon.trim() === ""}
                    onClick={() => void aplicarCupon()}
                  >
                    Aplicar
                  </Button>
                </div>
              )}
              {errorCupon && (
                <p
                  className="text-sm font-semibold text-destructive"
                  role="alert"
                  data-testid="error-cupon"
                >
                  {errorCupon}
                </p>
              )}
              {cotizado?.cotizado?.avisoCupon && (
                <p className="text-sm text-muted-foreground" data-testid="aviso-cupon">
                  {cotizado.cotizado.avisoCupon}
                </p>
              )}
            </div>

            {cotizado?.error && (
              <p
                className="text-sm font-semibold text-destructive"
                role="alert"
                data-testid="error-cotizacion"
              >
                {cotizado.error}
              </p>
            )}
          </div>
        </Tarjeta>

        <Tarjeta titulo="Entrega">
          <div className="max-w-2xl space-y-4">
            <div className="flex gap-6 text-sm" role="radiogroup" aria-label="Entrega">
              {(["despacho", "recojo"] as const).map((valor) => (
                <label key={valor} className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    name="entrega-visible"
                    checked={entrega === valor}
                    onChange={() => {
                      setEntrega(valor);
                    }}
                  />
                  {valor === "despacho" ? "Despacho" : "Recojo en tienda"}
                </label>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="nombre" etiqueta="Nombre de quien recibe">
                <Input
                  id="nombre"
                  value={nombre}
                  maxLength={120}
                  onChange={(e) => {
                    setNombre(e.currentTarget.value);
                  }}
                />
              </Campo>
              <Campo id="telefono" etiqueta="Teléfono">
                <Input
                  id="telefono"
                  value={telefono}
                  inputMode="tel"
                  maxLength={30}
                  onChange={(e) => {
                    setTelefono(e.currentTarget.value);
                  }}
                />
              </Campo>
              {entrega === "despacho" ? (
                <>
                  <Campo id="direccion" etiqueta="Dirección">
                    <Input
                      id="direccion"
                      value={direccion}
                      maxLength={200}
                      onChange={(e) => {
                        setDireccion(e.currentTarget.value);
                      }}
                    />
                  </Campo>
                  <Campo id="distrito" etiqueta="Distrito">
                    <Input
                      id="distrito"
                      value={distrito}
                      maxLength={80}
                      list="destinos-envio"
                      autoComplete="off"
                      onChange={(e) => {
                        setDistrito(e.currentTarget.value);
                        setEnvioManual(false);
                      }}
                    />
                    <datalist id="destinos-envio">
                      {DESTINOS.map((d) => (
                        <option key={d.codigo} value={d.nombre} />
                      ))}
                    </datalist>
                    <SugerenciaDeEnvio
                      sugerencia={sugerenciaVisible}
                      manual={envioManual}
                      costoEscrito={envioEfectivo}
                      onUsar={(costo) => {
                        setCostoEnvio(costo);
                        setEnvioManual(false);
                      }}
                    />
                  </Campo>
                  <Campo
                    id="envio"
                    etiqueta="Costo de envío (con IGV)"
                    ayuda="Va como línea del comprobante. Se precarga del tarifario; puedes escribir otro monto (bulto grande, motorizado especial)."
                  >
                    <Input
                      id="envio"
                      value={costoEnvio}
                      inputMode="decimal"
                      maxLength={12}
                      onChange={(e) => {
                        setCostoEnvio(e.currentTarget.value);
                        setEnvioManual(true);
                      }}
                    />
                  </Campo>
                  <Campo
                    id="origen"
                    etiqueta="Sale de"
                    ayuda={
                      origenes.some((o) => o.local === "CEN")
                        ? "El almacén central es lo habitual."
                        : "Almacén desde donde se despacha."
                    }
                  >
                    <Selector
                      id="origen"
                      value={almacenOrigenId}
                      onChange={(e) => {
                        setAlmacenOrigenId(e.currentTarget.value);
                      }}
                    >
                      {almacenOrigenId === "" && (
                        <option value="" disabled>
                          Elige un almacén (el anterior ya no está disponible)
                        </option>
                      )}
                      {origenes.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.local} · {o.nombre}
                        </option>
                      ))}
                    </Selector>
                  </Campo>
                </>
              ) : (
                <Campo
                  id="tienda"
                  etiqueta="Tienda donde recoge"
                  ayuda="El stock sale del almacén de esa tienda."
                >
                  <Selector
                    id="tienda"
                    value={localRecojoId}
                    onChange={(e) => {
                      setLocalRecojoId(e.currentTarget.value);
                    }}
                  >
                    {localRecojoId === "" && (
                      <option value="" disabled>
                        Elige una tienda (la anterior ya no está disponible)
                      </option>
                    )}
                    {tiendas.map((t) => (
                      <option key={t.localId} value={t.localId}>
                        {t.nombre}
                      </option>
                    ))}
                  </Selector>
                </Campo>
              )}
            </div>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Canal y comprobante">
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <Campo id="canal" etiqueta="Canal">
              <Selector
                id="canal"
                value={canal}
                onChange={(e) => {
                  setCanal(e.currentTarget.value as keyof typeof NOMBRE_CANAL_PEDIDO);
                }}
              >
                {Object.entries(NOMBRE_CANAL_PEDIDO).map(([clave, nombreCanal]) => (
                  <option key={clave} value={clave}>
                    {nombreCanal}
                  </option>
                ))}
              </Selector>
            </Campo>
            <Campo
              id="comprobante"
              etiqueta="Comprobante"
              ayuda={facturaSinRuc ? "La factura necesita una cliente con RUC." : undefined}
            >
              <Selector
                id="comprobante"
                value={tipoComprobante}
                onChange={(e) => {
                  setTipoComprobante(e.currentTarget.value as "01" | "03");
                }}
              >
                <option value="03">Boleta</option>
                <option value="01">Factura</option>
              </Selector>
            </Campo>
          </div>
        </Tarjeta>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4" aria-label="Resumen del pedido">
        <Tarjeta titulo="Resumen" className="space-y-4">
          {lineas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Agrega productos para ver el total.</p>
          ) : (
            !cotizado && (
              <p className="text-sm text-muted-foreground">
                {lineasValidas
                  ? "Calculando el total…"
                  : "Revisa las cantidades para ver el total."}
              </p>
            )
          )}
          {cotizado?.cotizado && (
            <dl className="grid gap-1 text-sm" data-testid="totales-cotizados">
              <div className="flex justify-between">
                <dt>Productos</dt>
                <dd>{formatoSoles(cotizado.cotizado.totales.productos)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Envío</dt>
                <dd>
                  {cotizado.cotizado.totales.descuentoEnvio !== "0.00" && (
                    <span className="mr-2 text-muted-foreground line-through">
                      {formatoSoles(cotizado.cotizado.totales.envioBruto)}
                    </span>
                  )}
                  <span data-testid="envio-cotizado">
                    {formatoSoles(cotizado.cotizado.totales.envio)}
                  </span>
                </dd>
              </div>
              {cotizado.cotizado.cupon && (
                <div className="flex justify-between pl-3 text-aspire-indigo">
                  <dt>incluye cupón {cotizado.cotizado.cupon.codigo}</dt>
                  <dd data-testid="descuento-cupon">
                    −{formatoSoles(cotizado.cotizado.cupon.descuento)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between border-t pt-1 text-base font-semibold">
                <dt>Total</dt>
                <dd data-testid="total-cotizado">
                  {formatoSoles(cotizado.cotizado.totales.total)}
                </dd>
              </div>
            </dl>
          )}
          <Mensaje estado={estado} />
          {facturaSinRuc && (
            <p className="text-sm font-semibold text-destructive" role="alert">
              Elige una cliente con RUC o cambia el comprobante a boleta.
            </p>
          )}
          <div className="grid gap-2">
            <Button
              type="submit"
              name="modo"
              value="guardar"
              variant="outline"
              disabled={!lista || enviando || origenEfectivo === ""}
              data-testid="guardar-pedido"
            >
              {enviando ? "Guardando…" : "Guardar"}
            </Button>
            <Button
              type="submit"
              name="modo"
              value="enviar"
              disabled={!lista || enviando || !puedeEnviar || origenEfectivo === ""}
              data-testid="enviar-pedido"
            >
              Reservar y enviar a pago
            </Button>
          </div>
          {!puedeEnviar && lineas.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Para reservar hace falta elegir la cliente y que ninguna línea requiera aprobación.
            </p>
          )}
        </Tarjeta>
      </aside>
    </form>
  );
}

// Distritos de Lima y Callao, departamentos y «Lima provincias», para sugerir al escribir.
const DESTINOS = [...destinosDeTipo("lima_callao"), ...destinosDeTipo("provincias")];

/** Si dos montos escritos son iguales («10» y «10.00»); uno ilegible cuenta como distinto. */
function mismoMonto(a: string, b: string): boolean {
  try {
    return comparar(monto(a.replace(",", ".")), monto(b)) === 0;
  } catch {
    return false;
  }
}

/** Lo que dice el tarifario del distrito escrito (envios.md, E2). */
function SugerenciaDeEnvio({
  sugerencia,
  manual,
  costoEscrito,
  onUsar,
}: {
  sugerencia: Awaited<ReturnType<typeof accionSugerirEnvio>> | null;
  manual: boolean;
  costoEscrito: string;
  onUsar: (costo: string) => void;
}) {
  if (!sugerencia || sugerencia.tipo === "no_reconocido") {
    return sugerencia ? (
      <p className="text-xs text-muted-foreground" data-testid="sugerencia-envio">
        No está en el tarifario: escribe el envío a mano.
      </p>
    ) : null;
  }
  if (sugerencia.tipo === "sin_cobertura") {
    return (
      <p className="text-xs text-destructive" data-testid="sugerencia-envio">
        {sugerencia.mensaje}. Si igual se despacha, escribe el envío a mano.
      </p>
    );
  }
  const distinto = manual && !mismoMonto(costoEscrito, sugerencia.costo);
  return (
    <p className="text-xs text-muted-foreground" data-testid="sugerencia-envio">
      {sugerencia.zona}: {formatoSoles(sugerencia.bruto)} · {sugerencia.plazo}
      {sugerencia.motivo === "monto"
        ? ` · gratis por pasar de ${formatoSoles(sugerencia.envioGratisDesde ?? "0")}`
        : sugerencia.envioGratisDesde
          ? ` · gratis desde ${formatoSoles(sugerencia.envioGratisDesde)}`
          : ""}
      {distinto && (
        <>
          {" "}
          <button
            type="button"
            className="font-semibold text-aspire-indigo hover:underline"
            onClick={() => {
              onUsar(sugerencia.costo);
            }}
          >
            Usar {formatoSoles(sugerencia.costo)}
          </button>
        </>
      )}
    </p>
  );
}
