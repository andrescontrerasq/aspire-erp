// Pedido web: crear, cancelar, vencer y avisar el nivel (docs/modulos/pedido-web.md, aprobada el
// 2026-12-12; tienda.md 5.3 y 5.4).
//
// `crearPedidoWeb` y `cancelarPedidoWeb` corren en `apps/api` con el rol `aspire_api` (migración
// 0039): solo usan las columnas que ese rol tiene otorgadas. No leen ni escriben la tabla `cliente`
// (PW2) ni emiten eventos: dejan `niveles_pendientes` y la tarea del worker (`aspire_app`)
// recalcula el nivel. Las respuestas se arman con los tipos de `packages/contratos`: nunca llevan
// costo, almacén ni cantidades (tienda.md sección 7).
import type { errorApi, respuestaPedidoCreado, solicitudPedido } from "@aspire/contratos";
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  claveIdempotencia,
  local,
  pedidoWeb,
  pedidoWebLinea,
  reservaStock,
} from "@aspire/db/schema";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Tx } from "../catalogo/productos";
import {
  liberarUsoDePedidoWeb,
  lineasParaCupon,
  registrarUsoCupon,
  validarCuponEnTransaccion,
} from "../cupones/servicio";
import { liberarCanjesDelPedido } from "../puntos/servicio";
import { liberarCanjesDePedidoWebCancelado } from "../puntos/servicio-web";
import type { CuponParaUso } from "../cupones/tipos";
import { comparar, monto } from "../dinero";
import { leerTarifario } from "../envios/servicio";
import { ErrorDeNegocio, errorSeguro, esErrorDeNegocio } from "../errores";
import { insertarPorColumna } from "../errores/insertar-por-columna";
import { actualizarDisponibilidadWeb } from "../inventario/disponibilidad-web";
import { ordenDeBloqueo } from "../inventario/kardex";
import { clave } from "../inventario/servicio-kardex";
import { unidadesGuardadasWeb } from "../maestros/servicio";
import { elegirOrigenDelPedido } from "./origen";
import {
  calcularPedidoWeb,
  compararConEsperado,
  debeGuardarRespuesta,
  decidirCancelacion,
  decidirIdempotencia,
  DURACION_CLAVE_IDEMPOTENCIA_MS,
  hashDeCuerpo,
  validarDocumentoPedidoWeb,
  validarLineasPedidoWeb,
  venceEnPedidoWeb,
  type EntregaPedidoWeb,
  type LineaPedidoWeb,
  type MotivoCancelacionTienda,
} from "./pedido-web";
import { disponiblesWeb, nivelesWeb, preciosWeb } from "./servicio-api";

export type SolicitudPedidoWeb = z.output<typeof solicitudPedido>;
type CuerpoError = z.input<typeof errorApi>;
type CuerpoCreado = z.input<typeof respuestaPedidoCreado>;

/** Lo que la API responde: el estado HTTP y el cuerpo, ya con la forma del contrato. */
export type RespuestaPedidoWeb =
  { estado: 201; cuerpo: CuerpoCreado } | { estado: 409 | 422; cuerpo: CuerpoError };

const RUTA_PEDIDOS = "POST /v1/pedidos";
const DOCUMENTO_SUNAT = { dni: "1", ce: "4", ruc: "6" } as const;

function falla(estado: 409 | 422, cuerpo: CuerpoError): RespuestaPedidoWeb {
  return { estado, cuerpo };
}

async function candado(tx: Tx, texto: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${texto}, 0))`);
}

/**
 * Crea el pedido web y reserva su stock, o responde por qué no (pedido-web.md, reglas 1 a 11).
 * Idempotente por (token, clave): el mismo cuerpo devuelve la misma respuesta; otro cuerpo es
 * `clave_reutilizada`. Los errores de negocio vuelven como respuesta (no se lanzan); un error
 * inesperado se lanza y deshace todo.
 */
export async function crearPedidoWeb(
  tokenId: string,
  claveSolicitud: string,
  solicitud: SolicitudPedidoWeb,
  opciones: { ahora?: Date } = {},
): Promise<RespuestaPedidoWeb> {
  const ahora = opciones.ahora ?? new Date();
  const hash = hashDeCuerpo(solicitud);
  return crearEnTransaccion(tokenId, claveSolicitud, solicitud, hash, ahora).catch(
    (error: unknown) => {
      // Un error inesperado (de la base) traería el DNI, el nombre y el teléfono en los parámetros
      // de la consulta: sale limpio, con el pedido de la tienda para ubicarlo (PW-45).
      if (esErrorDeNegocio(error)) throw error;
      throw errorSeguro(error, { pedido_tienda_id: solicitud.pedido_tienda_id });
    },
  );
}

function crearEnTransaccion(
  tokenId: string,
  claveSolicitud: string,
  solicitud: SolicitudPedidoWeb,
  hash: string,
  ahora: Date,
): Promise<RespuestaPedidoWeb> {
  return obtenerDb().transaction(async (tx) => {
    // Primer candado: la clave. Una segunda solicitud con la misma clave espera aquí (PW-33).
    await candado(tx, `idempotencia:${tokenId}:${claveSolicitud}`);
    const [guardada] = await tx
      .select({
        hashCuerpo: claveIdempotencia.hashCuerpo,
        estadoHttp: claveIdempotencia.estadoHttp,
        respuesta: claveIdempotencia.respuesta,
      })
      .from(claveIdempotencia)
      .where(
        and(
          eq(claveIdempotencia.tokenId, tokenId),
          eq(claveIdempotencia.clave, claveSolicitud),
          gt(claveIdempotencia.venceEn, ahora),
        ),
      );
    const decision = decidirIdempotencia(guardada ?? null, hash);
    if (decision.tipo === "repetir") {
      return { estado: decision.estadoHttp, cuerpo: decision.respuesta } as RespuestaPedidoWeb;
    }
    if (decision.tipo === "reutilizada") {
      return falla(422, {
        error: "clave_reutilizada",
        mensaje: "Esa clave ya se usó con otro pedido.",
      });
    }

    const respuesta = await resolverPedido(tx, tokenId, solicitud, ahora);
    const error = respuesta.estado === 201 ? null : respuesta.cuerpo.error;
    if (debeGuardarRespuesta(respuesta.estado, error)) {
      await tx.insert(claveIdempotencia).values({
        tokenId,
        clave: claveSolicitud,
        ruta: RUTA_PEDIDOS,
        hashCuerpo: hash,
        estadoHttp: respuesta.estado,
        respuesta: respuesta.cuerpo,
        creadaEn: ahora,
        venceEn: new Date(ahora.getTime() + DURACION_CLAVE_IDEMPOTENCIA_MS),
      });
    }
    return respuesta;
  });
}

async function resolverPedido(
  tx: Tx,
  tokenId: string,
  s: SolicitudPedidoWeb,
  ahora: Date,
): Promise<RespuestaPedidoWeb> {
  // Formato que el esquema no ve (regla 1): cantidades por SKU y el RUC.
  const skuIds = s.lineas.map((l) => l.sku_id);
  try {
    if (new Set(skuIds).size !== skuIds.length) {
      throw new ErrorDeNegocio("SKU_REPETIDO", "Cada producto va en una sola línea.");
    }
    validarLineasPedidoWeb(s.lineas.map((l) => ({ skuId: l.sku_id, cantidad: l.cantidad })));
    validarDocumentoPedidoWeb(
      { tipo: s.cliente.tipo_documento, numero: s.cliente.numero_documento },
      s.comprobante.tipo,
    );
  } catch (e) {
    if (!esErrorDeNegocio(e)) throw e;
    return falla(422, { error: "solicitud_invalida", mensaje: e.message });
  }

  // Un pedido por `pedido_tienda_id` (PW6), aunque llegue con otra clave.
  await candado(tx, `pedido-tienda:${s.pedido_tienda_id}`);
  const [existente] = await tx
    .select({ numero: pedidoWeb.numero })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.pedidoTiendaId, s.pedido_tienda_id));
  if (existente) {
    return falla(409, {
      error: "pedido_ya_existe",
      mensaje: "Ese pedido ya existe.",
      detalle: { pedido_id: existente.numero },
    });
  }

  let precios: Map<string, string>;
  try {
    precios = await preciosWeb(tx, skuIds);
  } catch (e) {
    if (esErrorDeNegocio(e) && e.codigo === "SKU_NO_DISPONIBLE") {
      return falla(422, { error: "sku_no_disponible", mensaje: e.message });
    }
    throw e;
  }

  // Recojo: solo en una tienda física, desde su almacén normal.
  let almacenRecojo: string | null = null;
  if (s.entrega.tipo === "recojo") {
    almacenRecojo = await almacenDeRecojo(tx, s.entrega.local_id);
    if (!almacenRecojo) {
      return falla(422, { error: "solicitud_invalida", mensaje: "Ese local no admite recojo." });
    }
  }

  // Candados de las existencias (los mismos que el kardex, en el mismo orden; ADR 0010) y luego
  // el disponible: existencia − reservas activas.
  const candidatos = almacenRecojo
    ? [almacenRecojo]
    : (await disponiblesWeb(tx, [], ahora)).map((a) => a.almacenId);
  const claves = ordenDeBloqueo(candidatos.flatMap((a) => skuIds.map((id) => clave(a, id))));
  for (const c of claves) await candado(tx, c);
  const almacenes = await disponiblesWeb(tx, skuIds, ahora, {
    conCosto: true,
    almacenIds: candidatos,
  });
  const unidadGuardada = await unidadesGuardadasWeb(tx);
  const pedidoLineas = s.lineas.map((l) => ({ skuId: l.sku_id, cantidad: l.cantidad }));
  const origen = elegirOrigenDelPedido(
    pedidoLineas,
    almacenes,
    unidadGuardada,
    almacenRecojo ? { soloAlmacenId: almacenRecojo } : {},
  );
  // El costo que decide el bajo costo es el del almacén de salida. Si no hay almacén, la respuesta
  // será `sin_stock` o `sin_almacen_unico`: el cupón se revisa igual, sin bajo costo.
  const almacenCosto = origen.ok ? origen.almacenId : "";

  const paraCupon = await lineasParaCupon(
    tx,
    s.lineas.map((l) => ({
      skuId: l.sku_id,
      cantidad: l.cantidad,
      precioUnitario: precios.get(l.sku_id) as string,
      afectacionIgv: "10" as const,
      almacenId: almacenCosto,
      descuentoManual: null,
    })),
  );
  const lineas: LineaPedidoWeb[] = paraCupon.map((l, i) => ({
    ...l,
    skuId: skuIds[i] as string,
  }));
  const entrega: EntregaPedidoWeb =
    s.entrega.tipo === "despacho"
      ? { entrega: "despacho", ubigeo: s.entrega.ubigeo }
      : { entrega: "recojo" };
  const zonas = await leerTarifario(tx);

  // Cupón (regla 4): vigencia, canal, usos por documento y del total, con su candado.
  let cupon: CuponParaUso | null = null;
  if (s.cupon !== undefined) {
    let costoEnvio = "0.00";
    try {
      const sinCupon = calcularPedidoWeb({ lineas, cupon: null, entrega, zonas, ahora });
      costoEnvio = sinCupon.envio.total;
    } catch (e) {
      if (!esErrorDeNegocio(e)) throw e;
    }
    try {
      const validado = await validarCuponEnTransaccion(tx, {
        codigo: s.cupon,
        canal: "web",
        ahora,
        documento: {
          tipo: DOCUMENTO_SUNAT[s.cliente.tipo_documento],
          numero: s.cliente.numero_documento,
        },
        lineas: paraCupon,
        envio: { entrega: entrega.entrega, costo: costoEnvio },
      });
      cupon = validado.cupon;
    } catch (e) {
      if (!esErrorDeNegocio(e)) throw e;
      return falla(422, {
        error: "cupon_invalido",
        mensaje: e.message,
        detalle: { motivo: e.codigo },
      });
    }
  }

  let calculado: ReturnType<typeof calcularPedidoWeb>;
  try {
    calculado = calcularPedidoWeb({ lineas, cupon, entrega, zonas, ahora });
  } catch (e) {
    if (!esErrorDeNegocio(e)) throw e;
    if (e.codigo === "ENVIO_SIN_COBERTURA") {
      return falla(422, { error: "envio_sin_cobertura", mensaje: e.message });
    }
    if (e.codigo.startsWith("CUPON_")) {
      return falla(422, {
        error: "cupon_invalido",
        mensaje: e.message,
        detalle: { motivo: e.codigo },
      });
    }
    return falla(422, { error: "solicitud_invalida", mensaje: e.message });
  }

  const esperado = {
    lineas: s.lineas.map((l) => ({ skuId: l.sku_id, precioUnitario: l.precio_unitario_esperado })),
    envio: s.costo_envio_esperado,
    total: s.total_esperado,
  };
  if (!compararConEsperado(calculado, esperado)) {
    return falla(409, {
      error: "precio_cambio",
      mensaje: "Cambió un precio, el envío o el descuento. Revisa el pedido y vuelve a confirmar.",
      detalle: {
        lineas: calculado.lineas.map((l) => ({
          sku_id: l.skuId,
          precio_unitario: l.precioUnitario,
        })),
        envio: calculado.envio.total,
        total: calculado.total,
      },
    });
  }

  if (!origen.ok) {
    if (origen.motivo === "sin_almacen_unico") {
      return falla(409, {
        error: "sin_almacen_unico",
        mensaje: "Estos productos se envían por separado: haz un pedido por cada uno.",
      });
    }
    // El nivel que ve la clienta en la web (todos los almacenes), nunca la cantidad.
    const todos = almacenRecojo ? await disponiblesWeb(tx, skuIds, ahora) : almacenes;
    const niveles = nivelesWeb(skuIds, todos, unidadGuardada);
    return falla(409, {
      error: "sin_stock",
      mensaje: almacenRecojo
        ? "No hay stock suficiente en ese local para recoger el pedido."
        : "No hay stock suficiente de este producto.",
      detalle: {
        lineas: skuIds.map((id) => ({ sku_id: id, nivel: niveles.get(id) ?? "agotado" })),
      },
    });
  }

  return guardarPedido(tx, tokenId, s, calculado, cupon, origen.almacenId, ahora);
}

async function almacenDeRecojo(tx: Tx, localId: string): Promise<string | null> {
  const [fila] = await tx
    .select({ id: almacen.id })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(and(eq(local.id, localId), eq(local.tipo, "tienda"), eq(almacen.tipo, "normal")));
  return fila?.id ?? null;
}

async function guardarPedido(
  tx: Tx,
  tokenId: string,
  s: SolicitudPedidoWeb,
  calculado: ReturnType<typeof calcularPedidoWeb>,
  cupon: CuponParaUso | null,
  almacenOrigenId: string,
  ahora: Date,
): Promise<RespuestaPedidoWeb> {
  const venceEn = venceEnPedidoWeb(ahora);
  const cuponId = calculado.cuponAplicado && cupon ? cupon.id : null;
  const despacho = s.entrega.tipo === "despacho" ? s.entrega : null;
  // Por columna: el rol de la API no elige id, número, estado ni venta (insertarPorColumna).
  const [guardada] = await insertarPorColumna(
    tx,
    pedidoWeb,
    [
      {
        pedidoTiendaId: s.pedido_tienda_id,
        tokenId,
        tipoDocumento: DOCUMENTO_SUNAT[s.cliente.tipo_documento],
        numeroDocumento: s.cliente.numero_documento,
        nombre: s.cliente.nombre,
        correo: s.cliente.correo,
        telefono: s.cliente.telefono,
        clienteWebId: s.cliente.cliente_web_id,
        consentimientoEn: new Date(s.cliente.consentimiento.en),
        tipoComprobante: s.comprobante.tipo === "factura" ? "01" : "03",
        razonSocial: s.comprobante.tipo === "factura" ? s.comprobante.razon_social : null,
        entrega: s.entrega.tipo,
        localRecojoId: s.entrega.tipo === "recojo" ? s.entrega.local_id : null,
        direccion: despacho?.direccion ?? null,
        referencia: despacho?.referencia ?? null,
        ubigeo: despacho?.ubigeo ?? null,
        almacenOrigenId,
        costoEnvio: calculado.envio.bruto,
        descuentoEnvio: calculado.envio.descuento,
        motivoEnvio: calculado.envio.motivo,
        cuponId,
        total: calculado.total,
        venceEn,
        createdAt: ahora,
        updatedAt: ahora,
      },
    ],
    ["id", "numero"],
  );
  if (!guardada) throw new Error("No se pudo guardar el pedido web.");
  const fila = { id: String(guardada.id), numero: String(guardada.numero) };

  const conDescuento = (d: string) => comparar(monto(d), monto("0")) > 0;
  await insertarPorColumna(
    tx,
    pedidoWebLinea,
    calculado.lineas.map((l) => ({
      pedidoId: fila.id,
      skuId: l.skuId,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      descuento: l.descuento,
      cuponId: cuponId && conDescuento(l.descuento) ? cuponId : null,
      afectacionIgv: "10" as const,
      valorUnitario: l.valorUnitario,
      baseImponible: l.baseImponible,
      igv: l.igv,
      total: l.total,
      createdAt: ahora,
    })),
  );
  await insertarPorColumna(
    tx,
    reservaStock,
    calculado.lineas.map((l) => ({
      origen: "pedido_web" as const,
      origenId: fila.id,
      skuId: l.skuId,
      almacenId: almacenOrigenId,
      cantidad: l.cantidad,
      venceEn,
      createdAt: ahora,
      updatedAt: ahora,
    })),
  );
  if (cuponId) {
    await registrarUsoCupon(tx, {
      cuponId,
      canal: "web",
      documento: {
        tipo: DOCUMENTO_SUNAT[s.cliente.tipo_documento],
        numero: s.cliente.numero_documento,
      },
      clienteId: null,
      pedidoWebId: fila.id,
      estado: "reservado",
      venceEn,
      descuentoTotal: calculado.descuentoCupon,
      actorId: null,
      ahora,
    });
  }

  return {
    estado: 201,
    cuerpo: {
      pedido_id: fila.numero,
      vence_en: venceEn.toISOString(),
      lineas: calculado.lineas.map((l) => ({
        sku_id: l.skuId,
        cantidad: l.cantidad,
        precio_unitario: l.precioUnitario,
        descuento: l.descuento,
        total: l.total,
        participa_cupon: l.participaCupon,
      })),
      descuento: calculado.descuento,
      envio: calculado.envio.total,
      motivo_envio: calculado.envio.motivo,
      cupon_aplicado: calculado.cuponAplicado,
      total: calculado.total,
    },
  };
}

// ── Cancelar (regla 12) ─────────────────────────────────────────────────────

/**
 * La tienda cancela un pedido que no se pagó: libera la reserva y el uso del cupón. Cancelar dos
 * veces responde igual; un vencido responde `vencido`; un pagado es `PEDIDO_PAGADO`. Un número
 * que no existe es `PEDIDO_NO_EXISTE`.
 */
export async function cancelarPedidoWeb(
  numero: string,
  motivo: MotivoCancelacionTienda,
  opciones: { ahora?: Date } = {},
): Promise<{ pedidoId: string; estado: "cancelado" | "vencido" }> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const [p] = await tx
      .select({ id: pedidoWeb.id, estado: pedidoWeb.estado, venceEn: pedidoWeb.venceEn })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.numero, numero))
      .for("update");
    if (!p) throw new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.");
    const decision = decidirCancelacion(p, ahora);
    if (decision.tipo === "responder") return { pedidoId: numero, estado: decision.estado };
    await tx
      .update(reservaStock)
      .set({ estado: "liberada", updatedAt: ahora })
      .where(
        and(
          eq(reservaStock.origen, "pedido_web"),
          eq(reservaStock.origenId, p.id),
          eq(reservaStock.estado, "activa"),
        ),
      );
    await liberarUsoDePedidoWeb(tx, [p.id], ahora);
    await tx
      .update(pedidoWeb)
      .set({
        estado: "cancelado",
        motivoCancelacion: motivo,
        canceladoEn: ahora,
        nivelesPendientes: true,
        updatedAt: ahora,
      })
      .where(eq(pedidoWeb.id, p.id));
    // La reserva de puntos (PP-12, PT-47): corre como `aspire_api`, sin acceso a `puntos_canje`, y
    // la suelta su función SECURITY DEFINER de la 0049 (solo con el pedido ya cancelado).
    await liberarCanjesDePedidoWebCancelado(tx, p.id);
    return { pedidoId: numero, estado: "cancelado" };
  });
}

// ── Tareas del worker (rol aspire_app) ──────────────────────────────────────

/**
 * Marca como vencidos los pedidos web cuya reserva llegó a su hora y libera reserva y cupón.
 * Idempotente; el stock ya estaba libre desde `vence_en` (se evalúa por la hora).
 */
export async function vencerPedidosWeb(
  opciones: {
    ahora?: Date;
    /** Limita la tarea a estos pedidos (pruebas). */
    soloPedidos?: readonly string[];
  } = {},
): Promise<{ pedidos: number }> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const vencidos = await tx
      .select({ id: pedidoWeb.id })
      .from(pedidoWeb)
      .where(
        and(
          eq(pedidoWeb.estado, "esperando_pago"),
          lte(pedidoWeb.venceEn, ahora),
          opciones.soloPedidos ? inArray(pedidoWeb.id, [...opciones.soloPedidos]) : undefined,
        ),
      )
      .for("update", { skipLocked: true });
    const ids = vencidos.map((v) => v.id);
    if (ids.length === 0) return { pedidos: 0 };
    await tx
      .update(reservaStock)
      .set({ estado: "vencida", updatedAt: ahora })
      .where(
        and(
          eq(reservaStock.origen, "pedido_web"),
          inArray(reservaStock.origenId, ids),
          eq(reservaStock.estado, "activa"),
        ),
      );
    await liberarUsoDePedidoWeb(tx, ids, ahora);
    for (const id of ids) await liberarCanjesDelPedido(tx, { pedidoWebId: id }, ahora);
    await tx
      .update(pedidoWeb)
      .set({ estado: "vencido", nivelesPendientes: true, updatedAt: ahora })
      .where(inArray(pedidoWeb.id, ids));
    return { pedidos: ids.length };
  });
}

/**
 * Recalcula el nivel web de los SKU de los pedidos web cuya reserva cambió (se creó, se canceló o
 * venció) y emite el evento si cambió (tienda.md 4.6). De a 200 pedidos por corrida.
 */
export async function actualizarNivelesDePedidosWeb(
  opciones: { ahora?: Date } = {},
): Promise<{ pedidos: number }> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const pendientes = await tx
      .select({ id: pedidoWeb.id })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.nivelesPendientes, true))
      .orderBy(pedidoWeb.id)
      .limit(200)
      .for("update", { skipLocked: true });
    const ids = pendientes.map((p) => p.id);
    if (ids.length === 0) return { pedidos: 0 };
    const skus = await tx
      .selectDistinct({ skuId: reservaStock.skuId })
      .from(reservaStock)
      .where(and(eq(reservaStock.origen, "pedido_web"), inArray(reservaStock.origenId, ids)));
    await actualizarDisponibilidadWeb(
      tx,
      skus.map((s) => s.skuId),
      { ahora },
    );
    await tx.update(pedidoWeb).set({ nivelesPendientes: false }).where(inArray(pedidoWeb.id, ids));
    return { pedidos: ids.length };
  });
}

/** Borra las claves de idempotencia vencidas (PW4, 30 días). */
export async function limpiarClavesIdempotencia(
  opciones: { ahora?: Date } = {},
): Promise<{ claves: number }> {
  const ahora = opciones.ahora ?? new Date();
  const borradas = await obtenerDb()
    .delete(claveIdempotencia)
    .where(lte(claveIdempotencia.venceEn, ahora))
    .returning({ clave: claveIdempotencia.clave });
  return { claves: borradas.length };
}
