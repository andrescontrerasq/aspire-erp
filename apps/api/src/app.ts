// API de la tienda (docs/modulos/tienda.md, secciones 5 y 11; entrega W1c3). Delgada: autentica,
// limita, valida con Zod y llama a `core/tienda`; no tiene reglas propias. Las respuestas se arman
// con los esquemas estrictos de `@aspire/contratos`, nunca con filas de la base (sección 7).
import {
  ClaveIdempotencia,
  errorApi,
  NumeroPedidoWeb,
  paginaInstantanea as esquemaPagina,
  respuestaCancelacion,
  respuestaConfirmarPago,
  respuestaEstadoPedido,
  respuestaFormularioPago,
  respuestaPedidoCreado,
  solicitudCancelacion,
  solicitudConfirmarPago,
  solicitudPedido,
  respuestaCotizacionEnvio,
  respuestaDisponibilidad,
  respuestaLocales,
  respuestaReconciliacion,
  solicitudCotizacionEnvio,
  solicitudDisponibilidad,
  solicitudReconciliacion,
  respuestaComprasCliente,
  respuestaConfirmarVerificacion,
  respuestaDesvinculo,
  respuestaVerificacion,
  solicitudConfirmarVerificacion,
  solicitudVerificacion,
  consultaQuitarCanjePuntos,
  ERRORES_PUNTOS,
  respuestaCanjePuntos,
  respuestaConfirmarCanjePuntos,
  respuestaInscripcionPuntos,
  respuestaPuntosCliente,
  respuestaQuitarCanjePuntos,
  solicitudCanjePuntos,
  solicitudConfirmarCanjePuntos,
  solicitudInscripcionPuntos,
} from "@aspire/contratos";
import {
  autenticarTokenServicio,
  cancelarPedidoWeb,
  consultarDisponibilidad,
  aCentimos,
  crearPedidoWeb,
  cotizarEnvioActual,
  estadoPedidoWeb,
  pedidoParaPago,
  registrarAvisoPasarela,
  esErrorDeNegocio,
  fotoParaTienda,
  LIMITE_INSTANTANEA,
  localesDeRecojo,
  paginaInstantanea,
  registrarReconciliacion,
  errorRegistrable,
  CODIGO_WEB,
  comprasWeb,
  confirmarCodigoWeb,
  desvincularWeb,
  leerCursorCompras,
  pedirCodigoWeb,
  confirmarCanjeWeb,
  inscribirEnPuntosWeb,
  pedirCanjeWeb,
  puntosWeb,
  quitarCanjeWeb,
  type ResultadoConfirmacion,
} from "@aspire/core";
import { pingBaseDatos } from "@aspire/db";
import {
  AvisoIlegible,
  ErrorPasarela,
  pasarelaDesdeEntorno,
  type AvisoVerificado,
  type CamposAviso,
  type Pasarela,
} from "@aspire/pasarela";
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { LimiteDeSolicitudes } from "./limite";

export const LIMITES = {
  cuerpoMaximoBytes: 16 * 1024,
  tiempoMaximoMs: 10_000,
  // Fotos: la carga inicial de unas 500 tarda unos 5 minutos (catalogo.md 13.7).
  // Reconciliación: un informe por noche; el margen es para reintentos.
  // Locales: casi no cambian; la tienda guarda la respuesta (recojo-tienda.md, 2.1).
  // Envío: se cotiza al cambiar el distrito o el carrito, como la disponibilidad.
  // Pedidos: 20 por minuto por token (pedido-web.md, PW7); cancelar, igual.
  porMinuto: {
    disponibilidad: 60,
    instantanea: 10,
    fotos: 120,
    reconciliacion: 10,
    locales: 10,
    envio: 60,
    pedidos: 20,
    cancelar: 20,
    // Pago (pago-web.md, sección 8): unos pocos intentos por pedido; el estado se consulta cada
    // pocos segundos mientras la clienta ve «Procesando pago».
    pago: 20,
    confirmar: 30,
    estado: 120,
    // «Mis compras» (mis-compras.md, regla 5): además de los topes por documento y por cuenta.
    verificacion: 30,
    verificacion_confirmar: 30,
    compras: 60,
    vinculo: 20,
    // Puntos (puntos.md, sección 10): además, 5 códigos por cuenta web por hora (en la base).
    puntos: 60,
    puntos_inscripcion: 20,
    puntos_canje: 20,
    puntos_confirmar: 30,
  },
  /**
   * El aviso de la pasarela (`POST /v1/pasarela/aviso`): la única ruta sin token. Su límite es
   * por IP de origen (la que Caddy pone al final de `X-Forwarded-For`) y su cuerpo puede ser más
   * grande (el `kr-answer` de Izipay, codificado como formulario).
   */
  aviso: { porMinutoPorIp: 60, cuerpoMaximoBytes: 64 * 1024 },
  /** La respuesta del navegador que reenvía la tienda trae el mismo `kr-answer`. */
  cuerpoMaximoBytesPago: 64 * 1024,
} as const;

export interface Dependencias {
  autenticar: typeof autenticarTokenServicio;
  consultarDisponibilidad: typeof consultarDisponibilidad;
  localesDeRecojo: typeof localesDeRecojo;
  cotizarEnvio: typeof cotizarEnvioActual;
  paginaInstantanea: typeof paginaInstantanea;
  fotoParaTienda: (id: string) => Promise<{ bytes: Uint8Array; hash: string } | null>;
  registrarReconciliacion: typeof registrarReconciliacion;
  crearPedido: typeof crearPedidoWeb;
  cancelarPedido: typeof cancelarPedidoWeb;
  /** La pasarela del entorno (`PASARELA`); se lee al primer uso. */
  pasarela: () => Pasarela;
  pedidoParaPago: typeof pedidoParaPago;
  registrarAviso: typeof registrarAvisoPasarela;
  estadoPedido: typeof estadoPedidoWeb;
  pedirCodigo: (e: Parameters<typeof pedirCodigoWeb>[0]) => ReturnType<typeof pedirCodigoWeb>;
  confirmarCodigo: (
    e: Parameters<typeof confirmarCodigoWeb>[0],
  ) => ReturnType<typeof confirmarCodigoWeb>;
  compras: typeof comprasWeb;
  desvincular: typeof desvincularWeb;
  puntos: (id: string) => ReturnType<typeof puntosWeb>;
  inscribirPuntos: typeof inscribirEnPuntosWeb;
  pedirCanje: (e: Parameters<typeof pedirCanjeWeb>[0]) => ReturnType<typeof pedirCanjeWeb>;
  confirmarCanje: (
    e: Parameters<typeof confirmarCanjeWeb>[0],
  ) => ReturnType<typeof confirmarCanjeWeb>;
  quitarCanje: typeof quitarCanjeWeb;
  ping: () => Promise<void>;
  /** Para las pruebas: hora en milisegundos. */
  ahoraMs: () => number;
  /** Para las pruebas: dónde se escriben los registros. */
  registrar: (linea: string) => void;
}

let pasarelaReal: Pasarela | undefined;

/**
 * La pasarela según el entorno, como el worker: sin `PASARELA`, el simulador (que
 * `pasarelaDesdeEntorno` niega en producción). `index.ts` la pide al arrancar para fallar pronto.
 */
export function pasarelaDelEntorno(): Pasarela {
  pasarelaReal ??= pasarelaDesdeEntorno({
    ...process.env,
    PASARELA: process.env.PASARELA?.trim() || "simulador",
  }).pasarela;
  return pasarelaReal;
}

export const dependenciasReales: Dependencias = {
  autenticar: autenticarTokenServicio,
  consultarDisponibilidad,
  localesDeRecojo,
  cotizarEnvio: (entrada) => cotizarEnvioActual(entrada),
  paginaInstantanea,
  fotoParaTienda: (id) => fotoParaTienda(id),
  registrarReconciliacion: (tokenId, informe) => registrarReconciliacion(tokenId, informe),
  crearPedido: (tokenId, clave, solicitud) => crearPedidoWeb(tokenId, clave, solicitud),
  cancelarPedido: (numero, motivo) => cancelarPedidoWeb(numero, motivo),
  pasarela: pasarelaDelEntorno,
  pedidoParaPago: (numero, opciones) => pedidoParaPago(numero, opciones),
  registrarAviso: (proveedor, aviso, opciones) =>
    registrarAvisoPasarela(proveedor, aviso, opciones),
  estadoPedido: (numero) => estadoPedidoWeb(numero),
  pedirCodigo: (e) => pedirCodigoWeb(e),
  confirmarCodigo: (e) => confirmarCodigoWeb(e),
  compras: (id, cursor) => comprasWeb(id, cursor),
  desvincular: (id) => desvincularWeb(id),
  puntos: (id) => puntosWeb(id),
  inscribirPuntos: (e) => inscribirEnPuntosWeb(e),
  pedirCanje: (e) => pedirCanjeWeb(e),
  confirmarCanje: (e) => confirmarCanjeWeb(e),
  quitarCanje: (e) => quitarCanjeWeb(e),
  ping: pingBaseDatos,
  ahoraMs: () => Date.now(),
  registrar: (linea) => console.log(linea),
};

type CodigoError =
  | "sku_no_disponible"
  | "envio_sin_cobertura"
  | "no_autorizado"
  | "limite_excedido"
  | "solicitud_invalida"
  | "clave_reutilizada"
  | "cuerpo_muy_grande"
  | "tiempo_agotado"
  | "no_encontrado"
  | "pedido_pagado"
  | "pedido_vencido"
  | "pedido_cancelado"
  | "pago_recibido"
  | "firma_invalida"
  | "error_interno";

const MENSAJE_LIMITE = "Demasiadas solicitudes: espera un momento.";

const MENSAJE_CODIGO: Record<Exclude<ResultadoConfirmacion, "vinculado">, string> = {
  incorrecto: "El código no es correcto: revisa el correo e inténtalo de nuevo.",
  agotado: "Escribiste mal el código demasiadas veces: pide otro.",
  vencido: "El código venció: pide otro.",
  usado: "Ese código ya se usó: pide otro si lo necesitas.",
  sin_codigo: "Primero pide un código.",
};

/** La clave del tope por documento: su hash, para no guardar el número en memoria. */
function claveDocumento(tipo: string, numero: string): string {
  return createHash("sha256").update(`${tipo}:${numero}`).digest("hex");
}

type Entorno = { Variables: { idSolicitud: string; tokenId: string } };

function fallo(
  estado: 400 | 401 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 504,
  error: CodigoError,
  mensaje: string,
  cabeceras: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ error, mensaje }), {
    status: estado,
    headers: { "content-type": "application/json", ...cabeceras },
  });
}

/** Tipo de documento SUNAT del contrato al de la base (catálogo 06). */
const DOCUMENTO_SUNAT = { dni: "1", ce: "4", ruc: "6" } as const;

class TiempoAgotado extends Error {
  override readonly name = "TiempoAgotado";
}

function conTiempo<T>(promesa: Promise<T>): Promise<T> {
  let reloj: NodeJS.Timeout | undefined;
  const limiteDeTiempo = new Promise<never>((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new TiempoAgotado()), LIMITES.tiempoMaximoMs);
  });
  return Promise.race([promesa, limiteDeTiempo]).finally(() => clearTimeout(reloj));
}

const MENSAJE_PAGO = {
  pedido_vencido: "La reserva del pedido venció: vuelve a armar el carrito.",
  pedido_cancelado: "Este pedido se canceló.",
  pedido_pagado: "Este pedido ya se pagó.",
  pago_recibido: "Ya recibimos un pago de este pedido: no pagues otra vez.",
} as const;

/** Lo que la tienda muestra tras reenviar la respuesta del navegador. */
function estadoDelPago(
  estadoPedido: string,
  aviso: AvisoVerificado,
): "procesando" | "pagado" | "rechazado" {
  if (estadoPedido === "pagado" || estadoPedido === "despachado") return "pagado";
  return aviso.estado === "aprobado" ? "procesando" : "rechazado";
}

/**
 * IP de origen del aviso: la última de `X-Forwarded-For`, que pone Caddy (las anteriores las
 * puede escribir cualquiera). Sin Caddy (desarrollo), todas comparten la misma ventana.
 */
function ipDeOrigen(c: Context): string {
  const saltos = (c.req.header("x-forwarded-for") ?? "").split(",");
  return saltos[saltos.length - 1]?.trim() || "directo";
}

const esquemaCamposAviso = z.object({
  "kr-answer": z.string().min(1).max(LIMITES.aviso.cuerpoMaximoBytes),
  "kr-hash": z.string().min(1).max(128),
  "kr-hash-algorithm": z.string().max(32).optional(),
  "kr-hash-key": z.string().max(32).optional(),
  "kr-answer-type": z.string().max(64).optional(),
});

/**
 * Los campos del aviso: Izipay los manda como formulario (`x-www-form-urlencoded`); también se
 * acepta JSON. Solo se toman los `kr-*` conocidos; lo demás se descarta sin leerlo.
 */
async function leerCamposAviso(c: Context): Promise<CamposAviso | null> {
  const tipo = c.req.header("content-type") ?? "";
  let crudo: unknown;
  try {
    if (tipo.startsWith("application/x-www-form-urlencoded")) crudo = await c.req.parseBody();
    else if (tipo.startsWith("application/json")) crudo = await c.req.json();
    else return null;
  } catch {
    return null;
  }
  const r = esquemaCamposAviso.safeParse(crudo);
  return r.success ? r.data : null;
}

export function crearApp(dep: Dependencias = dependenciasReales): Hono<Entorno> {
  const limite = new LimiteDeSolicitudes();
  // «Mis compras» (regla 5): 3 códigos por documento por hora y 10 por cuenta por día. Cuentan
  // TODAS las solicitudes, haya ficha o no, así un 429 no dice si el documento es cliente (M4).
  // La base cuenta además los códigos guardados (dura aunque la API se reinicie).
  const porHora = new LimiteDeSolicitudes(3_600_000);
  const porDia = new LimiteDeSolicitudes(86_400_000);
  const app = new Hono<Entorno>();

  // Cabeceras seguras, id de solicitud y registro: solo método, ruta, estado y duración (nunca
  // tokens, cuerpos ni datos personales; sección 11).
  app.use("*", secureHeaders());
  app.use("*", async (c, siguiente) => {
    const inicio = dep.ahoraMs();
    c.set("idSolicitud", randomUUID());
    await siguiente();
    // Solo una foto se puede guardar en caché (la pone su ruta); todo lo demás, nunca.
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
    c.header("X-Request-Id", c.get("idSolicitud"));
    dep.registrar(
      JSON.stringify({
        id: c.get("idSolicitud"),
        metodo: c.req.method,
        ruta: c.req.path,
        estado: c.res.status,
        ms: dep.ahoraMs() - inicio,
        token: c.get("tokenId") ?? null,
      }),
    );
  });

  app.get("/salud", async (c) => {
    try {
      await dep.ping();
      return c.json({ estado: "ok" });
    } catch {
      return c.json({ estado: "sin_base_de_datos" }, 503);
    }
  });

  // ── Aviso de la pasarela (pago-web.md, P1 y reglas 1, 2 y 10) ──────────────────────────────
  // La única ruta sin token: se autentica por la firma de la IPN (origen `ipn`). Se registra
  // ANTES de `/v1` para que el token de servicio no la alcance (Hono corre los manejadores en el
  // orden en que se registran y este responde sin pasar al siguiente). Caddy publica solo esta
  // ruta a internet (pago-web.md, sección 8).
  app.post(
    "/v1/pasarela/aviso",
    async (c, siguiente) => {
      const r = limite.intentar(
        `aviso:${ipDeOrigen(c)}`,
        LIMITES.aviso.porMinutoPorIp,
        dep.ahoraMs(),
      );
      if (!r.permitido) {
        return fallo(429, "limite_excedido", "Demasiadas solicitudes: espera un momento.", {
          "retry-after": String(r.reintentarEnSegundos),
        });
      }
      return siguiente();
    },
    bodyLimit({
      maxSize: LIMITES.aviso.cuerpoMaximoBytes,
      onError: () => fallo(413, "cuerpo_muy_grande", "El cuerpo es demasiado grande."),
    }),
    async (c) => {
      const campos = await leerCamposAviso(c);
      if (!campos) return fallo(422, "solicitud_invalida", "El aviso no trae kr-answer y kr-hash.");
      const pasarela = dep.pasarela();
      // Firma primero (regla 1): con firma inválida no se guarda nada y el registro (el de todas
      // las solicitudes) no lleva el cuerpo (PG-05).
      const aviso = pasarela.verificarAviso(campos, "ipn");
      if (aviso.tipo === "firma_invalida") {
        return fallo(401, "firma_invalida", "La firma del aviso no es válida.");
      }
      const r = await conTiempo(dep.registrarAviso(pasarela.proveedor, aviso));
      // Un aviso firmado de una orden que no existe: 404, para que la pasarela lo marque fallido
      // en su panel y avise (nada se guarda; el registro lleva solo la ruta y el estado).
      if (r.tipo === "pedido_no_existe")
        return fallo(404, "no_encontrado", "No existe ese pedido.");
      // Guardado o repetido (IPN reintentada o el respaldo del navegador): 200 (regla 2, PG-04).
      return c.json({ estado: "recibido" });
    },
  );

  const v1 = new Hono<Entorno>();

  // 1) Token de servicio.
  v1.use("*", async (c, siguiente) => {
    const m = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "");
    const token = m?.[1] ? await dep.autenticar(m[1]) : null;
    if (!token) return fallo(401, "no_autorizado", "Falta el token de servicio o no es válido.");
    c.set("tokenId", token.id);
    return siguiente();
  });

  // 2) Límite por token y ruta y 3) tamaño del cuerpo. El tiempo máximo (4) lo pone `conTiempo`.
  const protegida = (
    ruta: keyof typeof LIMITES.porMinuto,
    cuerpoMaximo: number = LIMITES.cuerpoMaximoBytes,
  ) =>
    [
      async (c: Context<Entorno, string>, siguiente: Next) => {
        const r = limite.intentar(
          `${c.get("tokenId")}:${ruta}`,
          LIMITES.porMinuto[ruta],
          dep.ahoraMs(),
        );
        if (!r.permitido) {
          return fallo(429, "limite_excedido", "Demasiadas solicitudes: espera un momento.", {
            "retry-after": String(r.reintentarEnSegundos),
          });
        }
        return siguiente();
      },
      bodyLimit({
        maxSize: cuerpoMaximo,
        onError: () => fallo(413, "cuerpo_muy_grande", "El cuerpo es demasiado grande."),
      }),
    ] as const;

  v1.post("/disponibilidad", ...protegida("disponibilidad"), async (c) => {
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudDisponibilidad.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const { cupon, documento } = entrada.data;
    const r = await conTiempo(
      dep.consultarDisponibilidad(
        entrada.data.lineas.map((l) => ({ skuId: l.sku_id, cantidad: l.cantidad })),
        cupon === undefined
          ? {}
          : {
              cupon: {
                codigo: cupon,
                documento: documento
                  ? {
                      tipo: DOCUMENTO_SUNAT[documento.tipo_documento],
                      numero: documento.numero_documento,
                    }
                  : null,
              },
            },
      ),
    );
    return c.json(
      respuestaDisponibilidad.parse({
        lineas: r.lineas.map((l) => ({
          sku_id: l.skuId,
          precio: l.precio,
          nivel: l.nivel,
          ...(l.descuento === undefined
            ? {}
            : { descuento: l.descuento, participa_cupon: l.participaCupon }),
        })),
        cabe_en_un_almacen: r.cabeEnUnAlmacen,
        recojo: r.recojo.map((t) => ({ local_id: t.localId, disponible: t.disponible })),
        ...(r.cupon ? { cupon: r.cupon } : {}),
      }),
    );
  });

  // Las tiendas donde se recoge un pedido (recojo-tienda.md, 2.1).
  v1.get("/locales", ...protegida("locales"), async (c) => {
    const locales = await conTiempo(dep.localesDeRecojo());
    return c.json(respuestaLocales.parse({ locales }));
  });

  // Costo y plazo del envío antes de pagar (envios.md, sección 7): la misma función que usará
  // `POST /v1/pedidos`. Nunca sale la zona ni la tarifa sin descuento.
  v1.post("/envio/cotizacion", ...protegida("envio"), async (c) => {
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudCotizacionEnvio.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const e = entrada.data;
    const r = await conTiempo(
      dep.cotizarEnvio(
        e.entrega === "despacho"
          ? { entrega: "despacho", ubigeo: e.ubigeo, totalProductos: e.total_productos }
          : { entrega: "recojo", totalProductos: e.total_productos },
      ),
    );
    // Sin cupón no hay motivo `cupon`; si apareciera, es un error del ERP, no de la tienda.
    if (r.motivo === "cupon") throw new Error("Cotización de envío con cupón sin cupón.");
    return c.json(
      respuestaCotizacionEnvio.parse({
        envio: r.costo,
        motivo: r.motivo,
        plazo: r.plazo && {
          dias_min: r.plazo.diasMin,
          dias_max: r.plazo.diasMax,
          texto: r.plazo.texto,
        },
      }),
    );
  });

  const consultaInstantanea = z.strictObject({
    cursor: z.string().regex(/^\d+$/).optional(),
    limite: z.coerce.number().int().min(1).max(LIMITE_INSTANTANEA.maximo).optional(),
  });

  v1.get("/catalogo/instantanea", ...protegida("instantanea"), async (c) => {
    const consulta = consultaInstantanea.safeParse(c.req.query());
    if (!consulta.success) {
      return fallo(422, "solicitud_invalida", "Los parámetros no cumplen el formato esperado.");
    }
    const pagina = await conTiempo(dep.paginaInstantanea(consulta.data));
    return c.json(esquemaPagina.parse(pagina));
  });

  // La versión reducida de una foto (catalogo.md 13.7): solo de un producto publicado y mientras
  // su archivo exista. Cualquier otro caso es 404, sin decir por qué. El archivo nunca cambia
  // (su nombre lleva el hash), así que la tienda lo guarda en caché para siempre.
  v1.get("/fotos/:id", ...protegida("fotos"), async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return fallo(400, "solicitud_invalida", "El id de la foto no es válido.");
    const foto = await conTiempo(dep.fotoParaTienda(id.data));
    if (!foto) return fallo(404, "no_encontrado", "No existe esa foto.");
    const etiqueta = `"${foto.hash}"`;
    const cabeceras = {
      ETag: etiqueta,
      "Cache-Control": "private, max-age=31536000, immutable",
    };
    if (c.req.header("if-none-match") === etiqueta) {
      return new Response(null, { status: 304, headers: cabeceras });
    }
    return new Response(new Uint8Array(foto.bytes), {
      status: 200,
      headers: {
        ...cabeceras,
        "Content-Type": "image/jpeg",
        "Content-Length": String(foto.bytes.length),
      },
    });
  });

  // Informe de la reconciliación nocturna (sección 8.1): solo conteos. 201 la primera vez; 200 si
  // es un reintento de la misma corrida; 409 si la misma corrida llega con otros conteos.
  v1.post("/reconciliacion", ...protegida("reconciliacion"), async (c) => {
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudReconciliacion.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(
      dep.registrarReconciliacion(c.get("tokenId"), {
        fecha: entrada.data.fecha,
        corrioEn: new Date(entrada.data.corrio_en),
        diferencias: entrada.data.diferencias,
      }),
    );
    return c.json(respuestaReconciliacion.parse(r), r.estado === "registrado" ? 201 : 200);
  });

  // Crear el pedido web y reservar su stock (pedido-web.md, reglas 1 a 11). La respuesta de negocio
  // (201, 409 o 422) la decide `core`, que también guarda la clave de idempotencia; aquí solo se
  // valida la cabecera y el cuerpo, y se pasa la respuesta por el contrato.
  v1.post("/pedidos", ...protegida("pedidos"), async (c) => {
    const clave = ClaveIdempotencia.safeParse(c.req.header("idempotency-key"));
    if (!clave.success) {
      return fallo(422, "solicitud_invalida", "Falta la cabecera Idempotency-Key o no es un UUID.");
    }
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudPedido.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(dep.crearPedido(c.get("tokenId"), clave.data, entrada.data));
    if (r.estado === 201) return c.json(respuestaPedidoCreado.parse(r.cuerpo), 201);
    return c.json(errorApi.parse(r.cuerpo), r.estado);
  });

  // La tienda cancela un pedido que no se pagó (regla 12). Cancelar dos veces responde igual; un
  // vencido responde `vencido`; un pagado es 409 (se anula con nota de crédito, ola 5).
  v1.post("/pedidos/:id/cancelar", ...protegida("cancelar"), async (c) => {
    const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
    if (!numero.success) {
      return fallo(404, "no_encontrado", "No existe ese pedido.");
    }
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudCancelacion.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(dep.cancelarPedido(numero.data, entrada.data.motivo));
    return c.json(respuestaCancelacion.parse({ pedido_id: r.pedidoId, estado: r.estado }));
  });

  // ── Pago del pedido web (pago-web.md, secciones 3 y 8) ──────────────────────────────────────

  // El formulario de pago (PG-01, PG-02). Sin cuerpo: el monto sale del pedido guardado y lo que
  // mande la tienda no se lee (P3). A la pasarela va solo el correo de la clienta (P17).
  v1.post("/pedidos/:id/pago", ...protegida("pago", LIMITES.cuerpoMaximoBytesPago), async (c) => {
    const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
    if (!numero.success) return fallo(404, "no_encontrado", "No existe ese pedido.");
    const pedido = await conTiempo(
      dep.pedidoParaPago(numero.data, { ahora: new Date(dep.ahoraMs()) }),
    );
    if (pedido.tipo === "rechazar") return fallo(409, pedido.error, MENSAJE_PAGO[pedido.error]);
    let formulario;
    try {
      formulario = await conTiempo(
        dep.pasarela().crearFormulario({
          orden: pedido.numero,
          montoCentimos: aCentimos(pedido.total),
          moneda: "PEN",
          correo: pedido.correo,
        }),
      );
    } catch (error) {
      if (!(error instanceof ErrorPasarela)) throw error;
      // El mensaje de ErrorPasarela no lleva llaves ni el correo; basta el código.
      dep.registrar(
        JSON.stringify({ id: c.get("idSolicitud"), error: "ErrorPasarela", codigo: error.codigo }),
      );
      return fallo(502, "error_interno", "La pasarela no respondió: intenta de nuevo.");
    }
    return c.json(
      respuestaFormularioPago.parse({
        form_token: formulario.formToken,
        llave_publica: formulario.llavePublica,
        monto: pedido.total,
      }),
    );
  });

  // Respaldo del aviso: la respuesta firmada del navegador que reenvía la tienda (P1). Se
  // verifica con la clave HMAC (origen `navegador`) y llega al mismo registro que la IPN, sin
  // duplicar (PG-04). La venta la crea el worker (P2).
  v1.post(
    "/pedidos/:id/pago/confirmar",
    ...protegida("confirmar", LIMITES.cuerpoMaximoBytesPago),
    async (c) => {
      const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
      if (!numero.success) return fallo(404, "no_encontrado", "No existe ese pedido.");
      let cuerpo: unknown;
      try {
        cuerpo = await c.req.json();
      } catch {
        return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
      }
      const entrada = solicitudConfirmarPago.safeParse(cuerpo);
      if (!entrada.success) {
        return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
      }
      const pasarela = dep.pasarela();
      const aviso = pasarela.verificarAviso(entrada.data, "navegador");
      if (aviso.tipo === "firma_invalida") {
        return fallo(422, "firma_invalida", "La respuesta del pago no tiene una firma válida.");
      }
      if (aviso.orden !== numero.data) {
        return fallo(422, "solicitud_invalida", "La respuesta del pago es de otro pedido.");
      }
      const r = await conTiempo(dep.registrarAviso(pasarela.proveedor, aviso));
      if (r.tipo === "pedido_no_existe")
        return fallo(404, "no_encontrado", "No existe ese pedido.");
      const { estado } = await conTiempo(dep.estadoPedido(numero.data));
      return c.json(respuestaConfirmarPago.parse({ estado: estadoDelPago(estado, aviso) }));
    },
  );

  // Estado del pedido para la tienda (PG-15): sin cliente, montos, costos ni almacén; con courier
  // y guía si salió a domicilio (sección 8, punto 3) y cómo va un cobro «a revisar» (sección 12).
  v1.get("/pedidos/:id", ...protegida("estado"), async (c) => {
    const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
    if (!numero.success) return fallo(404, "no_encontrado", "No existe ese pedido.");
    const p = await conTiempo(dep.estadoPedido(numero.data));
    return c.json(
      respuestaEstadoPedido.parse({
        numero: p.numero,
        estado: p.estado,
        ...(p.comprobante ? { comprobante: p.comprobante } : {}),
        ...(p.despacho ? { despacho: p.despacho } : {}),
        ...(p.pago ? { pago: { estado: p.pago } } : {}),
      }),
    );
  });

  // ── «Mis compras» (mis-compras.md, secciones 2 y 3) ─────────────────────────────────────────
  // Nada del cuerpo se registra (MC-16): ni el documento, ni el correo, ni el código. La ruta
  // lleva solo el id de la cuenta web, que no es un dato personal.

  v1.post("/clientes/verificacion", ...protegida("verificacion"), async (c) => {
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudVerificacion.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const e = entrada.data;
    const tipo = DOCUMENTO_SUNAT[e.tipo_documento];
    const numero = e.numero_documento.toUpperCase();
    const ahora = dep.ahoraMs();
    const documento = porHora.intentar(
      `doc:${claveDocumento(tipo, numero)}`,
      CODIGO_WEB.porDocumentoPorHora,
      ahora,
    );
    const cuenta = porDia.intentar(`cuenta:${e.cliente_web_id}`, CODIGO_WEB.porCuentaPorDia, ahora);
    if (!documento.permitido || !cuenta.permitido) {
      return fallo(429, "limite_excedido", MENSAJE_LIMITE, {
        "retry-after": String(
          Math.max(documento.reintentarEnSegundos, cuenta.reintentarEnSegundos),
        ),
      });
    }
    const r = await conTiempo(
      dep.pedirCodigo({
        clienteWebId: e.cliente_web_id,
        tipoDocumento: tipo,
        numeroDocumento: numero,
      }),
    );
    if (r.tipo === "limite") return fallo(429, "limite_excedido", MENSAJE_LIMITE);
    return c.json(
      respuestaVerificacion.parse(
        r.tipo === "enviado" ? { enviado: true, correo: r.correo } : { enviado: false },
      ),
    );
  });

  v1.post("/clientes/verificacion/confirmar", ...protegida("verificacion_confirmar"), async (c) => {
    let cuerpo: unknown;
    try {
      cuerpo = await c.req.json();
    } catch {
      return fallo(422, "solicitud_invalida", "El cuerpo no es un JSON válido.");
    }
    const entrada = solicitudConfirmarVerificacion.safeParse(cuerpo);
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(
      dep.confirmarCodigo({
        clienteWebId: entrada.data.cliente_web_id,
        codigo: entrada.data.codigo,
      }),
    );
    if (r === "vinculado") {
      return c.json(respuestaConfirmarVerificacion.parse({ vinculado: true }));
    }
    return c.json(
      errorApi.parse({
        error: "codigo_invalido",
        mensaje: MENSAJE_CODIGO[r],
        detalle: { motivo: r },
      }),
      422,
    );
  });

  const consultaCompras = z.strictObject({ cursor: z.string().min(1).max(200).optional() });

  v1.get("/clientes/:id/compras", ...protegida("compras"), async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return fallo(404, "no_encontrado", "No hay compras vinculadas a esa cuenta.");
    const consulta = consultaCompras.safeParse(c.req.query());
    if (!consulta.success) {
      return fallo(422, "solicitud_invalida", "Los parámetros no cumplen el formato esperado.");
    }
    const cursor =
      consulta.data.cursor === undefined ? null : leerCursorCompras(consulta.data.cursor);
    if (consulta.data.cursor !== undefined && !cursor) {
      return fallo(422, "solicitud_invalida", "El cursor no es válido.");
    }
    const pagina = await conTiempo(dep.compras(id.data, cursor));
    if (!pagina) return fallo(404, "no_encontrado", "No hay compras vinculadas a esa cuenta.");
    return c.json(respuestaComprasCliente.parse(pagina));
  });

  v1.delete("/clientes/:id/vinculo", ...protegida("vinculo"), async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return fallo(404, "no_encontrado", "No existe esa cuenta.");
    await conTiempo(dep.desvincular(id.data));
    return c.json(respuestaDesvinculo.parse({ vinculado: false }));
  });

  // ── Puntos (puntos.md, sección 10; entrega 7.2) ─────────────────────────────────────────────
  // Solo con el vínculo de «Mis compras» (PP-9). Nada del cuerpo se registra: ni los puntos, ni
  // el código. Un pedido de otra cuenta web responde 404, como uno que no existe (regla 2).

  const NO_HAY_PUNTOS = "No hay puntos vinculados a esa cuenta.";
  const NO_HAY_PEDIDO = "No existe ese pedido.";

  async function leerCuerpo(c: Context): Promise<unknown> {
    try {
      return await c.req.json<unknown>();
    } catch {
      return undefined;
    }
  }

  v1.get("/clientes/:id/puntos", ...protegida("puntos"), async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return fallo(404, "no_encontrado", NO_HAY_PUNTOS);
    const p = await conTiempo(dep.puntos(id.data));
    if (!p) return fallo(404, "no_encontrado", NO_HAY_PUNTOS);
    return c.json(
      respuestaPuntosCliente.parse({
        inscrito: p.inscrito,
        disponible: p.disponible,
        por_liberar: p.porLiberar,
        valor_disponible: p.valorDisponible,
        minimo: p.minimo,
        multiplo: p.multiplo,
        valor_punto: p.valorPunto,
        tope_porcentaje: p.topePorcentaje,
        terminos: { version: p.terminos.version, parrafos: [...p.terminos.parrafos] },
      }),
    );
  });

  v1.post("/clientes/:id/puntos/inscripcion", ...protegida("puntos_inscripcion"), async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return fallo(404, "no_encontrado", NO_HAY_PUNTOS);
    const entrada = solicitudInscripcionPuntos.safeParse(await leerCuerpo(c));
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(
      dep.inscribirPuntos({
        clienteWebId: id.data,
        aceptaTerminos: entrada.data.acepta_terminos,
        terminosVersion: entrada.data.terminos_version,
      }),
    );
    if (!r) return fallo(404, "no_encontrado", NO_HAY_PUNTOS);
    return c.json(respuestaInscripcionPuntos.parse(r));
  });

  v1.post("/pedidos/:id/puntos", ...protegida("puntos_canje"), async (c) => {
    const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
    if (!numero.success) return fallo(404, "no_encontrado", NO_HAY_PEDIDO);
    const entrada = solicitudCanjePuntos.safeParse(await leerCuerpo(c));
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(
      dep.pedirCanje({
        clienteWebId: entrada.data.cliente_web_id,
        numero: numero.data,
        puntos: entrada.data.puntos,
      }),
    );
    if (!r) return fallo(404, "no_encontrado", NO_HAY_PEDIDO);
    return c.json(
      respuestaCanjePuntos.parse({
        enviado: true,
        correo: r.correo,
        puntos: r.puntos,
        monto: r.monto,
      }),
    );
  });

  v1.post("/pedidos/:id/puntos/confirmar", ...protegida("puntos_confirmar"), async (c) => {
    const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
    if (!numero.success) return fallo(404, "no_encontrado", NO_HAY_PEDIDO);
    const entrada = solicitudConfirmarCanjePuntos.safeParse(await leerCuerpo(c));
    if (!entrada.success) {
      return fallo(422, "solicitud_invalida", "El cuerpo no cumple el formato esperado.");
    }
    const r = await conTiempo(
      dep.confirmarCanje({
        clienteWebId: entrada.data.cliente_web_id,
        numero: numero.data,
        codigo: entrada.data.codigo,
      }),
    );
    if (!r) return fallo(404, "no_encontrado", NO_HAY_PEDIDO);
    return c.json(
      respuestaConfirmarCanjePuntos.parse({
        puntos: r.puntos,
        monto: r.monto,
        total_a_pagar: r.totalAPagar,
      }),
    );
  });

  v1.delete("/pedidos/:id/puntos", ...protegida("puntos_canje"), async (c) => {
    const numero = NumeroPedidoWeb.safeParse(c.req.param("id"));
    if (!numero.success) return fallo(404, "no_encontrado", NO_HAY_PEDIDO);
    const consulta = consultaQuitarCanjePuntos.safeParse(c.req.query());
    if (!consulta.success) {
      return fallo(422, "solicitud_invalida", "Los parámetros no cumplen el formato esperado.");
    }
    const r = await conTiempo(
      dep.quitarCanje({ clienteWebId: consulta.data.cliente_web_id, numero: numero.data }),
    );
    if (!r) return fallo(404, "no_encontrado", NO_HAY_PEDIDO);
    return c.json(respuestaQuitarCanjePuntos.parse(r));
  });

  app.route("/v1", v1);

  app.notFound(() => fallo(404, "no_encontrado", "No existe esa ruta."));

  app.onError((error, c) => {
    if (error instanceof TiempoAgotado) {
      return fallo(504, "tiempo_agotado", "La consulta tardó demasiado.");
    }
    if (esErrorDeNegocio(error) && error.codigo === "SKU_NO_DISPONIBLE") {
      return fallo(422, "sku_no_disponible", error.message);
    }
    if (esErrorDeNegocio(error) && error.codigo === "ENVIO_SIN_COBERTURA") {
      return fallo(422, "envio_sin_cobertura", error.message);
    }
    if (esErrorDeNegocio(error) && error.codigo === "ENVIO_DESTINO_INVALIDO") {
      return fallo(422, "solicitud_invalida", error.message);
    }
    if (esErrorDeNegocio(error) && error.codigo === "RECONCILIACION_INVALIDA") {
      return fallo(422, "solicitud_invalida", error.message);
    }
    // Un cupón que no vale al probarlo en el carrito (tienda.md 9.4): el motivo para la clienta.
    if (esErrorDeNegocio(error) && error.codigo.startsWith("CUPON_")) {
      return new Response(
        JSON.stringify({
          error: "cupon_invalido",
          mensaje: error.message,
          detalle: { motivo: error.codigo },
        }),
        { status: 422, headers: { "content-type": "application/json" } },
      );
    }
    // Puntos (puntos.md, sección 10, regla 4 de la API): el código de la caja, en minúsculas.
    if (esErrorDeNegocio(error) && error.codigo === "PUNTOS_LIMITE") {
      return fallo(429, "limite_excedido", error.message);
    }
    const codigoPuntos = esErrorDeNegocio(error)
      ? ERRORES_PUNTOS.find((e) => e === error.codigo.toLowerCase())
      : undefined;
    if (codigoPuntos && esErrorDeNegocio(error)) {
      return new Response(
        JSON.stringify(errorApi.parse({ error: codigoPuntos, mensaje: error.message })),
        {
          status: codigoPuntos === "pedido_no_editable" ? 409 : 422,
          headers: { "content-type": "application/json" },
        },
      );
    }
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_NO_EXISTE") {
      return fallo(404, "no_encontrado", "No existe ese pedido.");
    }
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_PAGADO") {
      return fallo(409, "pedido_pagado", "Este pedido ya se pagó: se anula con nota de crédito.");
    }
    // Un aviso con firma válida que no se puede leer o guardar: se registra solo el tipo, nunca
    // el `kr-answer` (PG-14).
    if (
      error instanceof AvisoIlegible ||
      (esErrorDeNegocio(error) && error.codigo === "AVISO_ILEGIBLE")
    ) {
      dep.registrar(
        JSON.stringify({ id: c.get("idSolicitud"), error: "AvisoIlegible", ruta: c.req.path }),
      );
      return fallo(422, "solicitud_invalida", "El aviso de pago no se puede leer.");
    }
    if (esErrorDeNegocio(error) && error.codigo === "CLAVE_REUTILIZADA") {
      return fallo(409, "clave_reutilizada", error.message);
    }
    // Sin el mensaje ni los parámetros: podrían traer datos personales (PW-45). Queda el tipo y,
    // si es de la base, el código, la tabla y la restricción.
    dep.registrar(
      JSON.stringify({
        id: c.get("idSolicitud"),
        error: errorRegistrable(error),
        ruta: c.req.path,
      }),
    );
    return fallo(500, "error_interno", "No se pudo procesar la solicitud.");
  });

  return app;
}
