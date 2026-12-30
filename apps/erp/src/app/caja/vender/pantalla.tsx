"use client";

import type {
  AprobacionesPedidas,
  ClienteEnCaja,
  Cotizacion,
  LineaCotizada,
  QuienAtiende,
  BolsasParaVender,
  SkuParaVender,
} from "@aspire/core";
import {
  aTexto,
  comparar,
  esErrorDeNegocio,
  monto,
  sumar,
  validarClienteComprobante,
  type ClienteDeVenta,
  type TipoComprobanteVenta,
} from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { CampoSeries } from "@/componentes/campo-series";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_MOTIVO_DESCUENTO, NOMBRE_TIPO_COMPROBANTE } from "@/componentes/nombres";
import {
  accionBuscarParaVender,
  accionCancelarSolicitudes,
  accionLiberarCanje,
  accionCobrar,
  accionConsultarSolicitudes,
  accionCotizar,
  accionConsultarNota,
  accionGuardarCorreoEnFicha,
  accionLeerCliente,
} from "./acciones";
import { leerNumeroComprobante } from "../numero";
import type { Respuesta } from "../respuesta";
import {
  DialogoAprobacion,
  EsperaAprobacion,
  type LineaPorAprobar,
  type SolicitudEnCaja,
} from "./aprobacion";
import { DialogoCliente, documentoDe } from "./cliente";
import { CrmCliente } from "./crm-cliente";
import { PuntosCliente } from "./puntos-cliente";
import { Cobro, type CorreoEnCobro, type NotaEnCobro, type PagoDigitado } from "./cobro";
import {
  DialogoDescuentoLinea,
  DialogoDescuentoTotal,
  esMotivo,
  textoAprobacion,
  type DescuentoLinea,
  type DescuentoTotal,
} from "./descuento";

/**
 * Lo que la caja guarda del carrito: SKU, cantidad y el descuento pedido. Precios y montos los
 * da el servidor, que vuelve a calcular todo al cobrar.
 */
interface LineaCarrito {
  skuId: string;
  cantidad: number;
  /** Para mostrar algo mientras llega la cotización. */
  nombre: string;
  descuento: DescuentoLinea | null;
  /** Producto con serie: una por unidad, `en_stock` en esta tienda (garantias.md 4.3). */
  controlaSerie?: boolean;
  series?: string[];
}

/** Una aprobación recibida: vale solo mientras la línea tenga esa cantidad y ese total. */
interface AprobacionEnCaja {
  skuId: string;
  cantidad: number;
  total: string;
  ids: string[];
}

interface CarritoGuardado {
  lineas: LineaCarrito[];
  vendedoraId: string;
  descuentoTotal: DescuentoTotal | null;
  aprobaciones: AprobacionEnCaja[];
  solicitud: SolicitudEnCaja | null;
  /** Solo el id (`null` = VARIOS): el nombre y el documento se leen de nuevo del servidor. */
  clienteId: string | null;
  tipoComprobante: TipoComprobanteVenta;
  /** El código del cupón aplicado (uno por venta). */
  cupon: string | null;
  /** El canje de puntos reservado con el código del cliente (puntos.md, regla 18). */
  canjePuntosId: string | null;
}

type DialogoAbierto =
  | { tipo: "descuento"; skuId: string }
  | { tipo: "descuento_total" }
  | { tipo: "aprobacion" }
  | { tipo: "cliente"; motivo: string | null }
  | { tipo: "cobro" };

/** El cliente por defecto: boleta sin documento (sección 5). */
const VARIOS: ClienteDeVenta = {
  tipoDocumento: "0",
  numeroDocumento: "00000000",
  nombre: "VARIOS",
  direccion: null,
};

const MAX_CANTIDAD = 9999;
const RUTA = "/caja/vender";
const CONSULTA_MS = 3000;
const VIGENCIA_MS = 10 * 60 * 1000;
const AVISO_CUPON_Y_TOTAL = "Quita el cupón para dar un descuento al total.";

/** Lo que se manda a cotizar: las líneas con su descuento, el del total, el cliente y el cupón. */
function datosCotizacion(carrito: {
  lineas: LineaCarrito[];
  descuentoTotal: DescuentoTotal | null;
  clienteId: string | null;
  cupon: string | null;
  canjePuntosId: string | null;
}) {
  return {
    clienteId: carrito.clienteId,
    lineas: carrito.lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: l.cantidad,
      ...(l.descuento && !carrito.descuentoTotal
        ? {
            descuento: { tipo: l.descuento.tipo, valor: l.descuento.valor },
            motivo: l.descuento.motivo,
            motivoTexto: l.descuento.motivoTexto,
          }
        : {}),
    })),
    descuentoTotal: carrito.descuentoTotal,
    cupon: carrito.cupon,
    canjePuntosId: carrito.canjePuntosId,
  };
}

function nombreSku(s: SkuParaVender): string {
  return [s.producto, s.talla, s.color].filter(Boolean).join(" ");
}

interface GrupoResultado {
  producto: string;
  skus: SkuParaVender[];
  /** El precio si todas las variantes cuestan lo mismo; `undefined` si varía. */
  precioUnico: string | null | undefined;
}

/** Los resultados vienen por producto: se agrupan sin cambiar el orden. */
function agruparResultados(resultados: readonly SkuParaVender[]): GrupoResultado[] {
  const grupos = new Map<string, SkuParaVender[]>();
  for (const s of resultados) {
    const lista = grupos.get(s.producto) ?? [];
    lista.push(s);
    grupos.set(s.producto, lista);
  }
  return [...grupos].map(([producto, skus]) => {
    const precios = new Set(skus.map((s) => s.precioBase));
    const [precio] = precios;
    return { producto, skus, precioUnico: precios.size === 1 ? precio : undefined };
  });
}

const esTexto = (v: unknown): v is string => typeof v === "string";
const esIds = (v: unknown): v is string[] => Array.isArray(v) && v.every(esTexto);

function leerDescuentoLinea(v: unknown): DescuentoLinea | null {
  if (typeof v !== "object" || v === null) return null;
  const d = v as Partial<DescuentoLinea>;
  if ((d.tipo !== "monto" && d.tipo !== "porcentaje") || !esTexto(d.valor) || !esMotivo(d.motivo)) {
    return null;
  }
  return {
    tipo: d.tipo,
    valor: d.valor,
    motivo: d.motivo,
    motivoTexto: esTexto(d.motivoTexto) ? d.motivoTexto : null,
  };
}

function leerDescuentoTotal(v: unknown): DescuentoTotal | null {
  if (typeof v !== "object" || v === null) return null;
  const d = v as Partial<DescuentoTotal>;
  if (!esTexto(d.total) || !esMotivo(d.motivo)) return null;
  return {
    total: d.total,
    motivo: d.motivo,
    motivoTexto: esTexto(d.motivoTexto) ? d.motivoTexto : null,
  };
}

function esAprobacion(v: unknown): v is AprobacionEnCaja {
  if (typeof v !== "object" || v === null) return false;
  const a = v as Partial<AprobacionEnCaja>;
  return esTexto(a.skuId) && Number.isInteger(a.cantidad) && esTexto(a.total) && esIds(a.ids);
}

function leerSolicitud(v: unknown): SolicitudEnCaja | null {
  if (typeof v !== "object" || v === null) return null;
  const s = v as Partial<SolicitudEnCaja>;
  if (
    !esIds(s.ids) ||
    !Array.isArray(s.lineas) ||
    !s.lineas.every(esAprobacion) ||
    (s.estado !== "pendiente" && s.estado !== "rechazada" && s.estado !== "vencida")
  ) {
    return null;
  }
  return {
    ids: s.ids,
    lineas: s.lineas,
    venceEn: esTexto(s.venceEn) ? s.venceEn : null,
    estado: s.estado,
    motivo: esTexto(s.motivo) ? s.motivo : null,
  };
}

/** El carrito vive en `sessionStorage` de la pestaña: si la sesión vence, sigue ahí al volver. */
function leerGuardado(clave: string): CarritoGuardado | null {
  try {
    const crudo = sessionStorage.getItem(clave);
    if (!crudo) return null;
    const datos = JSON.parse(crudo) as Record<string, unknown>;
    if (!Array.isArray(datos.lineas) || !esTexto(datos.vendedoraId)) return null;
    const lineas = (datos.lineas as unknown[]).flatMap((v): LineaCarrito[] => {
      if (typeof v !== "object" || v === null) return [];
      const l = v as Partial<Record<keyof LineaCarrito, unknown>>;
      if (
        !esTexto(l.skuId) ||
        !Number.isInteger(l.cantidad) ||
        (l.cantidad as number) < 1 ||
        (l.cantidad as number) > MAX_CANTIDAD ||
        !esTexto(l.nombre)
      ) {
        return [];
      }
      return [
        {
          skuId: l.skuId,
          cantidad: l.cantidad as number,
          nombre: l.nombre,
          descuento: leerDescuentoLinea(l.descuento),
        },
      ];
    });
    return {
      lineas,
      vendedoraId: datos.vendedoraId,
      descuentoTotal: leerDescuentoTotal(datos.descuentoTotal),
      aprobaciones: Array.isArray(datos.aprobaciones)
        ? (datos.aprobaciones as unknown[]).filter(esAprobacion)
        : [],
      solicitud: leerSolicitud(datos.solicitud),
      clienteId: esTexto(datos.clienteId) ? datos.clienteId : null,
      tipoComprobante: datos.tipoComprobante === "01" ? "01" : "03",
      cupon: esTexto(datos.cupon) ? datos.cupon : null,
      canjePuntosId: esTexto(datos.canjePuntosId) ? datos.canjePuntosId : null,
    };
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

/** Si la aprobación (o lo pedido) es para esta línea tal como está ahora. */
function esParaLinea(
  a: { skuId: string; cantidad: number; total: string },
  c: LineaCotizada | undefined,
): boolean {
  return !!c && a.skuId === c.skuId && a.cantidad === c.cantidad && a.total === c.total;
}

function necesitaAprobacion(c: LineaCotizada): boolean {
  return c.bajoCosto || c.aprobacionDescuento !== "ninguna";
}

const conDescuento = (c: LineaCotizada | undefined) =>
  !!c && comparar(monto(c.descuento), monto("0")) > 0;

const sinSuscripcion = () => () => undefined;

interface Props {
  atienden: QuienAtiende[];
  /** Para «+ Bolsa plástica»; sin bolsas en el catálogo, el botón no sale. */
  bolsas: BolsasParaVender;
  usuarioId: string;
  cajaId: string;
  /** El número de una nota de crédito para pagar con ella (viene de la devolución: «B001-15»). */
  notaInicial: string | null;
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
  bolsas,
  usuarioId,
  notaInicial,
  clave,
  inicial,
}: Props & { clave: string; inicial: CarritoGuardado | null }) {
  const router = useRouter();
  const lector = useRef<HTMLInputElement>(null);
  const [lineas, setLineas] = useState<LineaCarrito[]>(inicial?.lineas ?? []);
  const [vendedoraId, setVendedoraId] = useState(() =>
    inicial && atienden.some((a) => a.id === inicial.vendedoraId) ? inicial.vendedoraId : usuarioId,
  );
  const [descuentoTotal, setDescuentoTotal] = useState<DescuentoTotal | null>(
    inicial?.descuentoTotal ?? null,
  );
  const [aprobaciones, setAprobaciones] = useState<AprobacionEnCaja[]>(inicial?.aprobaciones ?? []);
  const [solicitud, setSolicitud] = useState<SolicitudEnCaja | null>(inicial?.solicitud ?? null);
  /** `null` = VARIOS. Sus datos llegan aparte: el carrito de la pestaña guarda solo el id. */
  const [clienteId, setClienteId] = useState<string | null>(inicial?.clienteId ?? null);
  const [cupon, setCupon] = useState<string | null>(inicial?.cupon ?? null);
  const [codigoCupon, setCodigoCupon] = useState("");
  const [errorCupon, setErrorCupon] = useState<string | null>(null);
  const [aplicandoCupon, setAplicandoCupon] = useState(false);
  const [canjePuntosId, setCanjePuntosId] = useState<string | null>(inicial?.canjePuntosId ?? null);
  /** Sube cuando cambia algo fuera del carrito (se inscribió en puntos): se vuelve a cotizar. */
  const [version, setVersion] = useState(0);
  const [datosCliente, setDatosCliente] = useState<ClienteEnCaja | null>(null);
  const [tipoComprobante, setTipoComprobante] = useState<TipoComprobanteVenta>(
    inicial?.tipoComprobante ?? "03",
  );
  /** La nota de crédito con que paga el cliente (se usa entera, sección 6). */
  const [notaCredito, setNotaCredito] = useState<NotaEnCobro | null>(null);
  const [seleccion, setSeleccion] = useState<string | null>(inicial?.lineas.at(-1)?.skuId ?? null);
  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState<SkuParaVender[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  /** Lo que pasó con el carrito (aprobado, descuento quitado…): no es un error. */
  const [nota, setNota] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState<DialogoAbierto | null>(null);
  const pedido = useRef(0);

  /** Lo que se cotiza: las líneas con su descuento, el descuento sobre el total y el cliente. */
  const carrito = useMemo(
    () => ({ lineas, descuentoTotal, clienteId, cupon, canjePuntosId, version }),
    [lineas, descuentoTotal, clienteId, cupon, canjePuntosId, version],
  );
  /** La última cotización y para qué carrito es (si no es el de ahora, se está cotizando). */
  const [resultado, setResultado] = useState<{
    para: typeof carrito;
    cotizacion: Cotizacion | null;
    error: { error: string; skuIds: string[] } | null;
  } | null>(null);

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
    guardar(clave, {
      lineas,
      vendedoraId,
      descuentoTotal,
      aprobaciones,
      solicitud,
      clienteId,
      tipoComprobante,
      cupon,
      canjePuntosId,
    });
  }, [
    clave,
    lineas,
    vendedoraId,
    descuentoTotal,
    aprobaciones,
    solicitud,
    clienteId,
    tipoComprobante,
    cupon,
    canjePuntosId,
  ]);

  // El carrito recuperado de la pestaña trae solo el id del cliente: sus datos se leen de nuevo.
  useEffect(() => {
    if (clienteId === null || datosCliente?.id === clienteId) return;
    // Si mientras tanto se elige otro cliente, esta respuesta ya no vale.
    let vigente = true;
    void accionLeerCliente(clienteId).then((r) => {
      if (!vigente) return;
      if (revisar(r)) {
        setDatosCliente(r.datos);
      } else if (!r.sesionVencida) {
        setClienteId(null);
        setTipoComprobante("03");
        setAviso(`Se volvió a VARIOS: ${r.error}`);
      }
    });
    return () => {
      vigente = false;
    };
  }, [clienteId, datosCliente, revisar]);

  // Cada cambio del carrito se cotiza en el servidor; solo vale la respuesta del último pedido.
  useEffect(() => {
    const numero = ++pedido.current;
    void accionCotizar(datosCotizacion(carrito)).then((r) => {
      if (numero !== pedido.current) return;
      if (revisar(r)) setResultado({ para: carrito, cotizacion: r.datos, error: null });
      else if (!r.sesionVencida) {
        setResultado({
          para: carrito,
          cotizacion: null,
          error: { error: r.error, skuIds: r.skuIds ?? [] },
        });
      }
    });
  }, [carrito, revisar]);

  const cotizando = resultado?.para !== carrito;
  const cotizacion = resultado?.cotizacion ?? null;
  const errorCotizacion = cotizando ? null : (resultado?.error ?? null);
  const cotizadas = useMemo(
    () => new Map((cotizacion?.lineas ?? []).map((l) => [l.skuId, l])),
    [cotizacion],
  );
  const alDia =
    !cotizando &&
    cotizacion !== null &&
    lineas.every((l) => cotizadas.get(l.skuId)?.cantidad === l.cantidad);

  const aprobacionDe = (c: LineaCotizada | undefined) =>
    aprobaciones.find((a) => esParaLinea(a, c));
  const enEspera = (c: LineaCotizada | undefined) =>
    solicitud?.estado === "pendiente" && solicitud.lineas.some((a) => esParaLinea(a, c));

  // Una solicitud al admin vale para las líneas tal como se pidieron: si una cambia, se cancela.
  const solicitudRota =
    alDia &&
    solicitud?.estado === "pendiente" &&
    !solicitud.lineas.every((a) => esParaLinea(a, cotizadas.get(a.skuId)));
  useEffect(() => {
    if (!solicitudRota || !solicitud) return;
    const { ids } = solicitud;
    void accionCancelarSolicitudes(ids).then((r) => {
      if (r.ok || !r.sesionVencida) {
        setSolicitud((s) => (s?.ids === ids ? null : s));
        setNota("Se canceló la solicitud al admin porque cambió el carrito.");
      }
    });
  }, [solicitudRota, solicitud]);

  // Mientras la caja espera al admin, consulta cada pocos segundos (sección 5).
  useEffect(() => {
    if (solicitud?.estado !== "pendiente") return;
    const pedida = solicitud;
    const reloj = setInterval(() => {
      void accionConsultarSolicitudes(pedida.ids).then((r) => {
        if (!revisar(r)) return;
        const estados = r.datos;
        const rechazada = estados.find((e) => e.estado === "rechazada");
        if (estados.length === pedida.ids.length && estados.every((e) => e.estado === "aprobada")) {
          setAprobaciones((actuales) => [
            ...actuales.filter((a) => !pedida.lineas.some((p) => p.skuId === a.skuId)),
            ...pedida.lineas,
          ]);
          setSolicitud((s) => (s?.ids === pedida.ids ? null : s));
          setNota("El admin aprobó: ya se puede cobrar.");
        } else if (rechazada) {
          setSolicitud((s) =>
            s?.ids === pedida.ids ? { ...s, estado: "rechazada", motivo: rechazada.motivo } : s,
          );
        } else if (
          estados.length < pedida.ids.length ||
          estados.some((e) => e.estado === "vencida")
        ) {
          setSolicitud((s) => (s?.ids === pedida.ids ? { ...s, estado: "vencida" } : s));
        }
      });
    }, CONSULTA_MS);
    return () => clearInterval(reloj);
  }, [solicitud, revisar]);

  /** Cambiar los productos o cantidades quita el descuento sobre el total: ya no es el pedido. */
  const cambiarLineas = useCallback(
    (cambio: (actuales: LineaCarrito[]) => LineaCarrito[]) => {
      setLineas(cambio);
      if (descuentoTotal) {
        setDescuentoTotal(null);
        setNota("Se quitó el descuento sobre el total porque cambió el carrito.");
      }
    },
    [descuentoTotal],
  );

  const agregar = useCallback(
    (s: SkuParaVender, serie?: string) => {
      setResultados(null);
      setTexto("");
      if (s.precioBase === null) {
        setAviso(`${nombreSku(s)} no tiene precio en la lista base: no se puede vender.`);
        enfocarLector();
        return;
      }
      const existe = lineas.find((l) => l.skuId === s.skuId);
      if (serie && existe?.series?.includes(serie)) {
        setAviso(`La serie ${serie} ya está en esta venta.`);
        enfocarLector();
        return;
      }
      setAviso(null);
      setNota(null);
      // La serie de una unidad ya sumada (se escaneó el producto y luego su serie) no suma otra.
      if (serie && existe && (existe.series?.length ?? 0) < existe.cantidad) {
        setLineas((actuales) =>
          actuales.map((l) =>
            l.skuId === s.skuId ? { ...l, series: [...(l.series ?? []), serie] } : l,
          ),
        );
        setSeleccion(s.skuId);
        enfocarLector();
        return;
      }
      cambiarLineas((actuales) => {
        if (!actuales.some((l) => l.skuId === s.skuId)) {
          return [
            ...actuales,
            {
              skuId: s.skuId,
              cantidad: 1,
              nombre: nombreSku(s),
              descuento: null,
              ...(s.controlaSerie ? { controlaSerie: true, series: serie ? [serie] : [] } : {}),
            },
          ];
        }
        return actuales.map((l) =>
          l.skuId === s.skuId
            ? {
                ...l,
                cantidad: Math.min(l.cantidad + 1, MAX_CANTIDAD),
                ...(serie ? { series: [...(l.series ?? []), serie] } : {}),
              }
            : l,
        );
      });
      setSeleccion(s.skuId);
      enfocarLector();
    },
    [enfocarLector, cambiarLineas, lineas],
  );

  /** Con un solo tipo de bolsa se agrega directo; con varios, se elige como en la búsqueda. */
  const [primeraBolsa] = bolsas.bolsas;
  function agregarBolsa() {
    if (primeraBolsa && bolsas.bolsas.length === 1) {
      agregar(primeraBolsa);
      return;
    }
    setAviso(null);
    setResultados(bolsas.bolsas);
  }

  /**
   * Busca la nota de crédito y la deja para el cobro (sección 6). Devuelve el error si no se
   * puede usar; `null` si quedó puesta (o si venció la sesión).
   */
  const ponerNota = useCallback(
    async (leido: { serie: string; correlativo: number }): Promise<string | null> => {
      const r = await accionConsultarNota(leido);
      if (!revisar(r)) return r.sesionVencida ? null : r.error;
      setNotaCredito({ consultada: r.datos, vistaEn: new Date() });
      setNota(`Paga con la nota ${r.datos.numero}: agrega lo que lleva el cliente.`);
      return null;
    },
    [revisar],
  );

  // Desde la devolución («Usar el saldo en una venta»): la nota llega en la dirección.
  useEffect(() => {
    if (!notaInicial) return;
    const leido = leerNumeroComprobante(notaInicial);
    router.replace(RUTA);
    if (!leido) return;
    void accionConsultarNota(leido).then((r) => {
      if (!revisar(r)) {
        if (!r.sesionVencida) setAviso(r.error);
        return;
      }
      setNotaCredito({ consultada: r.datos, vistaEn: new Date() });
      setNota(`Paga con la nota ${r.datos.numero}: agrega lo que lleva el cliente.`);
    });
  }, [notaInicial, revisar, router]);

  async function buscar() {
    const t = texto.trim();
    if (t.length < 2 || buscando) return;
    setBuscando(true);
    // Un número con forma de comprobante («B001-15»), escrito o escaneado de la nota impresa, es
    // la nota de crédito con que paga el cliente (punto 44). Si no hay nota con ese número, se
    // busca como producto.
    const leido = leerNumeroComprobante(t);
    let errorNota: string | null = null;
    if (leido) {
      errorNota = await ponerNota(leido);
      if (errorNota === null) {
        setBuscando(false);
        setTexto("");
        setAviso(null);
        setResultados(null);
        enfocarLector();
        return;
      }
    }
    const r = await accionBuscarParaVender(t);
    setBuscando(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setAviso(r.error);
      return;
    }
    const [unico] = r.datos.resultados;
    if (r.datos.porCodigo && unico) {
      agregar(unico, r.datos.serie);
      return;
    }
    if (r.datos.resultados.length === 0) {
      setAviso(errorNota ?? `No hay productos para «${t}».`);
      setResultados(null);
      return;
    }
    setAviso(null);
    setResultados(r.datos.resultados);
  }

  const quitar = useCallback(
    (skuId: string) => {
      const quedan = lineas.filter((l) => l.skuId !== skuId);
      cambiarLineas(() => quedan);
      setSeleccion(quedan.at(-1)?.skuId ?? null);
      enfocarLector();
    },
    [lineas, enfocarLector, cambiarLineas],
  );

  function cambiarCantidad(skuId: string, cantidad: number) {
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) return;
    if (lineas.find((l) => l.skuId === skuId)?.cantidad === cantidad) return;
    // Con menos unidades sobran series: se quitan las últimas escaneadas.
    cambiarLineas((actuales) =>
      actuales.map((l) =>
        l.skuId === skuId
          ? { ...l, cantidad, ...(l.series ? { series: l.series.slice(0, cantidad) } : {}) }
          : l,
      ),
    );
  }

  /** Suelta en el servidor el canje reservado de este carrito, si hay (no espera la respuesta). */
  function soltarCanje() {
    if (canjePuntosId !== null) void accionLiberarCanje(canjePuntosId);
    setCanjePuntosId(null);
  }

  function cancelarVenta() {
    if (lineas.length === 0) return;
    if (!window.confirm("¿Cancelar la venta? Se vacía el carrito.")) return;
    // Las solicitudes sin respuesta quedan vencidas (sección 5).
    if (solicitud?.estado === "pendiente") void accionCancelarSolicitudes(solicitud.ids);
    setLineas([]);
    setDescuentoTotal(null);
    setAprobaciones([]);
    setSolicitud(null);
    setClienteId(null);
    setDatosCliente(null);
    setTipoComprobante("03");
    setCupon(null);
    setCodigoCupon("");
    setErrorCupon(null);
    soltarCanje();
    setNotaCredito(null);
    setSeleccion(null);
    setAviso(null);
    setNota(null);
    enfocarLector();
  }

  /**
   * Cambiar el cliente recotiza (su lista puede cambiar el precio) y las aprobaciones dejan de
   * valer (sección 5): se piden de nuevo. Con RUC, el comprobante pasa a factura (punto 37).
   */
  function elegirCliente(c: ClienteEnCaja | null) {
    const nuevoId = c?.id ?? null;
    // Los puntos reservados son del cliente anterior: se sueltan.
    if (nuevoId !== clienteId) soltarCanje();
    if (nuevoId !== clienteId && (aprobaciones.length > 0 || solicitud)) {
      if (solicitud?.estado === "pendiente") void accionCancelarSolicitudes(solicitud.ids);
      setAprobaciones([]);
      setSolicitud(null);
      setNota("Cambió el cliente: las aprobaciones se piden de nuevo.");
    }
    setClienteId(nuevoId);
    setDatosCliente(c);
    setTipoComprobante(c?.tipoDocumento === "6" ? "01" : "03");
    cerrarDialogo();
  }

  const problemaDe = (c: LineaCotizada | undefined): string | null => {
    if (!c) return null;
    if (c.stock < c.cantidad) return `Stock insuficiente: hay ${String(c.stock)}`;
    if (!necesitaAprobacion(c) || aprobacionDe(c)) return null;
    if (enEspera(c)) return "Esperando aprobación de admin";
    return textoAprobacion(c);
  };
  const hayProblemas = lineas.some((l) => problemaDe(cotizadas.get(l.skuId)) !== null);

  // El cliente sirve para el comprobante (boleta desde S/ 700, factura con RUC y dirección):
  // la misma regla de `core` que vuelve a revisar la venta.
  const clienteVenta: ClienteDeVenta | null = clienteId === null ? VARIOS : datosCliente;
  let problemaComprobante: string | null = null;
  if (cotizacion && clienteVenta && lineas.length > 0) {
    try {
      validarClienteComprobante({
        tipo: tipoComprobante,
        total: cotizacion.total,
        cliente: clienteVenta,
      });
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      problemaComprobante = error.message;
    }
  }
  const carritoListo = lineas.length > 0 && alDia && !errorCotizacion && !hayProblemas;
  const puedeCobrar = carritoListo && clienteVenta !== null && problemaComprobante === null;
  const unidades = lineas.reduce((suma, l) => suma + l.cantidad, 0);

  /** Las líneas que esperan que alguien las apruebe (todas van juntas, punto 32). */
  const porAprobar: LineaPorAprobar[] = alDia
    ? lineas.flatMap((l) => {
        const c = cotizadas.get(l.skuId);
        if (!c || !necesitaAprobacion(c) || aprobacionDe(c) || enEspera(c)) return [];
        const motivo = conDescuento(c) ? (descuentoTotal ?? l.descuento) : null;
        return [
          {
            skuId: c.skuId,
            cantidad: c.cantidad,
            total: c.total,
            clienteId,
            motivo: motivo?.motivo ?? null,
            motivoTexto: motivo?.motivoTexto ?? null,
            descripcion: c.descripcion,
            razon: textoAprobacion(c) ?? "",
            soloAdmin: c.bajoCosto || c.aprobacionDescuento === "admin",
          },
        ];
      })
    : [];
  const esperando = solicitud?.estado === "pendiente";
  const puedePedir = porAprobar.length > 0 && !esperando;

  const abrirDescuento = useCallback(
    (skuId: string | null) => {
      if (!skuId || descuentoTotal) return;
      // Una línea con el descuento del cupón no lleva además uno manual (cupones.md P9).
      if (cotizadas.get(skuId)?.conCupon) {
        setAviso("Esta línea ya tiene el descuento del cupón");
        return;
      }
      if (cotizadas.get(skuId)?.esBolsa) {
        setAviso("La bolsa plástica no lleva descuento.");
        return;
      }
      setDialogo({ tipo: "descuento", skuId });
    },
    [descuentoTotal, cotizadas],
  );

  /** Aplica el cupón solo si la cotización con él sale bien; si no, muestra el error de `core`. */
  async function aplicarCupon() {
    const codigo = codigoCupon.trim();
    if (codigo === "" || lineas.length === 0) return;
    setAplicandoCupon(true);
    setErrorCupon(null);
    const r = await accionCotizar(datosCotizacion({ ...carrito, cupon: codigo }));
    setAplicandoCupon(false);
    if (!revisar(r)) {
      if (!r.sesionVencida) setErrorCupon(r.error);
      return;
    }
    setCupon(codigo.toUpperCase());
    setCodigoCupon("");
    enfocarLector();
  }

  function quitarCupon() {
    setCupon(null);
    setErrorCupon(null);
    enfocarLector();
  }

  // Atajos de la caja (sección 12 y punto 35): F2 cliente, F3 descuento de la línea, F4 cobra,
  // F6 descuento sobre el total; Esc quita la línea elegida.
  // Si solo falta el cliente (boleta desde S/ 700, factura), F4 abre el cliente y dice por qué.
  // Un F4 apenas se escanea llega antes que la cotización: queda pedido y el cobro se abre
  // cuando llega (si entonces se puede cobrar), en lugar de perderse.
  // También mientras el lector todavía busca el código que se acaba de escanear.
  const esperandoDatos =
    buscando || (lineas.length > 0 && (cotizando || (clienteId !== null && datosCliente === null)));
  const [cobroPedido, setCobroPedido] = useState(false);
  const abrirCobro = useCallback(() => {
    if (esperandoDatos) setCobroPedido(true);
    else if (puedeCobrar) setDialogo({ tipo: "cobro" });
    else if (carritoListo && problemaComprobante) {
      setDialogo({ tipo: "cliente", motivo: problemaComprobante });
    }
  }, [esperandoDatos, puedeCobrar, carritoListo, problemaComprobante]);
  // Llegó la cotización con un F4 pedido: se resuelve en este mismo render (el patrón de React
  // para ajustar el estado cuando cambian los datos, sin un efecto). Si mientras tanto se abrió
  // otro diálogo, el pedido se descarta.
  if (cobroPedido && !esperandoDatos) {
    setCobroPedido(false);
    if (!dialogo && puedeCobrar) setDialogo({ tipo: "cobro" });
    else if (!dialogo && carritoListo && problemaComprobante) {
      setDialogo({ tipo: "cliente", motivo: problemaComprobante });
    }
  }
  // El atajo lee el estado del último render que llegó a la pantalla: un F3 justo después de
  // escanear ya ve la línea marcada, aunque el efecto todavía no haya corrido.
  const alPresionar = useEffectEvent((e: globalThis.KeyboardEvent) => {
    if (dialogo) return;
    if (e.key === "F2") {
      e.preventDefault();
      setDialogo({ tipo: "cliente", motivo: null });
    } else if (e.key === "F4") {
      e.preventDefault();
      abrirCobro();
    } else if (e.key === "F3") {
      e.preventDefault();
      abrirDescuento(seleccion);
    } else if (e.key === "F6") {
      e.preventDefault();
      // El cupón y un descuento manual no se juntan en la misma línea (cupones.md P9).
      if (cupon) setErrorCupon(AVISO_CUPON_Y_TOTAL);
      else if (lineas.length > 0) setDialogo({ tipo: "descuento_total" });
    } else if (e.key === "Escape") {
      if (resultados) {
        setResultados(null);
      } else if (texto === "" && seleccion) {
        quitar(seleccion);
      }
    }
  });
  useEffect(() => {
    const escuchar = (e: globalThis.KeyboardEvent) => {
      alPresionar(e);
    };
    window.addEventListener("keydown", escuchar);
    return () => window.removeEventListener("keydown", escuchar);
  }, []);

  function cerrarDialogo() {
    setDialogo(null);
    enfocarLector();
  }

  function alAprobar(r: AprobacionesPedidas, pedidas: LineaPorAprobar[]) {
    const nuevas = r.lineas.flatMap((l) => {
      const p = pedidas.find((x) => x.skuId === l.skuId);
      return p
        ? [{ skuId: l.skuId, cantidad: p.cantidad, total: l.total, ids: l.aprobacionIds }]
        : [];
    });
    setAprobaciones((actuales) => [
      ...actuales.filter((a) => !nuevas.some((n) => n.skuId === a.skuId)),
      ...nuevas,
    ]);
    setNota("Aprobado: ya se puede cobrar.");
    cerrarDialogo();
  }

  function alSolicitar(r: AprobacionesPedidas, pedidas: LineaPorAprobar[]) {
    setSolicitud({
      ids: r.aprobacionIds,
      lineas: r.lineas.flatMap((l) => {
        const p = pedidas.find((x) => x.skuId === l.skuId);
        return p
          ? [{ skuId: l.skuId, cantidad: p.cantidad, total: l.total, ids: l.aprobacionIds }]
          : [];
      }),
      venceEn: new Date(Date.now() + VIGENCIA_MS).toISOString(),
      estado: "pendiente",
      motivo: null,
    });
    setAviso(null);
    cerrarDialogo();
  }

  function cancelarSolicitud() {
    if (!solicitud) return;
    const { ids } = solicitud;
    void accionCancelarSolicitudes(ids).then((r) => {
      if (revisar(r)) setSolicitud((s) => (s?.ids === ids ? null : s));
    });
  }

  async function cobrar(
    pagos: PagoDigitado[],
    correo: CorreoEnCobro | null,
    guardarCorreoEnFicha: boolean,
  ): Promise<string | null> {
    const r = await accionCobrar({
      clienteId,
      tipoComprobante,
      vendedoraId: vendedoraId === usuarioId ? null : vendedoraId,
      lineas: lineas.map((l) => ({
        skuId: l.skuId,
        cantidad: l.cantidad,
        ...(l.descuento && !descuentoTotal
          ? {
              descuento: { tipo: l.descuento.tipo, valor: l.descuento.valor },
              motivo: l.descuento.motivo,
              motivoTexto: l.descuento.motivoTexto,
            }
          : {}),
        aprobacionIds: aprobacionDe(cotizadas.get(l.skuId))?.ids ?? [],
        ...(l.controlaSerie ? { series: l.series ?? [] } : {}),
      })),
      descuentoTotal,
      cupon,
      canjePuntosId,
      pagos: pagos.map((p) => ({
        medio: p.medio,
        monto: p.monto,
        numeroOperacion: p.numeroOperacion || null,
        notaCreditoId: p.notaCreditoId ?? null,
      })),
      correo,
    });
    if (!revisar(r)) {
      if (r.sesionVencida) return null;
      // Algo cambió desde la cotización (otra caja vendió el último, por ejemplo): se recotiza.
      setLineas((actuales) => [...actuales]);
      return r.error;
    }
    // La venta ya vale: si la cliente pidió guardar su correo en la ficha y no se pudo, no se
    // deshace nada (el correo del comprobante ya viajó con la venta).
    if (guardarCorreoEnFicha && correo && clienteId !== null) {
      await accionGuardarCorreoEnFicha(clienteId, correo.email);
    }
    guardar(clave, null);
    // Carga completa, no navegación del cliente: los estilos del ticket van en un <style> con el
    // nonce de la CSP de su propia página, y la CSP de esta página lo bloquearía.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a propósito.
    window.location.assign(`/hojas/ticket/${r.datos.ventaId}?imprimir=1`);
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

  const sinDescuento =
    cotizacion && cotizacion.lineas.length > 0
      ? aTexto(
          sumar(...cotizacion.lineas.flatMap((l) => [monto(l.bruto), monto(l.impuestoBolsas)])),
        )
      : null;
  const hayDescuento = cotizacion !== null && comparar(monto(cotizacion.descuento), monto("0")) > 0;
  const lineaDialogo =
    dialogo?.tipo === "descuento" ? lineas.find((l) => l.skuId === dialogo.skuId) : undefined;

  return (
    <div className="grid gap-4 max-lg:pb-24 lg:grid-cols-[1fr_22rem]">
      <section className="flex flex-col rounded-xl border bg-card lg:min-h-[70dvh]">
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
          {primeraBolsa && bolsas.icbper && (
            // La vendedora pregunta antes: nunca se agrega sola (bolsas.md, regla 2).
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button type="button" variant="outline" onClick={agregarBolsa}>
                + Bolsa plástica
              </Button>
              <span className="text-xs text-muted-foreground">
                {bolsas.bolsas.length === 1 && primeraBolsa.precioBase
                  ? `${formatoSoles(primeraBolsa.precioBase)} más ${formatoSoles(bolsas.icbper)} de impuesto por bolsa`
                  : `Más ${formatoSoles(bolsas.icbper)} de impuesto por bolsa`}
              </span>
            </div>
          )}
          {aviso && (
            <p
              role="alert"
              data-testid="aviso"
              className="mt-2 text-sm font-semibold text-destructive"
            >
              {aviso}
            </p>
          )}
          {nota && (
            <p
              role="status"
              data-testid="nota"
              className="mt-2 text-sm font-semibold text-aspire-indigo"
            >
              {nota}
            </p>
          )}
          {resultados && (
            // Agrupados por producto: se elige la talla y el color con un botón que dice su stock
            // (revisión de diseño 2026-12-18, D4). El lector sigue agregando directo por código.
            <ul
              className="mt-3 max-h-[60dvh] divide-y overflow-y-auto rounded-md border md:max-h-80"
              data-testid="resultados"
            >
              {agruparResultados(resultados).map((g) => (
                <li key={g.producto} className="space-y-2 px-3 py-3">
                  <p className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-semibold">{g.producto}</span>
                    {g.precioUnico !== undefined && (
                      <span className="shrink-0 font-semibold">
                        {g.precioUnico ? formatoSoles(g.precioUnico) : "Sin precio"}
                      </span>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {g.skus.map((s) => (
                      <button
                        key={s.skuId}
                        type="button"
                        onClick={() => agregar(s)}
                        aria-label={`Agregar ${nombreSku(s)} (${s.codigoSku}), stock ${String(s.stock)}`}
                        className={cn(
                          "min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm hover:border-aspire-azul hover:bg-secondary focus-visible:border-aspire-azul focus-visible:bg-secondary focus-visible:outline-none",
                          s.stock <= 0 && "border-dashed text-muted-foreground",
                        )}
                        data-testid={`resultado-${s.codigoSku}`}
                      >
                        <span className="font-semibold">
                          {[s.talla, s.color].filter(Boolean).join(" · ") || s.codigoSku}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {s.stock > 0 ? `Stock ${String(s.stock)}` : "Sin stock"}
                          {g.precioUnico === undefined &&
                            ` · ${s.precioBase ? formatoSoles(s.precioBase) : "Sin precio"}`}
                        </span>
                      </button>
                    ))}
                  </div>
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
            // En celular cada línea es una tarjeta (la misma tabla, con la grilla de CSS): producto y
            // quitar arriba, cantidad y total al medio, precio y descuento abajo (diseño D4).
            <table className="w-full text-sm max-md:block">
              <thead className="border-b bg-secondary/50 text-left text-xs uppercase text-muted-foreground max-md:hidden">
                <tr>
                  <th className="px-4 py-2 font-semibold">Producto</th>
                  <th className="w-28 px-2 py-2 font-semibold">Cantidad</th>
                  <th className="px-2 py-2 text-right font-semibold">Precio</th>
                  <th className="px-2 py-2 text-right font-semibold">Descuento</th>
                  <th className="px-2 py-2 text-right font-semibold">Total</th>
                  <th className="w-10 px-2 py-2">
                    <span className="sr-only">Quitar</span>
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block">
                {lineas.map((l) => {
                  const c = cotizadas.get(l.skuId);
                  const problema = problemaDe(c);
                  const aprobada = c && necesitaAprobacion(c) && aprobacionDe(c);
                  const conError = errorCotizacion?.skuIds.includes(l.skuId) ?? false;
                  const motivo = descuentoTotal?.motivo ?? l.descuento?.motivo;
                  return (
                    <tr
                      key={l.skuId}
                      onClick={() => setSeleccion(l.skuId)}
                      className={cn(
                        "border-b align-top max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3",
                        seleccion === l.skuId && "bg-aspire-lavanda",
                        (problema || conError) && "bg-red-50",
                      )}
                      data-testid={`linea-${c?.codigoSku ?? l.skuId}`}
                      aria-selected={seleccion === l.skuId}
                    >
                      <td className="px-4 py-3 max-md:col-start-1 max-md:row-start-1 max-md:p-0">
                        <p className="font-semibold">{c?.descripcion ?? l.nombre}</p>
                        <p className="text-xs text-muted-foreground">
                          {c?.codigoSku}
                          {c && ` · stock ${String(c.stock)}`}
                        </p>
                        {l.controlaSerie && (
                          <div className="mt-2" onClick={(e) => e.stopPropagation()}>
                            <CampoSeries
                              etiqueta={`Series de ${c?.codigoSku ?? l.nombre}`}
                              series={l.series ?? []}
                              esperadas={l.cantidad}
                              alCambiar={(series) =>
                                setLineas((actuales) =>
                                  actuales.map((x) => (x.skuId === l.skuId ? { ...x, series } : x)),
                                )
                              }
                            />
                          </div>
                        )}
                        {problema && (
                          <p
                            className="mt-1 text-xs font-semibold text-destructive"
                            data-testid="problema"
                          >
                            {problema}
                          </p>
                        )}
                        {c?.avisoCupon && (
                          <p
                            className="mt-1 text-xs font-semibold text-muted-foreground"
                            data-testid="aviso-cupon"
                          >
                            {c.avisoCupon}
                          </p>
                        )}
                        {aprobada && (
                          <p
                            className="mt-1 text-xs font-semibold text-emerald-700"
                            data-testid="aprobada"
                          >
                            Aprobado
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2 max-md:col-start-1 max-md:row-start-2 max-md:w-28 max-md:p-0">
                        <CampoCantidad
                          key={l.cantidad}
                          cantidad={l.cantidad}
                          etiqueta={`Cantidad de ${c?.descripcion ?? l.nombre}`}
                          onCambiar={(n) => cambiarCantidad(l.skuId, n)}
                          onListo={enfocarLector}
                        />
                      </td>
                      <td className="px-2 py-3 text-right whitespace-nowrap max-md:col-start-1 max-md:row-start-3 max-md:p-0 max-md:text-left max-md:text-xs max-md:text-muted-foreground">
                        {c ? formatoSoles(c.precioUnitario) : "…"}
                        <span className="md:hidden"> c/u</span>
                        {c?.esBolsa && (
                          <span
                            className="block text-xs text-muted-foreground"
                            data-testid="icbper-linea"
                          >
                            + ICBPER {formatoSoles(c.impuestoBolsas)}
                          </span>
                        )}
                        {c?.origenPrecio === "escala" && (
                          <span className="block text-xs text-aspire-indigo" data-testid="escala">
                            Por volumen (antes {formatoSoles(c.precioLista)})
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap max-md:col-start-2 max-md:row-start-3 max-md:p-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSeleccion(l.skuId);
                            abrirDescuento(l.skuId);
                          }}
                          disabled={!!descuentoTotal || !!c?.conCupon || !!c?.esBolsa}
                          title={
                            descuentoTotal
                              ? "Hay un descuento sobre el total: quítalo para descontar por línea."
                              : c?.conCupon
                                ? "Esta línea ya tiene el descuento del cupón"
                                : c?.esBolsa
                                  ? "La bolsa plástica no lleva descuento"
                                  : "Descuento de la línea (F3)"
                          }
                          className="rounded px-2 py-1 text-right hover:bg-secondary disabled:cursor-default disabled:hover:bg-transparent"
                          data-testid="descuento-linea"
                        >
                          {conDescuento(c) && c ? (
                            <>
                              <span className="font-semibold">−{formatoSoles(c.descuento)}</span>
                              <span className="block text-xs text-muted-foreground">
                                {c.porcentajeDescuento} %
                                {c.conCupon
                                  ? ` · Cupón ${cotizacion?.cupon?.codigo ?? ""}`
                                  : motivo && ` · ${NOMBRE_MOTIVO_DESCUENTO[motivo]}`}
                              </span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">
                              {descuentoTotal || c?.esBolsa ? "—" : "+ Descuento"}
                            </span>
                          )}
                        </button>
                      </td>
                      <td
                        className="px-2 py-3 text-right font-semibold whitespace-nowrap max-md:col-start-2 max-md:row-start-2 max-md:p-0 max-md:text-base"
                        data-testid="total-linea"
                      >
                        {c ? formatoSoles(c.total) : "…"}
                      </td>
                      <td className="px-2 py-2 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end max-md:p-0">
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
        {/* Los atajos son de teclado: en celular no se muestran. */}
        <p className="border-t px-4 py-2 text-xs text-muted-foreground max-md:hidden">
          <kbd className="font-semibold">F2</kbd> cliente · <kbd className="font-semibold">F3</kbd>{" "}
          descuento de la línea · <kbd className="font-semibold">F4</kbd> cobrar ·{" "}
          <kbd className="font-semibold">F6</kbd> descuento al total ·{" "}
          <kbd className="font-semibold">Esc</kbd> quitar la línea marcada · escanear de nuevo suma
          una unidad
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
          <div className="space-y-2 border-t pt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Cliente</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDialogo({ tipo: "cliente", motivo: null })}
                data-testid="boton-cliente"
              >
                {clienteId ? "Cambiar (F2)" : "Elegir (F2)"}
              </Button>
            </div>
            <div className="text-sm" data-testid="cliente-venta">
              {clienteId === null ? (
                <p className="text-muted-foreground">VARIOS</p>
              ) : datosCliente ? (
                <>
                  <p className="font-semibold">{datosCliente.nombre}</p>
                  <p className="text-xs text-muted-foreground">{documentoDe(datosCliente)}</p>
                  <CrmCliente clienteId={datosCliente.id} />
                  {cotizacion && (
                    <PuntosCliente
                      key={datosCliente.id}
                      clienteId={datosCliente.id}
                      puntos={cotizacion.puntos}
                      canje={cotizacion.canjePuntos}
                      avisoCanje={cotizacion.avisoCanje}
                      carrito={datosCotizacion({ ...carrito, canjePuntosId: null })}
                      revisar={revisar}
                      onCanje={setCanjePuntosId}
                      onCambio={() => setVersion((v) => v + 1)}
                    />
                  )}
                  {datosCliente.listaNombre && (
                    <p
                      className="text-xs font-semibold text-aspire-indigo"
                      data-testid="cliente-lista"
                    >
                      Lista de precios: {datosCliente.listaNombre}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">Cargando el cliente…</p>
              )}
            </div>
            <div className="flex gap-2" role="radiogroup" aria-label="Comprobante">
              {(["03", "01"] as const).map((t) => {
                const sinRuc = t === "01" && datosCliente?.tipoDocumento !== "6";
                return (
                  <Button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={tipoComprobante === t}
                    variant={tipoComprobante === t ? "default" : "outline"}
                    size="sm"
                    className="flex-1"
                    disabled={sinRuc}
                    title={sinRuc ? "La factura necesita un cliente con RUC (F2)." : undefined}
                    onClick={() => {
                      setTipoComprobante(t);
                      enfocarLector();
                    }}
                    data-testid={`comprobante-${t}`}
                  >
                    {NOMBRE_TIPO_COMPROBANTE[t]}
                  </Button>
                );
              })}
            </div>
            {problemaComprobante && (
              <p
                role="alert"
                className="text-sm font-semibold text-destructive"
                data-testid="problema-comprobante"
              >
                {problemaComprobante}
              </p>
            )}
          </div>
          <dl className="space-y-1 border-t pt-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Unidades</dt>
              <dd data-testid="unidades">{unidades}</dd>
            </div>
            {hayDescuento && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Descuento</dt>
                <dd data-testid="descuento-venta">−{formatoSoles(cotizacion.descuento)}</dd>
              </div>
            )}
            {cotizacion?.cupon && (
              <div className="flex justify-between">
                <dt className="pl-3 text-muted-foreground">
                  de ello, cupón {cotizacion.cupon.codigo}
                </dt>
                <dd data-testid="descuento-cupon">−{formatoSoles(cotizacion.cupon.descuento)}</dd>
              </div>
            )}
            {cotizacion?.canjePuntos && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">
                  Canje de puntos ({cotizacion.canjePuntos.puntos})
                </dt>
                <dd data-testid="descuento-puntos">
                  −{formatoSoles(cotizacion.canjePuntos.monto)}
                </dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Op. gravada</dt>
              <dd>{cotizacion ? formatoSoles(cotizacion.baseImponible) : "—"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">IGV 18 %</dt>
              <dd>{cotizacion ? formatoSoles(cotizacion.igv) : "—"}</dd>
            </div>
            {cotizacion && comparar(monto(cotizacion.impuestoBolsas), monto("0")) > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">ICBPER (bolsas plásticas)</dt>
                <dd data-testid="icbper-venta">{formatoSoles(cotizacion.impuestoBolsas)}</dd>
              </div>
            )}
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

          <div className="space-y-2 border-t pt-4">
            <label htmlFor="cupon" className="block text-sm font-semibold">
              Cupón
            </label>
            {cupon ? (
              <div
                className="flex items-center justify-between gap-2 rounded-lg bg-aspire-lavanda px-3 py-2 text-sm"
                data-testid="cupon-activo"
              >
                <span className="font-semibold">{cupon}</span>
                <Button type="button" variant="outline" size="sm" onClick={quitarCupon}>
                  Quitar
                </Button>
              </div>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void aplicarCupon();
                }}
              >
                <Input
                  id="cupon"
                  autoComplete="off"
                  value={codigoCupon}
                  onChange={(e) => {
                    setCodigoCupon(e.target.value);
                    setErrorCupon(null);
                  }}
                  placeholder="Código"
                  className="uppercase"
                  maxLength={60}
                  data-testid="cupon-codigo"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={aplicandoCupon || lineas.length === 0 || codigoCupon.trim() === ""}
                >
                  Aplicar
                </Button>
              </form>
            )}
            {errorCupon && (
              <p
                role="alert"
                className="text-sm font-semibold text-destructive"
                data-testid="error-cupon"
              >
                {errorCupon}
              </p>
            )}
          </div>

          {descuentoTotal ? (
            <div
              className="flex items-center justify-between gap-2 rounded-lg bg-secondary px-3 py-2 text-sm"
              data-testid="descuento-total-activo"
            >
              <span>
                Total pedido {formatoSoles(descuentoTotal.total)}
                <span className="block text-xs text-muted-foreground">
                  {NOMBRE_MOTIVO_DESCUENTO[descuentoTotal.motivo]}
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDialogo({ tipo: "descuento_total" })}
              >
                Cambiar
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={lineas.length === 0 || cupon !== null}
              title={cupon ? AVISO_CUPON_Y_TOTAL : undefined}
              onClick={() => setDialogo({ tipo: "descuento_total" })}
            >
              Descuento al total (F6)
            </Button>
          )}

          {solicitud && (
            <EsperaAprobacion
              solicitud={solicitud}
              onCancelar={cancelarSolicitud}
              onEntendido={() => setSolicitud(null)}
            />
          )}
          {puedePedir && (
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              onClick={() => setDialogo({ tipo: "aprobacion" })}
              data-testid="pedir-aprobacion"
            >
              Pedir aprobación ({porAprobar.length} {porAprobar.length === 1 ? "línea" : "líneas"})
            </Button>
          )}

          {errorCotizacion && (
            <p
              role="alert"
              className="text-sm font-semibold text-destructive"
              data-testid="error-cotizacion"
            >
              {errorCotizacion.error}
            </p>
          )}
          {notaCredito && (
            <div
              className="flex items-center justify-between gap-2 rounded-lg bg-secondary px-3 py-2 text-sm"
              data-testid="nota-credito-activa"
            >
              <span>
                Paga con la nota {notaCredito.consultada.numero}
                <span className="block text-xs text-muted-foreground">
                  Saldo {formatoSoles(notaCredito.consultada.total)}, se usa entero
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setNotaCredito(null)}
              >
                Quitar
              </Button>
            </div>
          )}
          <Button
            type="button"
            className="h-14 w-full text-lg"
            disabled={
              !puedeCobrar &&
              !(carritoListo && problemaComprobante) &&
              !(esperandoDatos && lineas.length > 0)
            }
            onClick={abrirCobro}
          >
            {cobroPedido ? "Calculando…" : "Cobrar (F4)"}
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

      {/*
        Celular y tablet en vertical: el total y «Cobrar» quedan fijos abajo, a mano, sin bajar
        hasta el final (diseño D4). En pantallas grandes ya están a la vista en la columna derecha.
      */}
      {lineas.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex items-center gap-3 border-t bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(20,21,63,0.08)] lg:hidden">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">
              Total · {unidades} {unidades === 1 ? "unidad" : "unidades"}
            </p>
            <p className="font-display text-2xl font-bold text-aspire-azul">
              {cotizacion ? formatoSoles(cotizacion.total) : "—"}
            </p>
          </div>
          <Button
            type="button"
            className="h-12 px-6 text-base"
            disabled={
              !puedeCobrar &&
              !(carritoListo && problemaComprobante) &&
              !(esperandoDatos && lineas.length > 0)
            }
            onClick={abrirCobro}
          >
            {cobroPedido ? "Calculando…" : "Cobrar"}
          </Button>
        </div>
      )}

      {dialogo?.tipo === "cobro" && cotizacion && (
        <Cobro
          total={cotizacion.total}
          nota={notaCredito}
          revisar={revisar}
          onNota={setNotaCredito}
          onCobrar={cobrar}
          clienteConFicha={clienteId !== null}
          onCerrar={cerrarDialogo}
        />
      )}
      {dialogo?.tipo === "cliente" && (
        <DialogoCliente
          actual={datosCliente}
          motivo={dialogo.motivo}
          revisar={revisar}
          onElegir={elegirCliente}
          onCerrar={cerrarDialogo}
        />
      )}
      {lineaDialogo && (
        <DialogoDescuentoLinea
          skuId={lineaDialogo.skuId}
          cantidad={lineaDialogo.cantidad}
          nombre={cotizadas.get(lineaDialogo.skuId)?.descripcion ?? lineaDialogo.nombre}
          clienteId={clienteId}
          actual={lineaDialogo.descuento}
          revisar={revisar}
          onAplicar={(d) => {
            setLineas((actuales) =>
              actuales.map((x) => (x.skuId === lineaDialogo.skuId ? { ...x, descuento: d } : x)),
            );
            cerrarDialogo();
          }}
          onCerrar={cerrarDialogo}
        />
      )}
      {dialogo?.tipo === "descuento_total" && (
        <DialogoDescuentoTotal
          lineas={lineas.map(({ skuId, cantidad, nombre }) => ({ skuId, cantidad, nombre }))}
          sinDescuento={sinDescuento}
          clienteId={clienteId}
          actual={descuentoTotal}
          revisar={revisar}
          onAplicar={(d) => {
            setDescuentoTotal(d);
            if (d) {
              // Reemplaza los descuentos por línea (sección 5).
              setLineas((actuales) => actuales.map((x) => ({ ...x, descuento: null })));
            }
            cerrarDialogo();
          }}
          onCerrar={cerrarDialogo}
        />
      )}
      {dialogo?.tipo === "aprobacion" && porAprobar.length > 0 && (
        <DialogoAprobacion
          lineas={porAprobar}
          revisar={revisar}
          onAprobado={(r) => alAprobar(r, porAprobar)}
          onSolicitado={(r) => alSolicitar(r, porAprobar)}
          onCerrar={cerrarDialogo}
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
