// API de la tienda (docs/modulos/tienda.md, secciones 5 y 11; entrega W1c3). Delgada: autentica,
// limita, valida con Zod y llama a `core/tienda`; no tiene reglas propias. Las respuestas se arman
// con los esquemas estrictos de `@aspire/contratos`, nunca con filas de la base (sección 7).
import {
  ClaveIdempotencia,
  errorApi,
  NumeroPedidoWeb,
  paginaInstantanea as esquemaPagina,
  respuestaCancelacion,
  respuestaPedidoCreado,
  solicitudCancelacion,
  solicitudPedido,
  respuestaCotizacionEnvio,
  respuestaDisponibilidad,
  respuestaReconciliacion,
  solicitudCotizacionEnvio,
  solicitudDisponibilidad,
  solicitudReconciliacion,
} from "@aspire/contratos";
import {
  autenticarTokenServicio,
  cancelarPedidoWeb,
  consultarDisponibilidad,
  crearPedidoWeb,
  cotizarEnvioActual,
  esErrorDeNegocio,
  fotoParaTienda,
  LIMITE_INSTANTANEA,
  paginaInstantanea,
  registrarReconciliacion,
  errorRegistrable,
} from "@aspire/core";
import { pingBaseDatos } from "@aspire/db";
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LimiteDeSolicitudes } from "./limite";

export const LIMITES = {
  cuerpoMaximoBytes: 16 * 1024,
  tiempoMaximoMs: 10_000,
  // Fotos: la carga inicial de unas 500 tarda unos 5 minutos (catalogo.md 13.7).
  // Reconciliación: un informe por noche; el margen es para reintentos.
  // Envío: se cotiza al cambiar el distrito o el carrito, como la disponibilidad.
  // Pedidos: 20 por minuto por token (pedido-web.md, PW7); cancelar, igual.
  porMinuto: {
    disponibilidad: 60,
    instantanea: 10,
    fotos: 120,
    reconciliacion: 10,
    envio: 60,
    pedidos: 20,
    cancelar: 20,
  },
} as const;

export interface Dependencias {
  autenticar: typeof autenticarTokenServicio;
  consultarDisponibilidad: typeof consultarDisponibilidad;
  cotizarEnvio: typeof cotizarEnvioActual;
  paginaInstantanea: typeof paginaInstantanea;
  fotoParaTienda: (id: string) => Promise<{ bytes: Uint8Array; hash: string } | null>;
  registrarReconciliacion: typeof registrarReconciliacion;
  crearPedido: typeof crearPedidoWeb;
  cancelarPedido: typeof cancelarPedidoWeb;
  ping: () => Promise<void>;
  /** Para las pruebas: hora en milisegundos. */
  ahoraMs: () => number;
  /** Para las pruebas: dónde se escriben los registros. */
  registrar: (linea: string) => void;
}

export const dependenciasReales: Dependencias = {
  autenticar: autenticarTokenServicio,
  consultarDisponibilidad,
  cotizarEnvio: (entrada) => cotizarEnvioActual(entrada),
  paginaInstantanea,
  fotoParaTienda: (id) => fotoParaTienda(id),
  registrarReconciliacion: (tokenId, informe) => registrarReconciliacion(tokenId, informe),
  crearPedido: (tokenId, clave, solicitud) => crearPedidoWeb(tokenId, clave, solicitud),
  cancelarPedido: (numero, motivo) => cancelarPedidoWeb(numero, motivo),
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
  | "error_interno";

type Entorno = { Variables: { idSolicitud: string; tokenId: string } };

function fallo(
  estado: 400 | 401 | 404 | 409 | 413 | 422 | 429 | 500 | 504,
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

export function crearApp(dep: Dependencias = dependenciasReales): Hono<Entorno> {
  const limite = new LimiteDeSolicitudes();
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
  const protegida = (ruta: keyof typeof LIMITES.porMinuto) =>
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
        maxSize: LIMITES.cuerpoMaximoBytes,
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
        ...(r.cupon ? { cupon: r.cupon } : {}),
      }),
    );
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
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_NO_EXISTE") {
      return fallo(404, "no_encontrado", "No existe ese pedido.");
    }
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_PAGADO") {
      return fallo(409, "pedido_pagado", "Este pedido ya se pagó: se anula con nota de crédito.");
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
