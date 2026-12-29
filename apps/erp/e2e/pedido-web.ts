// Un pedido web ya pagado, armado como en producción (docs/modulos/pago-web.md, 5.3): lo crea la
// API (rol `aspire_api`) y lo paga el worker (rol de la app), con el simulador de la pasarela.
// Las e2e no levantan la API ni el worker: se llama a las mismas funciones de `core`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi } from "@aspire/db";
import { crearSimulador } from "@aspire/pasarela/simulador";
import {
  cancelarPedidoWeb,
  cargarStockDePrueba,
  crearPedidoWeb,
  crearTokenServicio,
  listarPedidosWeb,
  listarLocales,
  mandarDevolucionesPendientes,
  obtenerProducto,
  desactivarTokenServicio,
  procesarAvisoPago,
  publicarEnWeb,
  registrarAvisoPasarela,
} from "@aspire/core";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { actorDe, crearProductoConCore } from "./ayudas";
import { USUARIOS_E2E } from "./preparar";

const urlApp = process.env.DATABASE_URL;
const sim = crearSimulador();

async function comoApp() {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}
async function comoApi() {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}

export interface PedidoWebPagado {
  id: string;
  numero: string;
}

/** Un token de servicio por spec: se desactiva al terminar. */
export function tokenDeLaSpec() {
  const nombre = `e2e-pw-${randomBytes(4).toString("hex")}`;
  let id: string | null = null;
  return {
    async crear(): Promise<string> {
      id ??= (await crearTokenServicio({ nombre })).id;
      return id;
    },
    async desactivar(): Promise<void> {
      if (id) await desactivarTokenServicio(nombre);
      await comoApp();
    },
  };
}

/**
 * Crea un pedido web de un producto (S/ 89.90, con IGV) cuyo stock está solo en `desde`, y lo paga:
 * así sale de ese local. Despacho a Miraflores (envío S/ 10.00) o recojo en `desde` (una tienda).
 */
export async function pedidoWebPagado(
  tokenId: string,
  opciones: { desde: "TDA1" | "TDA2" | "CEN"; entrega: "despacho" | "recojo" },
): Promise<PedidoWebPagado> {
  const { resultado, ...p } = await pedidoWebConAviso(tokenId, opciones);
  if (resultado !== "pagado") throw new Error(`El pago quedó «${resultado}».`);
  return p;
}

/**
 * Un pedido web cuyo cobro quedó «a revisar» (P5): la pasarela cobró un sol más que el total, así
 * que no se arma la venta y el admin lo ve en «Pagos web pendientes».
 */
export async function pedidoWebCobroARevisar(tokenId: string): Promise<PedidoWebPagado> {
  const { resultado, ...p } = await pedidoWebConAviso(tokenId, {
    desde: "TDA1",
    entrega: "despacho",
    centimosDeMas: 100,
  });
  if (resultado !== "a_revisar") throw new Error(`El pago quedó «${resultado}».`);
  return p;
}

/**
 * Manda las devoluciones pendientes a una pasarela caída tres veces: quedan `fallida` (DW-09, P14).
 * Toma todas las pendientes de la base (también las de otras specs), como el worker.
 */
export async function fallarDevolucionesPendientes(): Promise<void> {
  const caida = crearSimulador("error_5xx");
  const pasarela = { ...caida.pasarela, proveedor: "izipay" as const };
  for (let i = 0; i < 3; i++) await mandarDevolucionesPendientes(pasarela, { limite: 100 });
}

interface OpcionesPedido {
  desde: "TDA1" | "TDA2" | "CEN";
  entrega: "despacho" | "recojo";
  dni?: string;
  correo?: string;
}

/** Un pedido web que la clienta abandonó sin pagar: queda cancelado y sin ficha. */
export async function pedidoWebAbandonado(
  tokenId: string,
  clienta: { dni: string; correo: string },
): Promise<PedidoWebPagado> {
  const { numero } = await crearPedido(tokenId, { desde: "TDA1", entrega: "despacho", ...clienta });
  await comoApi();
  await cancelarPedidoWeb(numero, "abandono");
  await comoApp();
  return buscarPedido(numero);
}

async function buscarPedido(numero: string): Promise<PedidoWebPagado> {
  const p = (await listarPedidosWeb(await actorDe("admin"))).find((x) => x.numero === numero);
  if (!p) throw new Error("Falta el pedido.");
  return { id: p.id, numero };
}

/** Lo crea la API: queda esperando el pago. */
async function crearPedido(
  tokenId: string,
  opciones: OpcionesPedido,
): Promise<{ numero: string; total: string; creado: Date }> {
  const admin = await actorDe("admin");
  const { id: productoId, codigo } = await crearProductoConCore({
    tallas: ["M"],
    colores: ["Azul"],
    precio: "89.90",
  });
  await publicarEnWeb(admin, productoId, true, null);
  const skuProducto = (await obtenerProducto(admin, productoId)).skus[0];
  if (!skuProducto) throw new Error("Falta el SKU.");
  await cargarStockDePrueba({
    codigoSku: skuProducto.codigoSku,
    codigoLocal: opciones.desde,
    cantidad: 5,
    costo: "40.00",
    creadoPor: USUARIOS_E2E.operaciones.usuario,
    aprobadoPor: USUARIOS_E2E.admin.usuario,
  });
  const local = (await listarLocales(admin)).find((l) => l.codigo === opciones.desde);
  if (!local) throw new Error(`Falta el local ${opciones.desde}.`);
  const recojo = opciones.entrega === "recojo";
  const envio = recojo ? "0.00" : "10.00";
  const total = recojo ? "89.90" : "99.90";
  const creado = new Date();
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: [{ sku_id: skuProducto.id, cantidad: 1, precio_unitario_esperado: "89.90" }],
    cliente: {
      tipo_documento: "dni",
      numero_documento: opciones.dni ?? String(randomInt(10_000_000, 99_999_999)),
      nombre: `Rosa ${codigo}`,
      correo: opciones.correo ?? "rosa@example.com",
      telefono: "987654321",
      cliente_web_id: randomUUID(),
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega: recojo
      ? { tipo: "recojo", local_id: local.id }
      : { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
    costo_envio_esperado: envio,
    total_esperado: total,
  });
  await comoApi();
  const r = await crearPedidoWeb(tokenId, randomUUID(), s, { ahora: creado });
  await comoApp();
  if (r.estado !== 201) throw new Error(`No se creó el pedido: ${JSON.stringify(r)}`);
  return { numero: r.cuerpo.pedido_id, total, creado };
}

async function pedidoWebConAviso(
  tokenId: string,
  opciones: OpcionesPedido & { centimosDeMas?: number },
): Promise<PedidoWebPagado & { resultado: string }> {
  const { numero, total, creado } = await crearPedido(tokenId, opciones);
  const pagadoEn = new Date(creado.getTime() + 60_000);
  const campos = sim.avisoDe(numero, {
    origen: "ipn",
    montoCentimos: Math.round(Number(total) * 100) + (opciones.centimosDeMas ?? 0),
    transaccionId: randomUUID().replaceAll("-", ""),
  });
  const v = sim.pasarela.verificarAviso(campos, "ipn");
  if (v.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  await comoApi();
  const aviso = await registrarAvisoPasarela("izipay", v, { ahora: pagadoEn });
  await comoApp();
  if (aviso.tipo !== "registrado") throw new Error("El aviso no se guardó.");
  const resultado = await procesarAvisoPago(aviso.id, { ahora: pagadoEn });
  return { ...(await buscarPedido(numero)), resultado };
}
