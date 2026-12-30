// Servicios que usa la pantalla de venta (docs/modulos/pos.md, secciones 4 a 6; entrega C2a):
// cotizar el carrito, buscar qué vender, quién atendió y el ticket.
// Usa la tienda TDA2 con usuarios propios (it.posc.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { codigoBarras, comprobante, producto, sku } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { procesarComprobante } from "../facturacion/servicio-envio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { crearProveedorDePrueba, falla, sunat } from "../pruebas/proveedor";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { buscarParaVender, cotizarVenta, listarQuienesAtienden } from "./servicio-carrito";
import { leerTicket } from "./servicio-ticket";
import { registrarVenta } from "./servicio-venta";

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let encargada2: ActorConDatos;
let vendedora: ActorConDatos;
let vendedoraTda1: ActorConDatos;
let contador: ActorConDatos;
let token: string;

beforeAll(async () => {
  ({ admin, encargada1, encargada2, vendedora } = await prepararPos("it.posc"));
  vendedoraTda1 = await actorDemo("demo.vendedora");
  contador = await actorDemo("demo.contador");
  ({ token } = await cajaLista());
});

afterAll(async () => {
  await cerrarDb();
});

describe("cotizar el carrito", () => {
  it("calcula precio, escala, stock y totales como la venta", async () => {
    const skuId = await skuConStock({ precio: "12.90", escala6: "11.90", stock: 8, costo: "5" });
    const cinco = await cotizarVenta(vendedora, token, {
      clienteId: null,
      lineas: [{ skuId, cantidad: 5 }],
    });
    expect(cinco.lineas[0]).toMatchObject({
      cantidad: 5,
      stock: 8,
      precioUnitario: "12.90",
      origenPrecio: "base",
      total: "64.50",
      aprobacionDescuento: "ninguna",
      bajoCosto: false,
    });
    const seis = await cotizarVenta(vendedora, token, {
      clienteId: null,
      lineas: [{ skuId, cantidad: 6 }],
    });
    expect(seis.lineas[0]).toMatchObject({ precioUnitario: "11.90", origenPrecio: "escala" });
    expect(seis.total).toBe("71.40");
    // Base 71.40 ÷ 1.18 = 60.51; IGV 10.89.
    expect(seis.baseImponible).toBe("60.51");
    expect(seis.igv).toBe("10.89");

    const vendida = await registrarVenta(vendedora, token, ventaSimple(skuId, 6, "71.40"), null);
    expect(vendida.total).toBe(seis.total);
  });

  it("dice si hace falta aprobación, sin mostrar el costo", async () => {
    const skuId = await skuConStock({ precio: "10.00", stock: 3, costo: "9.50" });
    const c = await cotizarVenta(vendedora, token, {
      clienteId: null,
      lineas: [
        {
          skuId,
          cantidad: 1,
          descuento: { tipo: "porcentaje", valor: "10" },
          motivo: "cliente_frecuente",
        },
      ],
    });
    const linea = c.lineas[0];
    // 10.00 − 1.00 = 9.00; sin IGV 7.63, debajo del costo de 9.50.
    expect(linea).toMatchObject({
      total: "9.00",
      descuento: "1.00",
      aprobacionDescuento: "encargada",
      bajoCosto: true,
    });
    expect(JSON.stringify(c)).not.toContain("9.50");
    // `bajoCosto` es solo un sí o no; ninguna otra clave habla del costo.
    const claves = Object.keys(linea ?? {}).filter((k) => k !== "bajoCosto");
    expect(claves.some((k) => k.toLowerCase().includes("costo"))).toBe(false);
  });

  it("muestra el stock que no alcanza; el carrito vacío da cero", async () => {
    const skuId = await skuConStock({ precio: "20.00", stock: 2, costo: "8" });
    const c = await cotizarVenta(vendedora, token, {
      clienteId: null,
      lineas: [{ skuId, cantidad: 3 }],
    });
    expect(c.lineas[0]?.stock).toBe(2);
    expect(await cotizarVenta(vendedora, token, { clienteId: null, lineas: [] })).toMatchObject({
      lineas: [],
      total: "0.00",
    });
  });

  it("sin equipo o sin permiso en la tienda, no cotiza", async () => {
    const skuId = await skuConStock({ precio: "20.00", stock: 1, costo: "8" });
    const datos = { clienteId: null, lineas: [{ skuId, cantidad: 1 }] };
    expect(await codigoDe(cotizarVenta(vendedora, "token-falso", datos))).toBe(
      "EQUIPO_NO_VINCULADO",
    );
    expect(await codigoDe(cotizarVenta(vendedoraTda1, token, datos))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(cotizarVenta(contador, token, datos))).toBe("NO_AUTORIZADO");
  });

  it("un SKU sin precio base no se cotiza", async () => {
    const conPrecio = await skuConStock({ precio: "20.00", stock: 1, costo: "8" });
    const { crearSkuDePrueba } = await import("../pruebas/integracion");
    const sinPrecio = await crearSkuDePrueba(admin.id);
    expect(
      await codigoDe(
        cotizarVenta(vendedora, token, {
          clienteId: null,
          lineas: [
            { skuId: conPrecio, cantidad: 1 },
            { skuId: sinPrecio, cantidad: 1 },
          ],
        }),
      ),
    ).toBe("SIN_PRECIO_BASE");
  });
});

describe("buscar qué vender", () => {
  it("un código de barras exacto va directo al SKU, con el stock de la tienda", async () => {
    const skuId = await skuConStock({ precio: "15.00", stock: 4, costo: "6" });
    const codigo = `29${String(Math.floor(Math.random() * 1e11)).padStart(11, "0")}`;
    await obtenerDb().insert(codigoBarras).values({ skuId, codigo, tipo: "interno" });
    const r = await buscarParaVender(vendedora, token, codigo);
    expect(r.porCodigo).toBe(true);
    expect(r.resultados).toHaveLength(1);
    expect(r.resultados[0]).toMatchObject({ skuId, stock: 4, precioBase: "15.00" });
  });

  it("por el código de SKU exacto también; por nombre, no va directo", async () => {
    const skuId = await skuConStock({ precio: "15.00", stock: 0, costo: "6" });
    const [fila] = await obtenerDb()
      .select({ codigo: sku.codigoSku, producto: producto.nombre })
      .from(sku)
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(eq(sku.id, skuId));
    if (!fila) throw new Error("No se creó el SKU.");
    const exacto = await buscarParaVender(vendedora, token, fila.codigo.toLowerCase());
    expect(exacto.porCodigo).toBe(true);
    expect(exacto.resultados[0]).toMatchObject({ skuId, stock: 0 });
    // El nombre completo también lo encuentra, pero no lo agrega solo.
    const porNombre = await buscarParaVender(vendedora, token, fila.producto);
    expect(porNombre.resultados.map((r) => r.skuId)).toContain(skuId);
    expect(porNombre.porCodigo).toBe(false);
  });

  it("menos de dos letras no busca; otra tienda no busca", async () => {
    expect((await buscarParaVender(vendedora, token, "a")).resultados).toEqual([]);
    expect(await codigoDe(buscarParaVender(vendedoraTda1, token, "Prueba"))).toBe("NO_AUTORIZADO");
  });
});

describe("quién atendió", () => {
  it("quien cobra va primero; están las de la tienda y no las de otra", async () => {
    const lista = await listarQuienesAtienden(vendedora, token);
    expect(lista[0]?.id).toBe(vendedora.id);
    const ids = lista.map((u) => u.id);
    expect(ids).toEqual(expect.arrayContaining([encargada1.id, encargada2.id]));
    expect(ids).not.toContain(vendedoraTda1.id);
    expect(new Set(ids).size).toBe(ids.length);
    // El admin que cobra también va primero, aunque no tenga la tienda asignada.
    expect((await listarQuienesAtienden(admin, token))[0]?.id).toBe(admin.id);
  });
});

describe("ticket", () => {
  it("trae líneas, montos, pagos con vuelto y la política", async () => {
    const skuId = await skuConStock({ precio: "12.90", stock: 5, costo: "5" });
    const operacion = randomBytes(4).toString("hex");
    const vendida = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 3, "50.00"),
        vendedoraId: encargada2.id,
        lineas: [
          {
            skuId,
            cantidad: 3,
            descuento: { tipo: "porcentaje", valor: "5" },
            motivo: "cliente_frecuente",
          },
        ],
        pagos: [
          { medio: "yape", monto: "10.00", numeroOperacion: operacion },
          { medio: "efectivo", monto: "50.00" },
        ],
      },
      null,
    );
    // 3 × 12.90 = 38.70; 5 % = 1.935 → 36.765 sube a 36.80.
    expect(vendida.total).toBe("36.80");

    const t = await leerTicket(vendedora, vendida.ventaId);
    expect(t.comprobante).toEqual({
      tipo: "03",
      serie: vendida.serie,
      correlativo: vendida.correlativo,
    });
    expect(t.lineas).toEqual([
      expect.objectContaining({
        cantidad: 3,
        precioUnitario: "12.90",
        descuento: "1.90",
        total: "36.80",
      }),
    ]);
    expect(t).toMatchObject({
      total: "36.80",
      descuento: "1.90",
      gravada: "31.19",
      igv: "5.61",
      exonerada: "0.00",
      anulada: false,
      atendio: encargada2.nombre,
      cliente: { tipoDocumento: "0", nombre: "VARIOS" },
    });
    expect(t.pagos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ medio: "yape", monto: "10.00", numeroOperacion: operacion }),
        expect.objectContaining({
          medio: "efectivo",
          monto: "26.80",
          recibido: "50.00",
          vuelto: "23.20",
        }),
      ]),
    );
    expect(t.politica.length).toBeGreaterThan(0);
  });

  it("solo en la tienda de la venta; el contador también lo ve", async () => {
    const skuId = await skuConStock({ precio: "10.00", stock: 1, costo: "5" });
    const { ventaId } = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "10"), null);
    expect(await codigoDe(leerTicket(vendedoraTda1, ventaId))).toBe("NO_AUTORIZADO");
    expect((await leerTicket(contador, ventaId)).total).toBe("10.00");
    expect(await codigoDe(leerTicket(admin, "00000000-0000-4000-8000-000000000000"))).toBe(
      "VENTA_NO_EXISTE",
    );
  });

  it("en proceso: sin QR ni hash; aceptado: con los dos (facturacion.md, E1)", async () => {
    const skuId = await skuConStock({ precio: "20.00", stock: 1, costo: "5" });
    const vendida = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "20"), null);
    const enProceso = await leerTicket(vendedora, vendida.ventaId);
    expect(enProceso.sunat).toEqual({
      estado: "en_proceso",
      hash: null,
      qrCadena: null,
      correo: null,
    });

    const proveedor = crearProveedorDePrueba();
    proveedor.programar("emitir", falla({ tipo: "timeout" }));
    await procesarComprobante(vendida.comprobanteId, {
      proveedor: proveedor.proveedor,
      origen: "caja",
    });
    expect((await leerTicket(vendedora, vendida.ventaId)).sunat.estado).toBe("en_proceso");

    await procesarComprobante(vendida.comprobanteId, {
      proveedor: proveedor.proveedor,
      origen: "worker",
    });
    const aceptado = await leerTicket(vendedora, vendida.ventaId);
    expect(aceptado.sunat.estado).toBe("aceptado");
    expect(aceptado.sunat.hash).not.toBeNull();
    expect(aceptado.sunat.qrCadena).toContain(vendida.serie);
  });

  it("RB-06 a RB-08: boleta que espera el resumen diario: con QR; anulada, sin QR", async () => {
    const skuId = await skuConStock({ precio: "20.00", stock: 1, costo: "5" });
    const vendida = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "20"), null);
    const proveedor = crearProveedorDePrueba();
    proveedor.programar("emitir", sunat("enviado"));
    await procesarComprobante(vendida.comprobanteId, {
      proveedor: proveedor.proveedor,
      origen: "caja",
    });
    const ticket = await leerTicket(vendedora, vendida.ventaId);
    expect(ticket.sunat.estado).toBe("por_informar");
    expect(ticket.sunat.hash).not.toBeNull();
    expect(ticket.sunat.qrCadena).toContain(vendida.serie);

    await obtenerDb()
      .update(comprobante)
      .set({ porDarDeBaja: true })
      .where(eq(comprobante.id, vendida.comprobanteId));
    expect((await leerTicket(vendedora, vendida.ventaId)).sunat).toMatchObject({
      estado: "en_proceso",
      hash: null,
      qrCadena: null,
    });
  });

  it("el correo solo se guarda con la aceptación de la cliente y sale enmascarado", async () => {
    const skuId = await skuConStock({ precio: "15.00", stock: 2, costo: "5" });
    const conCorreo = await registrarVenta(
      vendedora,
      token,
      { ...ventaSimple(skuId, 1, "15"), correo: { email: " Ana.Quispe@Correo.PE ", acepta: true } },
      null,
    );
    const [c] = await obtenerDb()
      .select({ email: comprobante.clienteEmail, enviar: comprobante.enviarAlCliente })
      .from(comprobante)
      .where(eq(comprobante.id, conCorreo.comprobanteId));
    expect(c).toEqual({ email: "ana.quispe@correo.pe", enviar: true });
    expect((await leerTicket(vendedora, conCorreo.ventaId)).sunat.correo).toBe("a***@correo.pe");

    await expect(
      registrarVenta(
        vendedora,
        token,
        {
          ...ventaSimple(skuId, 1, "15"),
          correo: { email: "ana@correo.pe", acepta: false as unknown as true },
        },
        null,
      ),
    ).rejects.toThrow("aceptar");
    await expect(
      registrarVenta(
        vendedora,
        token,
        { ...ventaSimple(skuId, 1, "15"), correo: { email: "no-es-correo", acepta: true } },
        null,
      ),
    ).rejects.toThrow("Revisa el correo");
  });
});
