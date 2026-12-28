// El pedido web contra PostgreSQL, visto con el rol `aspire_api` (docs/modulos/pedido-web.md,
// sección 4, casos de integración; migración 0039). Se prepara todo como la app y, desde ahí, se
// crea y cancela como la API: si el servicio usara una columna sin permiso, la consulta fallaría.
// Requiere `API_DATABASE_URL`. Se corre con `pnpm test:integracion`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { cliente, cuponUso, local, outbox, pedidoWeb, reservaStock, sku } from "@aspire/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { ErrorSeguro } from "../errores";
import { listarCategorias, listarColores, listarGruposTalla } from "../catalogo/maestros";
import { crearProducto } from "../catalogo/productos";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { crearCupon, type EntradaCupon } from "../cupones";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { cambiarEstadoLocal } from "../maestros";
import { prepararPos } from "../pruebas/pos";
import { almacenDeLocal } from "../pruebas/integracion";
import { crearTiendaDePrueba } from "../pruebas/tienda";
import { consultarDisponibilidad } from "./servicio-api";
import {
  actualizarNivelesDePedidosWeb,
  cancelarPedidoWeb,
  crearPedidoWeb,
  limpiarClavesIdempotencia,
  vencerPedidosWeb,
} from "./servicio-pedido-web";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
const sufijo = randomBytes(3).toString("hex").toUpperCase();
const nombreToken = `pedido-web-${sufijo.toLowerCase()}`;
let admin: ActorConDatos;
let tokenId = "";
const usadas = new Set<string>();
// Los SKU de la spec (sección 4) y dos más para las carreras.
let A = "";
let B = "";
let C = "";
let F = ""; // solo en tiendas propias: una abierta con 1 y la cerrada con 5 (RC-22)
let tiendaAbierta = "";
let D = ""; // un solo par en el central
let E = ""; // un solo par en el central, para el límite de 30 minutos
let sinPublicar = "";
let tda1 = "";
let tda2 = "";
let almacenTda1 = "";
let central = "";
let tiendaCerrada = ""; // con stock, pero desactivada (RC-09)

async function comoApp(): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}
async function comoApi(): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}

async function productoConUnSku(precio: string, publicar = true): Promise<string> {
  const grupo = (await listarGruposTalla(admin)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(admin)).find((c) => c.activo);
  const hoja = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `PW${randomBytes(5).toString("hex").toUpperCase()}`;
  const talla = grupo.tallas.find((t) => t.activo);
  const id = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Producto web ${codigo}`,
      descripcion: null,
      categoriaId: hoja.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: talla ? [talla.id] : [],
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: precio,
    },
    null,
  );
  if (publicar) await publicarEnWeb(admin, id, true, null);
  const [fila] = await obtenerDb().select({ id: sku.id }).from(sku).where(eq(sku.productoId, id));
  if (!fila) throw new Error("Falta el SKU.");
  usadas.add(id);
  usadas.add(fila.id);
  return fila.id;
}

async function stock(skuId: string, codigoLocal: string, cantidad: number, costo: string) {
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

async function cupon(cambios: Partial<EntradaCupon>): Promise<string> {
  const codigo = `${cambios.codigo ?? "PW"}${sufijo}${randomInt(100, 999)}`;
  // Los cupones los crea el ERP (rol de la app); la prueba vuelve después al rol de la API.
  await comoApp();
  await crearCupon(
    admin,
    {
      descripcion: "",
      tipo: "porcentaje",
      valor: "10.00",
      alcance: "pedido",
      categoriaId: null,
      marcaId: null,
      canalWeb: true,
      canalTienda: false,
      canalChat: false,
      vigenteDesde: null,
      vigenteHasta: null,
      usosMaximos: null,
      usosPorDocumento: 1,
      compraMinima: null,
      topeDescuento: null,
      ...cambios,
      codigo,
    },
    null,
  );
  await comoApi();
  return codigo;
}

const dni = () => String(randomInt(10_000_000, 99_999_999));

function solicitud(
  lineas: [string, number, string][],
  montos: { envio: string; total: string },
  extra: Record<string, unknown> = {},
) {
  return solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: lineas.map(([skuId, cantidad, p]) => ({
      sku_id: skuId,
      cantidad,
      precio_unitario_esperado: p,
    })),
    cliente: {
      tipo_documento: "dni",
      numero_documento: dni(),
      nombre: "Lucía Prueba",
      correo: "lucia@example.com",
      telefono: "987654321",
      cliente_web_id: randomUUID(),
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega: { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
    costo_envio_esperado: montos.envio,
    total_esperado: montos.total,
    ...extra,
  });
}

beforeAll(async () => {
  ({ admin } = await prepararPos("it.pweb"));
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  const filas = await obtenerDb()
    .select({ id: local.id, codigo: local.codigo })
    .from(local)
    .where(inArray(local.codigo, ["TDA1", "TDA2", "CEN"]));
  tda1 = filas.find((f) => f.codigo === "TDA1")?.id ?? "";
  tda2 = filas.find((f) => f.codigo === "TDA2")?.id ?? "";
  central = filas.find((f) => f.codigo === "CEN")?.id ?? "";
  almacenTda1 = await almacenDeLocal("TDA1");

  A = await productoConUnSku("199.90");
  B = await productoConUnSku("89.90");
  C = await productoConUnSku("19.90");
  D = await productoConUnSku("49.90");
  E = await productoConUnSku("49.90");
  sinPublicar = await productoConUnSku("49.90", false);
  await stock(A, "CEN", 3, "110.00");
  await stock(A, "TDA1", 2, "110.00");
  await stock(A, "TDA2", 1, "110.00");
  await stock(B, "TDA1", 4, "40.00");
  await stock(B, "TDA2", 6, "40.00");
  await stock(C, "CEN", 10, "18.50");
  await stock(D, "CEN", 1, "20.00");
  await stock(E, "CEN", 1, "20.00");
  const cerrada = await crearTiendaDePrueba(admin);
  tiendaCerrada = cerrada.id;
  await stock(B, cerrada.codigo, 5, "40.00");
  const abierta = await crearTiendaDePrueba(admin);
  tiendaAbierta = abierta.id;
  F = await productoConUnSku("49.90");
  await stock(F, abierta.codigo, 1, "20.00");
  await stock(F, cerrada.codigo, 5, "20.00");
  await cambiarEstadoLocal(admin, tiendaCerrada, false, null);
  await comoApi();
});

afterAll(async () => {
  await comoApp();
  if (tiendaAbierta) await cambiarEstadoLocal(admin, tiendaAbierta, false, null);
  if (usadas.size > 0) {
    await obtenerDb()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
  }
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

describe("crear con el rol aspire_api", () => {
  it("la conexión es de aspire_api", async () => {
    const [fila] = await obtenerDb().execute<{ usuario: string }>(
      sql`select current_user as usuario`,
    );
    expect(fila?.usuario).toBe("aspire_api");
  });

  const clave = randomUUID();
  const pw01 = () =>
    solicitud(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
    );
  let primero: ReturnType<typeof pw01>;
  let numero = "";

  it("PW-01 y PW-11: A + B sale de TDA1, envío gratis por monto, total 289.80", async () => {
    primero = pw01();
    const r = await crearPedidoWeb(tokenId, clave, primero);
    expect(r.estado).toBe(201);
    if (r.estado !== 201) return;
    numero = r.cuerpo.pedido_id;
    expect(numero).toMatch(/^PW-\d{6}$/);
    expect(r.cuerpo).toMatchObject({
      descuento: "0.00",
      envio: "0.00",
      motivo_envio: "monto",
      cupon_aplicado: false,
      total: "289.80",
    });
    // La respuesta no dice el almacén ni el costo (110 como valor, no dentro de un uuid).
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/almacen|costo|"110(\.0+)?"/);
  });

  it("PW-31: misma clave y mismo cuerpo devuelve la misma respuesta, sin otro pedido", async () => {
    const r = await crearPedidoWeb(tokenId, clave, primero);
    expect(r.estado).toBe(201);
    if (r.estado === 201) expect(r.cuerpo.pedido_id).toBe(numero);
  });

  it("PW-32: misma clave con otro cuerpo es clave_reutilizada", async () => {
    const otro = { ...primero, total_esperado: "289.79" };
    const r = await crearPedidoWeb(tokenId, clave, otro);
    expect(r).toMatchObject({ estado: 422, cuerpo: { error: "clave_reutilizada" } });
  });

  it("PW-35: otro intento del mismo pedido de la tienda es pedido_ya_existe", async () => {
    const r = await crearPedidoWeb(tokenId, randomUUID(), primero);
    expect(r).toMatchObject({
      estado: 409,
      cuerpo: { error: "pedido_ya_existe", detalle: { pedido_id: numero } },
    });
  });

  it("PW-29 y PW2: la API no puede leer datos personales ni la tabla cliente", async () => {
    await expect(obtenerDb().select({ n: pedidoWeb.nombre }).from(pedidoWeb)).rejects.toThrow();
    await expect(obtenerDb().select({ id: cliente.id }).from(cliente)).rejects.toThrow();
  });

  it("guarda la reserva en TDA1 por 30 minutos y no crea la ficha del cliente", async () => {
    await comoApp();
    const [p] = await obtenerDb()
      .select({
        id: pedidoWeb.id,
        venceEn: pedidoWeb.venceEn,
        createdAt: pedidoWeb.createdAt,
        niveles: pedidoWeb.nivelesPendientes,
      })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.numero, numero));
    expect(p?.niveles).toBe(true);
    expect((p?.venceEn.getTime() ?? 0) - (p?.createdAt.getTime() ?? 0)).toBe(30 * 60_000);
    const reservas = await obtenerDb()
      .select({ almacenId: reservaStock.almacenId, cantidad: reservaStock.cantidad })
      .from(reservaStock)
      .where(and(eq(reservaStock.origen, "pedido_web"), eq(reservaStock.origenId, p?.id ?? "")));
    expect(reservas).toHaveLength(2);
    expect(reservas.every((r) => r.almacenId === almacenTda1)).toBe(true);
    const fichas = await obtenerDb()
      .select({ id: cliente.id })
      .from(cliente)
      .where(eq(cliente.numeroDocumento, primero.cliente.numero_documento));
    expect(fichas).toHaveLength(0);
    await comoApi();
  });
});

describe("respuestas de negocio", () => {
  it("PW-02 y PW-34: precio cambiado: 409 con los vigentes, sin reservar; repetido, igual", async () => {
    const clave = randomUUID();
    const s = solicitud([[C, 1, "18.90"]], { envio: "10.00", total: "28.90" });
    const r = await crearPedidoWeb(tokenId, clave, s);
    expect(r).toMatchObject({
      estado: 409,
      cuerpo: {
        error: "precio_cambio",
        detalle: {
          lineas: [{ sku_id: C, precio_unitario: "19.90" }],
          envio: "10.00",
          total: "29.90",
        },
      },
    });
    expect(await crearPedidoWeb(tokenId, clave, s)).toEqual(r);
  });

  it("PW-05: VERANO10 en A: descuento 19.99, envío 10.00 y total 189.91; reserva el uso", async () => {
    const codigo = await cupon({ codigo: "VERANO" });
    const s = solicitud([[A, 1, "199.90"]], { envio: "10.00", total: "189.91" }, { cupon: codigo });
    const r = await crearPedidoWeb(tokenId, randomUUID(), s);
    expect(r).toMatchObject({
      estado: 201,
      cuerpo: {
        descuento: "19.99",
        envio: "10.00",
        cupon_aplicado: true,
        total: "189.91",
        lineas: [{ descuento: "19.99", total: "179.91", participa_cupon: true }],
      },
    });
    // PW-21: el mismo DNI no lo vuelve a usar.
    const otra = solicitud(
      [[A, 1, "199.90"]],
      { envio: "10.00", total: "189.91" },
      {
        cupon: codigo,
        cliente: s.cliente,
      },
    );
    expect(await crearPedidoWeb(tokenId, randomUUID(), otra)).toMatchObject({
      estado: 422,
      cuerpo: { error: "cupon_invalido" },
    });
  });

  it("PW-20: un cupón solo de caja es cupon_invalido", async () => {
    const codigo = await cupon({ codigo: "CAJA", canalWeb: false, canalTienda: true });
    const s = solicitud([[C, 1, "19.90"]], { envio: "10.00", total: "29.90" }, { cupon: codigo });
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 422,
      cuerpo: { error: "cupon_invalido" },
    });
  });

  it("PW-24: despacho a Loreto (sin zona) es envio_sin_cobertura", async () => {
    const s = solicitud(
      [[C, 1, "19.90"]],
      { envio: "0.00", total: "19.90" },
      {
        entrega: { tipo: "despacho", direccion: "Jr. Próspero 100", ubigeo: "160101" },
      },
    );
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 422,
      cuerpo: { error: "envio_sin_cobertura" },
    });
  });

  it("PW-27: un SKU sin publicar es sku_no_disponible", async () => {
    const s = solicitud([[sinPublicar, 1, "49.90"]], { envio: "10.00", total: "59.90" });
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 422,
      cuerpo: { error: "sku_no_disponible" },
    });
  });

  it("PW-26: factura con RUC de dígito errado es solicitud_invalida y no se guarda la clave", async () => {
    const clave = randomUUID();
    const s = solicitud(
      [[C, 1, "19.90"]],
      { envio: "10.00", total: "29.90" },
      {
        cliente: {
          tipo_documento: "ruc",
          numero_documento: "20100047219",
          nombre: "Deportes SAC",
          correo: "compras@example.com",
          telefono: "987654321",
          cliente_web_id: randomUUID(),
          consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
        },
        comprobante: { tipo: "factura", razon_social: "Deportes SAC" },
      },
    );
    expect(await crearPedidoWeb(tokenId, clave, s)).toMatchObject({
      estado: 422,
      cuerpo: { error: "solicitud_invalida" },
    });
    // Corregido el RUC, la misma clave sirve (el 422 de formato no se guardó).
    const bien = { ...s, cliente: { ...s.cliente, numero_documento: "20100047218" } };
    expect((await crearPedidoWeb(tokenId, clave, bien)).estado).toBe(201);
  });

  it("PW-09: recojo de B en TDA1: envío 0.00 por recojo", async () => {
    const s = solicitud(
      [[B, 1, "89.90"]],
      { envio: "0.00", total: "89.90" },
      {
        entrega: { tipo: "recojo", local_id: tda1 },
      },
    );
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 201,
      cuerpo: { motivo_envio: "recojo", envio: "0.00" },
    });
  });

  it("PW-15: recojo en TDA2 de la unidad guardada: sin_stock aunque el central tenga", async () => {
    const s = solicitud(
      [[A, 1, "199.90"]],
      { envio: "0.00", total: "199.90" },
      {
        entrega: { tipo: "recojo", local_id: tda2 },
      },
    );
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 409,
      cuerpo: { error: "sin_stock" },
    });
  });

  it("RC-09 y RC-10: ni una tienda desactivada ni el central admiten recojo", async () => {
    for (const localId of [tiendaCerrada, central]) {
      const s = solicitud(
        [[B, 1, "89.90"]],
        { envio: "0.00", total: "89.90" },
        { entrega: { tipo: "recojo", local_id: localId } },
      );
      expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toEqual({
        estado: 422,
        cuerpo: { error: "solicitud_invalida", mensaje: "Ese local no admite recojo." },
      });
      // Ni pedido ni, por lo tanto, reserva: la reserva cuelga del pedido.
      const pedidos = await obtenerDb()
        .select({ id: pedidoWeb.id })
        .from(pedidoWeb)
        .where(eq(pedidoWeb.pedidoTiendaId, s.pedido_tienda_id));
      expect(pedidos).toEqual([]);
    }
  });

  it("RC-22 y RC-23: el stock de una tienda desactivada no se vende ni se anuncia", async () => {
    const consulta = await consultarDisponibilidad([{ skuId: F, cantidad: 1 }]);
    expect(consulta.lineas).toMatchObject([{ skuId: F, nivel: "agotado" }]);
    expect(consulta.cabeEnUnAlmacen).toBe(false);

    const s = solicitud([[F, 1, "49.90"]], { envio: "10.00", total: "59.90" });
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 409,
      cuerpo: { error: "sin_stock" },
    });
    // Ni pedido ni, por lo tanto, reserva: la reserva cuelga del pedido.
    const pedidos = await obtenerDb()
      .select({ id: pedidoWeb.id })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.pedidoTiendaId, s.pedido_tienda_id));
    expect(pedidos).toEqual([]);
  });

  it("PW-11b: 2 A + 1 B: nadie tiene todo: sin_almacen_unico", async () => {
    const s = solicitud(
      [
        [A, 2, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "489.70" },
    );
    expect(await crearPedidoWeb(tokenId, randomUUID(), s)).toMatchObject({
      estado: 409,
      cuerpo: { error: "sin_almacen_unico" },
    });
  });
});

describe("carreras", () => {
  it("PW-17: dos pedidos a la vez del último D: uno 201 y el otro sin_stock", async () => {
    const a = solicitud([[D, 1, "49.90"]], { envio: "10.00", total: "59.90" });
    const b = solicitud([[D, 1, "49.90"]], { envio: "10.00", total: "59.90" });
    const r = await Promise.all([
      crearPedidoWeb(tokenId, randomUUID(), a),
      crearPedidoWeb(tokenId, randomUUID(), b),
    ]);
    expect(r.map((x) => x.estado).sort()).toEqual([201, 409]);
    expect(r.find((x) => x.estado === 409)?.cuerpo).toMatchObject({ error: "sin_stock" });
  });

  it("PW-22: dos pedidos a la vez con el último uso del cupón: gana uno", async () => {
    const codigo = await cupon({ codigo: "ULTIMO", usosMaximos: 1, usosPorDocumento: null });
    const pedido = () =>
      solicitud([[C, 1, "19.90"]], { envio: "10.00", total: "27.91" }, { cupon: codigo });
    const r = await Promise.all([
      crearPedidoWeb(tokenId, randomUUID(), pedido()),
      crearPedidoWeb(tokenId, randomUUID(), pedido()),
    ]);
    expect(r.map((x) => x.estado).sort()).toEqual([201, 422]);
  });

  it("PW-33: la misma clave dos veces a la vez: un solo pedido y la misma respuesta", async () => {
    const clave = randomUUID();
    const s = solicitud([[C, 1, "19.90"]], { envio: "10.00", total: "29.90" });
    const [x, y] = await Promise.all([
      crearPedidoWeb(tokenId, clave, s),
      crearPedidoWeb(tokenId, clave, s),
    ]);
    expect(x).toEqual(y);
    expect(x?.estado).toBe(201);
  });
});

describe("vencer, cancelar y limpiar", () => {
  let numero = "";

  it("PW-18: la reserva vale a los 29:59 y a los 30:00 el stock ya está libre", async () => {
    // Se crea ahora: en una base recién sembrada (CI) el tarifario y los precios son de hace segundos.
    const creado = new Date();
    const s = solicitud([[E, 1, "49.90"]], { envio: "10.00", total: "59.90" });
    const r = await crearPedidoWeb(tokenId, randomUUID(), s, { ahora: creado });
    expect(r.estado).toBe(201);
    if (r.estado === 201) numero = r.cuerpo.pedido_id;
    const en = (ms: number) => ({ ahora: new Date(creado.getTime() + ms) });
    expect(
      (await consultarDisponibilidad([{ skuId: E, cantidad: 1 }], en(29 * 60_000 + 59_000)))
        .cabeEnUnAlmacen,
    ).toBe(false);
    expect(
      (await consultarDisponibilidad([{ skuId: E, cantidad: 1 }], en(30 * 60_000))).cabeEnUnAlmacen,
    ).toBe(true);
  });

  it("PW-40 y PW-41: cancelar libera la reserva; cancelar otra vez responde igual", async () => {
    expect(await cancelarPedidoWeb(numero, "abandono")).toEqual({
      pedidoId: numero,
      estado: "cancelado",
    });
    expect(await cancelarPedidoWeb(numero, "pago_rechazado")).toEqual({
      pedidoId: numero,
      estado: "cancelado",
    });
    expect((await consultarDisponibilidad([{ skuId: E, cantidad: 1 }])).cabeEnUnAlmacen).toBe(true);
  });

  it("PW-44: un número que no existe es PEDIDO_NO_EXISTE", async () => {
    await expect(cancelarPedidoWeb("PW-999999", "abandono")).rejects.toMatchObject({
      codigo: "PEDIDO_NO_EXISTE",
    });
  });

  it("PW-42 y PW-23: un pedido vencido responde vencido; la tarea libera reserva y cupón", async () => {
    const codigo = await cupon({ codigo: "VENCE" });
    const s = solicitud([[C, 1, "19.90"]], { envio: "10.00", total: "27.91" }, { cupon: codigo });
    // Se crea ahora y se mira 31 minutos después (el tarifario de la prueba es de hoy).
    const r = await crearPedidoWeb(tokenId, randomUUID(), s);
    expect(r.estado).toBe(201);
    const despues = new Date(Date.now() + 31 * 60_000);
    const vencido = r.estado === 201 ? r.cuerpo.pedido_id : "";
    expect(await cancelarPedidoWeb(vencido, "abandono", { ahora: despues })).toEqual({
      pedidoId: vencido,
      estado: "vencido",
    });

    await comoApp();
    const leer = async () => {
      const [fila] = await obtenerDb()
        .select({ id: pedidoWeb.id, estado: pedidoWeb.estado })
        .from(pedidoWeb)
        .where(eq(pedidoWeb.numero, vencido));
      return fila;
    };
    // Con hora futura la tarea vencería también los pedidos de los archivos que corren a la vez.
    const soloPedidos = [(await leer())?.id ?? ""];
    expect(await vencerPedidosWeb({ ahora: despues, soloPedidos })).toEqual({ pedidos: 1 });
    const p = await leer();
    expect(p?.estado).toBe("vencido");
    const [uso] = await obtenerDb()
      .select({ estado: cuponUso.estado })
      .from(cuponUso)
      .where(eq(cuponUso.pedidoWebId, p?.id ?? ""));
    expect(uso?.estado).toBe("liberado");
    const [reserva] = await obtenerDb()
      .select({ estado: reservaStock.estado })
      .from(reservaStock)
      .where(and(eq(reservaStock.origen, "pedido_web"), eq(reservaStock.origenId, p?.id ?? "")));
    expect(reserva?.estado).toBe("vencida");
    await comoApi();
    // Con el uso liberado, el mismo DNI vuelve a usar el cupón.
    const otra = solicitud(
      [[C, 1, "19.90"]],
      { envio: "10.00", total: "27.91" },
      {
        cupon: codigo,
        cliente: s.cliente,
      },
    );
    expect((await crearPedidoWeb(tokenId, randomUUID(), otra)).estado).toBe(201);
  });

  it("la tarea recalcula el nivel de los pedidos pendientes y los deja al día", async () => {
    await comoApp();
    for (let i = 0; i < 20; i++) {
      if ((await actualizarNivelesDePedidosWeb()).pedidos === 0) break;
    }
    const [fila] = await obtenerDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(pedidoWeb)
      // Solo los de este archivo: otros crean pedidos web a la vez.
      .where(and(eq(pedidoWeb.nivelesPendientes, true), eq(pedidoWeb.tokenId, tokenId)));
    expect(fila?.n).toBe(0);
    await comoApi();
  });

  it("PW-36: la tarea diaria borra las claves de más de 30 días", async () => {
    await comoApp();
    const en31 = new Date(Date.now() + 31 * 24 * 3_600_000);
    expect((await limpiarClavesIdempotencia({ ahora: en31 })).claves).toBeGreaterThan(0);
    await comoApi();
  });
});

describe("logs", () => {
  it("PW-45: un error de PostgreSQL al guardar sale sin el DNI ni el teléfono, con el pedido de la tienda", async () => {
    const s = solicitud([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" });
    // Un id de clienta que la base rechaza (no es uuid): el error de Drizzle traería los parámetros.
    const malo = { ...s, cliente: { ...s.cliente, cliente_web_id: "no-es-un-uuid" } };
    const error = await crearPedidoWeb(tokenId, randomUUID(), malo).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ErrorSeguro);
    const texto = `${String((error as Error).message)}\n${String((error as Error).stack)}`;
    expect(texto).toContain("22P02");
    expect(texto).toContain(s.pedido_tienda_id);
    expect(texto).not.toContain(s.cliente.numero_documento);
    expect(texto).not.toContain("987654321");
    expect(texto).not.toContain("Lucía");
    expect((error as Error).cause).toBeUndefined();
  });
});

describe("disponibilidad con cupón (sección 7.6; tienda.md 9.4)", () => {
  const usosDe = async (codigo: string) => {
    await comoApp();
    const filas = await obtenerDb().execute<{ n: number }>(sql`
      select count(*)::int as n from erp.cupon_uso u join erp.cupon c on c.id = u.cupon_id
       where c.codigo = ${codigo.toUpperCase()}`);
    await comoApi();
    return filas[0]?.n ?? -1;
  };

  it("PW-54: VERANO10 en A sin documento: descuento 19.99 en la línea y en el cupón; no reserva uso", async () => {
    const codigo = await cupon({ codigo: "PRUEBA" });
    const r = await consultarDisponibilidad([{ skuId: A, cantidad: 1 }], {
      cupon: { codigo, documento: null },
    });
    expect(r.lineas).toEqual([
      expect.objectContaining({ skuId: A, descuento: "19.99", participaCupon: true }),
    ]);
    expect(r.cupon).toEqual({ tipo: "descuento", descuento: "19.99" });
    expect(await usosDe(codigo)).toBe(0);
  });

  it("PW-55: con el documento de quien ya lo usó es CUPON_YA_USADO; sin documento, se calcula", async () => {
    const codigo = await cupon({ codigo: "USADO" });
    const s = solicitud([[A, 1, "199.90"]], { envio: "10.00", total: "189.91" }, { cupon: codigo });
    expect((await crearPedidoWeb(tokenId, randomUUID(), s)).estado).toBe(201);
    const documento = { tipo: "1", numero: s.cliente.numero_documento };
    await expect(
      consultarDisponibilidad([{ skuId: A, cantidad: 1 }], { cupon: { codigo, documento } }),
    ).rejects.toMatchObject({ codigo: "CUPON_YA_USADO" });
    const sin = await consultarDisponibilidad([{ skuId: A, cantidad: 1 }], {
      cupon: { codigo, documento: null },
    });
    expect(sin.cupon).toEqual({ tipo: "descuento", descuento: "19.99" });
  });

  it("PW-56: un cupón de envío gratis responde su tipo, sin descuento en las líneas", async () => {
    const codigo = await cupon({ codigo: "ENVIO", tipo: "envio_gratis", valor: null });
    const r = await consultarDisponibilidad([{ skuId: C, cantidad: 1 }], {
      cupon: { codigo, documento: null },
    });
    expect(r.cupon).toEqual({ tipo: "envio_gratis", descuento: "0.00" });
    expect(r.lineas[0]).toMatchObject({ descuento: "0.00", participaCupon: false });
  });

  it("PW-57: un cupón solo de caja es CUPON_CANAL", async () => {
    const codigo = await cupon({ codigo: "SOLOCAJA", canalWeb: false, canalTienda: true });
    await expect(
      consultarDisponibilidad([{ skuId: C, cantidad: 1 }], { cupon: { codigo, documento: null } }),
    ).rejects.toMatchObject({ codigo: "CUPON_CANAL" });
  });
});
