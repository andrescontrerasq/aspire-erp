// Apoyo de las pruebas de integración de los pedidos por mensaje (E5b): usuarios demo, clientes,
// SKUs con precio y stock, y pedidos ya enviados a pago. Solo para pruebas; las prepara el
// `beforeAll` de cada archivo.
import { obtenerDb } from "@aspire/db";
import { cliente, empresa, listaPrecio, local, precio, sku } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import type { ActorConDatos } from "../acceso/servicio";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import {
  crearProveedor,
  crearOrden,
  enviarOrdenALiberacion,
  liberarOrden,
  recibirOrden,
} from "../compras";
import {
  confirmarPago,
  crearPedido,
  enviarAPago,
  obtenerPedido,
  type DatosPedido,
} from "../pedidos";
import {
  actorDemo,
  almacenDeLocal,
  crearSkuDePrueba,
  rucAlAzar,
  vigenteHaceUnMinuto,
} from "./integracion";

export interface ContextoPedidos {
  admin: ActorConDatos;
  operaciones: ActorConDatos;
  online: ActorConDatos;
  encargada: ActorConDatos;
  vendedora: ActorConDatos;
  gerente: ActorConDatos;
  almacenCentral: string;
  almacenTda1: string;
  tda1: string;
  /** Cliente con DNI. */
  clienteId: string;
  /** Cliente con RUC y dirección (para facturas). */
  clienteRucId: string;
  /** El cliente VARIOS (sin documento). */
  clienteVariosId: string;
}

/** Usuarios, almacenes y clientes de prueba; deja los números de Yape y Plin de Empresa puestos. */
export async function prepararPedidos(): Promise<ContextoPedidos> {
  const db = obtenerDb();
  const [admin, operaciones, online, encargada, vendedora, gerente] = await Promise.all([
    actorDemo("demo.admin"),
    actorDemo("demo.operaciones"),
    actorDemo("demo.ventas_online"),
    actorDemo("demo.encargada"),
    actorDemo("demo.vendedora"),
    actorDemo("demo.gerente"),
  ]);
  const [t] = await db.select({ id: local.id }).from(local).where(eq(local.codigo, "TDA1"));
  if (!t) throw new Error("Falta TDA1: corre pnpm db:seed:demo.");
  await db.update(empresa).set({ yapeNumero: "987654321", plinNumero: "912345678" });
  const [varios] = await db
    .select({ id: cliente.id })
    .from(cliente)
    .where(eq(cliente.tipoDocumento, "0"));
  if (!varios) throw new Error("Falta el cliente VARIOS: corre pnpm db:seed.");
  const dni = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const ruc = rucAlAzar();
  const [conDni, conRuc] = await db
    .insert(cliente)
    .values([
      { tipoDocumento: "1", numeroDocumento: dni, nombre: `Cliente ${dni}`, createdBy: admin.id },
      {
        tipoDocumento: "6",
        numeroDocumento: ruc,
        nombre: `EMPRESA ${ruc} S.A.C.`,
        direccion: "Av. Ficticia 123, Lima",
        createdBy: admin.id,
      },
    ])
    .returning({ id: cliente.id });
  if (!conDni || !conRuc) throw new Error("No se crearon los clientes de prueba.");
  return {
    admin,
    operaciones,
    online,
    encargada,
    vendedora,
    gerente,
    almacenCentral: await almacenDeLocal("CEN"),
    almacenTda1: await almacenDeLocal("TDA1"),
    tda1: t.id,
    clienteId: conDni.id,
    clienteRucId: conRuc.id,
    clienteVariosId: varios.id,
  };
}

/** Ingreso de stock de prueba al costo dado (sin IGV), aprobado por el admin. */
export async function cargarStock(
  skuId: string,
  codigoLocal: "CEN" | "TDA1",
  cantidad: number,
  costo = "20.000000",
): Promise<void> {
  const [fila] = await obtenerDb()
    .select({ codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: fila?.codigo ?? "",
    codigoLocal,
    cantidad,
    costo,
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
}

/** Precio en la lista base (con IGV) para un SKU de prueba. */
export async function ponerPrecio(skuId: string, monto: string, creadorId: string): Promise<void> {
  const db = obtenerDb();
  const [base] = await db
    .select({ id: listaPrecio.id })
    .from(listaPrecio)
    .where(eq(listaPrecio.tipo, "base"));
  if (!base) throw new Error("Falta la lista base.");
  await db.insert(precio).values({
    listaPrecioId: base.id,
    skuId,
    cantidadMinima: 1,
    precio: monto,
    vigenteDesde: vigenteHaceUnMinuto(),
    createdBy: creadorId,
  });
}

/** SKU nuevo con precio base (con IGV, S/ 59.90 por defecto) y stock en el central y en TDA1. */
export async function skuConStock(
  ctx: ContextoPedidos,
  datos: { centro: number; tienda?: number; costo?: string; precio?: string },
): Promise<string> {
  const skuId = await crearSkuDePrueba(ctx.admin.id);
  await ponerPrecio(skuId, datos.precio ?? "59.90", ctx.admin.id);
  if (datos.centro > 0) await cargarStock(skuId, "CEN", datos.centro, datos.costo);
  if ((datos.tienda ?? 0) > 0) await cargarStock(skuId, "TDA1", datos.tienda ?? 0, datos.costo);
  return skuId;
}

/** Pedido de despacho desde el central, con envío de S/ 11.80 (con IGV). */
export function pedidoBase(
  ctx: ContextoPedidos,
  lineas: [string, number][],
  extra: Partial<DatosPedido> = {},
): DatosPedido {
  return {
    canal: "whatsapp",
    clienteId: ctx.clienteId,
    tipoComprobante: "03",
    entrega: "despacho",
    localRecojoId: null,
    almacenOrigenId: ctx.almacenCentral,
    nombre: "Rosa Quispe",
    telefono: "999111222",
    direccion: "Av. Arequipa 1234",
    distrito: "Lince",
    costoEnvio: "11.80",
    lineas: lineas.map(([skuId, cantidad]) => ({ skuId, cantidad })),
    ...extra,
  };
}

/** Un pedido armado por `ventas_online` y enviado a pago (con su reserva). */
export async function pedidoEsperandoPago(
  ctx: ContextoPedidos,
  lineas: [string, number][],
  extra: Partial<DatosPedido> = {},
  ahora?: Date,
): Promise<string> {
  const id = await crearPedido(ctx.online, pedidoBase(ctx, lineas, extra), null);
  await enviarAPago(ctx.online, id, null, ahora ? { ahora } : {});
  return id;
}

let operacion = Math.floor(Date.now() % 1_000_000);
/** Número de operación único para cada pago de prueba. */
export function numeroOperacionNuevo(): string {
  operacion += 1;
  return `OP${String(Date.now())}${String(operacion)}`;
}

/**
 * Una compra recibida en el central (cambia el costo promedio de verdad, por el camino de
 * compras): `cantidad` unidades a `valorUnitario` (sin IGV).
 */
export async function ingresarCompra(
  ctx: ContextoPedidos,
  skuId: string,
  cantidad: number,
  valorUnitario: string,
): Promise<void> {
  const compras = await actorDemo("demo.compras");
  const ruc = rucAlAzar();
  const { id: proveedorId } = await crearProveedor(
    ctx.admin,
    {
      ruc,
      razonSocial: `Proveedor de prueba ${ruc}`,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );
  const { id } = await crearOrden(
    compras,
    {
      proveedorId,
      almacenDestinoId: ctx.almacenCentral,
      fecha: "2026-11-14",
      conCreditoFiscal: true,
      observacion: "",
      lineas: [
        {
          skuId,
          cantidad,
          afectacionIgv: "10",
          precio: { tipo: "valor_unitario", monto: valorUnitario },
        },
      ],
    },
    null,
  );
  const { nivelesRequeridos } = await enviarOrdenALiberacion(compras, id, null);
  for (const quien of [ctx.operaciones, ctx.admin, ctx.gerente].slice(0, nivelesRequeridos)) {
    await liberarOrden(quien, id, null);
  }
  await recibirOrden(ctx.admin, { ordenId: id, lecturas: [{ skuId, cantidad }] }, null);
}

/** El gerente confirma el pago exacto del pedido por Yape: lo deja `pagado`. */
export async function pagarPedido(ctx: ContextoPedidos, pedidoId: string) {
  const { totales } = await obtenerPedido(ctx.admin, pedidoId);
  return confirmarPago(
    ctx.gerente,
    pedidoId,
    {
      medio: "yape",
      numeroOperacion: numeroOperacionNuevo(),
      monto: totales.total,
      pagadoEn: new Date(),
    },
    null,
  );
}

/** Un pedido armado por `ventas_online`, enviado a pago y ya pagado. */
export async function pedidoPagado(
  ctx: ContextoPedidos,
  lineas: [string, number][],
  extra: Partial<DatosPedido> = {},
): Promise<{ pedidoId: string; ventaId: string; comprobanteId: string }> {
  const pedidoId = await pedidoEsperandoPago(ctx, lineas, extra);
  const r = await pagarPedido(ctx, pedidoId);
  return { pedidoId, ventaId: r.ventaId, comprobanteId: r.comprobanteId };
}
