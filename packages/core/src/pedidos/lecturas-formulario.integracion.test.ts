// Las lecturas del formulario de pedido por mensaje (entrega C1b): disponible por almacén,
// cotización, búsqueda de la cliente y almacenes de origen. Todas son de solo lectura y no
// muestran costos. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { politicaDescuento } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import { aTexto, dividir, monto, multiplicar, sumar } from "../dinero";
import { buscarClientesParaPedido, registrarClienteParaPedido } from "../clientes";
import { actorDemo } from "../pruebas/integracion";
import { pedidoBase, prepararPedidos, skuConStock, type ContextoPedidos } from "../pruebas/pedidos";
import {
  almacenesParaPedido,
  cancelarPedido,
  cotizarPedido,
  crearPedido,
  disponiblePorAlmacen,
  enviarAPago,
  obtenerPedido,
} from ".";

const HORA = 3_600_000;
let ctx: ContextoPedidos;

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

const dniAlAzar = () => String(randomInt(10_000_000, 99_999_999));

describe("disponible por almacén", () => {
  it("existencia menos reservas activas, por almacén, sin costos", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, tienda: 4 });
    const id = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 3]]), null);
    await enviarAPago(ctx.online, id, null);

    const filas = await disponiblePorAlmacen(ctx.online, [skuId]);
    const central = filas.find((f) => f.almacenId === ctx.almacenCentral);
    const tienda = filas.find((f) => f.almacenId === ctx.almacenTda1);
    expect(central).toMatchObject({ skuId, existencia: 10, reservado: 3, disponible: 7 });
    expect(tienda).toMatchObject({ skuId, existencia: 4, reservado: 0, disponible: 4 });
    for (const f of filas) {
      expect(Object.keys(f).join(",")).not.toMatch(/costo|valor/);
    }
  });

  it("una reserva vencida o cancelada ya no aparta nada", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const vencida = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 2]]), null);
    await enviarAPago(ctx.online, vencida, null, { ahora: new Date(Date.now() - 4 * HORA) });
    const cancelada = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 2]]), null);
    await enviarAPago(ctx.online, cancelada, null);
    await cancelarPedido(ctx.online, cancelada, "Ya no lo quiere", null);
    const central = (await disponiblePorAlmacen(ctx.online, [skuId])).find(
      (f) => f.almacenId === ctx.almacenCentral,
    );
    expect(central).toMatchObject({ existencia: 5, reservado: 0, disponible: 5 });
  });

  it("un SKU sin stock en un almacén aparece con cero, y el tránsito no aparece", async () => {
    const skuId = await skuConStock(ctx, { centro: 3 });
    const filas = await disponiblePorAlmacen(ctx.online, [skuId]);
    expect(filas.find((f) => f.almacenId === ctx.almacenTda1)).toMatchObject({
      existencia: 0,
      disponible: 0,
    });
    expect(filas.every((f) => f.almacenNombre !== "En tránsito")).toBe(true);
  });

  it("lo ven quienes tienen stock.ver; el contador no", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    await expect(disponiblePorAlmacen(ctx.gerente, [skuId])).resolves.toBeDefined();
    const contador = await actorDemo("demo.contador");
    await expect(disponiblePorAlmacen(contador, [skuId])).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });
});

describe("cotizar el pedido", () => {
  it("da lo mismo que guarda crearPedido: precios, IGV redondeado y total con envío", async () => {
    const a = await skuConStock(ctx, { centro: 10 });
    const b = await skuConStock(ctx, { centro: 10, precio: "33.30" });
    const lineas: [string, number][] = [
      [a, 2],
      [b, 5],
    ];
    const cotizado = await cotizarPedido(ctx.online, {
      clienteId: ctx.clienteId,
      costoEnvio: "10.00",
      lineas: lineas.map(([skuId, cantidad]) => ({ skuId, cantidad })),
    });
    const id = await crearPedido(
      ctx.online,
      pedidoBase(ctx, lineas, { costoEnvio: "10.00" }),
      null,
    );
    const guardado = await obtenerPedido(ctx.online, id);
    expect(cotizado.totales).toEqual(guardado.totales);
    expect(cotizado.lineas.map((l) => [l.skuId, l.cantidad, l.precioUnitario, l.total])).toEqual(
      guardado.lineas.map((l) => [l.skuId, l.cantidad, l.precioUnitario, l.total]),
    );
  });

  it("sirve a medio llenar: sin datos de entrega ni cliente, y sin guardar nada", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const c = await cotizarPedido(ctx.online, {
      clienteId: null,
      costoEnvio: "0",
      lineas: [{ skuId, cantidad: 1 }],
    });
    expect(c.totales).toMatchObject({ productos: "59.90", envio: "0.00", total: "59.90" });
    // El SKU es nuevo: solo un pedido guardado por esta cotización podría llevarlo.
    const [guardados] = await obtenerDb().execute<{ n: number }>(sql`
      select count(*)::int as n from erp.pedido_mensaje_linea where sku_id = ${skuId}`);
    expect(guardados?.n).toBe(0);
  });

  it("un SKU repetido, sin líneas o un envío mal escrito se rechazan", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const base = { clienteId: null, costoEnvio: "0" };
    await expect(
      cotizarPedido(ctx.online, {
        ...base,
        lineas: [
          { skuId, cantidad: 1 },
          { skuId, cantidad: 2 },
        ],
      }),
    ).rejects.toMatchObject({ codigo: "SKU_REPETIDO" });
    await expect(cotizarPedido(ctx.online, { ...base, lineas: [] })).rejects.toMatchObject({
      codigo: "SIN_LINEAS",
    });
    await expect(
      cotizarPedido(ctx.online, {
        ...base,
        costoEnvio: "11,8",
        lineas: [{ skuId, cantidad: 1 }],
      }),
    ).rejects.toBeDefined();
  });

  it("avisa que requiere aprobación: descuento en el tope exacto no, el siguiente paso de S/ 0.10 sí", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, precio: "100.00" });
    const [fila] = await obtenerDb()
      .select({ tope: politicaDescuento.porcentajeMaximo })
      .from(politicaDescuento)
      .where(eq(politicaDescuento.rol, "vendedora"));
    const tope = fila?.tope ?? "5.00";
    // Sobre S/ 100.00, el tope en soles es el mismo número que el porcentaje.
    const exacto = aTexto(multiplicar(monto("100.00"), dividir(monto(tope), monto("100"))));
    // El total de la línea sube al múltiplo de S/ 0.10 más cercano (así el saldo se completa con
    // monedas), así que un céntimo por encima se absorbe: lo siguiente que se distingue son S/ 0.10.
    const encima = aTexto(sumar(monto(exacto), monto("0.10")));
    const cotizar = (descuento: string) =>
      cotizarPedido(ctx.online, {
        clienteId: null,
        costoEnvio: "0",
        lineas: [
          {
            skuId,
            cantidad: 1,
            descuento: { tipo: "monto", valor: descuento },
            motivo: "cliente_frecuente",
          },
        ],
      });
    expect((await cotizar(exacto)).lineas[0]?.requiereAprobacion).toBe(false);
    expect((await cotizar(encima)).lineas[0]?.requiereAprobacion).toBe(true);
    const sinDescuento = await cotizarPedido(ctx.online, {
      clienteId: null,
      costoEnvio: "0",
      lineas: [{ skuId, cantidad: 1 }],
    });
    expect(sinDescuento.lineas[0]?.requiereAprobacion).toBe(false);
  });

  it("un descuento en porcentaje se convierte a monto igual que en el pedido", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, precio: "100.00" });
    const c = await cotizarPedido(ctx.online, {
      clienteId: null,
      costoEnvio: "0",
      lineas: [
        {
          skuId,
          cantidad: 1,
          descuento: { tipo: "porcentaje", valor: "5" },
          motivo: "cliente_frecuente",
        },
      ],
    });
    expect(c.lineas[0]).toMatchObject({ descuento: "5.00", total: "95.00" });
  });

  it("con el almacén de origen avisa también de una venta bajo el costo, sin decir cuál es el costo", async () => {
    // Costo S/ 20 sin IGV y precio de S/ 20.00 con IGV (valor 16.95): queda bajo el costo.
    const skuId = await skuConStock(ctx, { centro: 10, costo: "20.000000", precio: "20.00" });
    const entrada = {
      clienteId: null,
      costoEnvio: "0",
      lineas: [{ skuId, cantidad: 1 }],
    };
    const conAlmacen = await cotizarPedido(ctx.online, {
      ...entrada,
      almacenOrigenId: ctx.almacenCentral,
    });
    expect(conAlmacen.lineas[0]?.requiereAprobacion).toBe(true);
    expect(JSON.stringify(conAlmacen)).not.toMatch(/costo(Unitario|Promedio)|20\.000000/);
    // Sin saber de qué almacén sale, solo se puede juzgar el descuento.
    expect((await cotizarPedido(ctx.online, entrada)).lineas[0]?.requiereAprobacion).toBe(false);
  });

  it("lo hacen quienes pueden armar pedidos; la vendedora de tienda y el gerente no", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    const entrada = { clienteId: null, costoEnvio: "0", lineas: [{ skuId, cantidad: 1 }] };
    await expect(cotizarPedido(ctx.operaciones, entrada)).resolves.toBeDefined();
    await expect(cotizarPedido(ctx.vendedora, entrada)).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(cotizarPedido(ctx.gerente, entrada)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });
});

describe("buscar a la cliente por documento", () => {
  it("encuentra por el número exacto y trae lo que precarga la entrega", async () => {
    const dni = dniAlAzar();
    const creada = await registrarClienteParaPedido(ctx.online, {
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: "Rosa Quispe",
      direccion: "Av. Arequipa 1234",
      telefono: "999111222",
      email: null,
      aceptaMarketing: false,
    });
    const encontrados = await buscarClientesParaPedido(ctx.online, dni);
    expect(encontrados).toEqual([
      {
        id: creada.id,
        tipoDocumento: "1",
        numeroDocumento: dni,
        nombre: "Rosa Quispe",
        direccion: "Av. Arequipa 1234",
        telefono: "999111222",
        listaNombre: null,
      },
    ]);
    expect(await buscarClientesParaPedido(ctx.online, dniAlAzar())).toEqual([]);
  });

  it("no trae a VARIOS ni a los clientes desactivados, y exige permiso", async () => {
    const varios = await buscarClientesParaPedido(ctx.online, "00000000");
    expect(varios.every((c) => c.tipoDocumento !== "0")).toBe(true);
    await expect(buscarClientesParaPedido(ctx.vendedora, "12345678")).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
    await expect(buscarClientesParaPedido(ctx.gerente, "12345678")).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });

  it("un número vacío o demasiado largo se rechaza", async () => {
    await expect(buscarClientesParaPedido(ctx.online, "  ")).rejects.toBeDefined();
    await expect(buscarClientesParaPedido(ctx.online, "9".repeat(40))).rejects.toBeDefined();
  });
});

describe("almacenes para el pedido", () => {
  it("quien arma pedidos en todas las tiendas elige entre todos los almacenes, sin el de tránsito", async () => {
    const { origenes, tiendas } = await almacenesParaPedido(ctx.online);
    const ids = origenes.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining([ctx.almacenCentral, ctx.almacenTda1]));
    expect(origenes.every((a) => a.nombre !== "En tránsito")).toBe(true);
    // Las tiendas de recojo traen su almacén: el stock de un recojo sale de la tienda.
    const t1 = tiendas.find((t) => t.localId === ctx.tda1);
    expect(t1).toMatchObject({ almacenId: ctx.almacenTda1 });
    expect(tiendas.every((t) => t.codigo !== "VIRTUAL" && t.codigo !== "CEN")).toBe(true);
  });

  it("la encargada solo usa el almacén y la tienda de su local", async () => {
    const { origenes, tiendas } = await almacenesParaPedido(ctx.encargada);
    expect(origenes.map((a) => a.id)).toEqual([ctx.almacenTda1]);
    expect(tiendas.map((t) => t.localId)).toEqual([ctx.tda1]);
  });

  it("la vendedora de tienda y el gerente no arman pedidos", async () => {
    await expect(almacenesParaPedido(ctx.vendedora)).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(almacenesParaPedido(ctx.gerente)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });
});

describe("el pedido guardado trae lo que el formulario necesita para editarlo", () => {
  it("cada línea con su descuento, motivo y cantidad", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, precio: "100.00" });
    const id = await crearPedido(
      ctx.online,
      pedidoBase(ctx, [[skuId, 2]], {
        lineas: [
          {
            skuId,
            cantidad: 2,
            descuento: { tipo: "monto", valor: "4.00" },
            motivo: "cliente_frecuente",
          },
        ],
      }),
      null,
    );
    const d = await obtenerPedido(ctx.online, id);
    expect(d.lineas[0]).toMatchObject({
      skuId,
      cantidad: 2,
      descuento: "4.00",
      descuentoMotivo: "cliente_frecuente",
      descuentoMotivoTexto: null,
    });
    expect(d.cliente?.id).toBe(ctx.clienteId);
    expect(d.costoEnvio).toBe("11.80");
  });
});
