// Bolsas plásticas en la venta de caja contra PostgreSQL (docs/modulos/bolsas.md, sección 4;
// entrega B2): BO-01 a BO-06 y BO-08 a BO-12, la marca del producto, la tarifa y los canales sin
// bolsa. Usa TDA2 con usuarios propios (it.bolsas.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  correo,
  icbperTarifa,
  producto,
  sku,
  venta as tablaVenta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { hojasBolsas, reporteBolsas } from "../analisis/servicio-bolsas";
import { reporteMargen } from "../analisis/servicio-reportes";
import { marcarPagaIcbper } from "../catalogo/bolsas-servicio";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { crearCliente } from "../clientes/servicio-ficha";
import { leerFichaComercial } from "../crm/servicio-crm";
import { crearCupon } from "../cupones";
import type { DocumentoNubefact } from "../facturacion";
import { procesarComprobante } from "../facturacion/servicio-envio";
import { crearPedido } from "../pedidos";
import { cotizarPedido } from "../pedidos/lecturas-formulario";
import { actorDemo, codigoDe, dniLibre } from "../pruebas/integracion";
import { pedidoBase, prepararPedidos } from "../pruebas/pedidos";
import {
  bolsaConStock,
  cajaLista,
  PIN,
  prepararPos,
  skuConStock,
  stockDe,
  ventaSimple,
} from "../pruebas/pos";
import { crearProveedorDePrueba } from "../pruebas/proveedor";
import {
  ajustarPuntos,
  confirmarCodigoCanje,
  inscribirEnPuntos,
  pedirCodigoCanje,
} from "../puntos/servicio";
import { clavesCodigos, descifrarCodigo } from "../tienda/mis-compras";
import { anularVenta } from "./servicio-anulacion";
import { aprobarConPin } from "./servicio-aprobaciones";
import { cotizarVenta, listarBolsasParaVender } from "./servicio-carrito";
import {
  buscarVentaParaDevolver,
  cotizarDevolucion,
  registrarDevolucion,
} from "./servicio-devolucion";
import { leerTicket } from "./servicio-ticket";
import { registrarVenta, type DatosVenta } from "./servicio-venta";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0061");
const db = () => obtenerDb();

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda: string;

beforeAll(async () => {
  const ctx = await prepararPos("it.bolsas");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  tienda = ctx.tienda2;
});

afterAll(async () => {
  await cerrarDb();
});

const polo = (precio = "59.90") => skuConStock({ precio, stock: 10, costo: "5.000000" });

const productoDe = async (skuId: string) => {
  const [fila] = await db()
    .select({ id: sku.productoId, nombre: producto.nombre })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(eq(sku.id, skuId));
  if (!fila) throw new Error("Falta el producto.");
  return fila;
};

const lineaDe = async (ventaId: string, skuId: string) => {
  const [l] = await db()
    .select()
    .from(ventaLinea)
    .where(and(eq(ventaLinea.ventaId, ventaId), eq(ventaLinea.skuId, skuId)));
  if (!l) throw new Error("Falta la línea.");
  return l;
};

const datosVenta = (
  skus: [string, number][],
  pago: string,
  extra: Partial<DatosVenta> = {},
): DatosVenta => ({
  ...ventaSimple("", 1, pago),
  lineas: skus.map(([skuId, cantidad]) => ({ skuId, cantidad })),
  ...extra,
});

async function vender(
  skus: [string, number][],
  pago: string,
  extra: Partial<DatosVenta> = {},
  tokenPrevio?: string,
) {
  const token = tokenPrevio ?? (await cajaLista()).token;
  const venta = await registrarVenta(vendedora, token, datosVenta(skus, pago, extra), null);
  return { token, venta };
}

/** La venta de BO-01: polo de S/ 59.90 y 1 bolsa. */
async function ventaBO01(extra: Partial<DatosVenta> = {}) {
  const poloId = await polo();
  const bolsaId = await bolsaConStock(20);
  return {
    poloId,
    bolsaId,
    ...(await vender(
      [
        [poloId, 1],
        [bolsaId, 1],
      ],
      "60.60",
      extra,
    )),
  };
}

async function inscrito(saldo = 0): Promise<string> {
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: await dniLibre(),
    nombre: "ROSA PRUEBA BOLSAS",
    telefono: null,
    email: `bolsas.${randomBytes(4).toString("hex")}@example.com`,
    direccion: null,
    aceptaMarketing: false,
  });
  await inscribirEnPuntos(
    vendedora,
    { clienteId: c.id, aceptaTerminos: true, canal: "tienda" },
    { localId: tienda },
  );
  if (saldo > 0) await ajustarPuntos(admin, c.id, { puntos: saldo, motivo: "Saldo de prueba" });
  return c.id;
}

describe("venta con bolsa", () => {
  it("BO-01: guarda base 50.93, IGV 9.17, ICBPER 0.50 y total 60.60 en venta y comprobante", async () => {
    const { venta, bolsaId } = await ventaBO01();
    expect(venta.total).toBe("60.60");
    const montos = {
      baseImponible: "50.93",
      igv: "9.17",
      impuestoBolsas: "0.50",
      total: "60.60",
    };
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, venta.ventaId));
    expect(v).toMatchObject(montos);
    const [c] = await db()
      .select()
      .from(comprobante)
      .where(eq(comprobante.id, venta.comprobanteId));
    expect(c).toMatchObject(montos);
    const deBolsa = {
      precioUnitario: "0.20",
      valorUnitario: "0.169492",
      baseImponible: "0.17",
      igv: "0.03",
      impuestoBolsas: "0.50",
      total: "0.70",
    };
    expect(await lineaDe(venta.ventaId, bolsaId)).toMatchObject({
      ...deBolsa,
      costoUnitario: "0.100000",
      descuento: "0.00",
    });
    const [cl] = await db()
      .select()
      .from(comprobanteLinea)
      .where(
        and(
          eq(comprobanteLinea.comprobanteId, venta.comprobanteId),
          eq(comprobanteLinea.skuId, bolsaId),
        ),
      );
    expect(cl).toMatchObject(deBolsa);
    expect(await stockDe(bolsaId)).toBe(19);

    const ticket = await leerTicket(vendedora, venta.ventaId);
    expect(ticket).toMatchObject({ impuestoBolsas: "0.50", igv: "9.17", total: "60.60" });
    expect(ticket.lineas.find((l) => l.total === "0.70")).toMatchObject({ descuento: "0.00" });
  });

  it("BO-02: tres bolsas en una línea", async () => {
    const bolsaId = await bolsaConStock(20);
    const { venta } = await vender([[bolsaId, 3]], "2.10");
    expect(await lineaDe(venta.ventaId, bolsaId)).toMatchObject({
      baseImponible: "0.51",
      igv: "0.09",
      impuestoBolsas: "1.50",
      total: "2.10",
    });
  });

  it("BO-03: sin bolsa plástica el ICBPER queda en cero", async () => {
    const { venta } = await vender([[await polo(), 1]], "59.90");
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, venta.ventaId));
    expect(v).toMatchObject({ impuestoBolsas: "0.00", total: "59.90" });
  });

  it("la caja cotiza lo mismo que cobra", async () => {
    const { token } = await cajaLista();
    const poloId = await polo();
    const bolsaId = await bolsaConStock(5);
    const c = await cotizarVenta(vendedora, token, {
      clienteId: null,
      lineas: [
        { skuId: poloId, cantidad: 1 },
        { skuId: bolsaId, cantidad: 1 },
      ],
    });
    expect(c).toMatchObject({
      total: "60.60",
      baseImponible: "50.93",
      igv: "9.17",
      impuestoBolsas: "0.50",
      descuento: "0.00",
    });
    expect(c.lineas.map((l) => [l.esBolsa, l.impuestoBolsas, l.total])).toEqual([
      [false, "0.00", "59.90"],
      [true, "0.50", "0.70"],
    ]);
  });

  it("una bolsa por debajo de su costo pide la aprobación del admin, como cualquier producto", async () => {
    const { token } = await cajaLista();
    const bolsaId = await bolsaConStock(5, "0.30");
    expect(await codigoDe(vender([[bolsaId, 1]], "0.70", {}, token))).toBe(
      "REQUIERE_APROBACION_BAJO_COSTO",
    );
    const pedir = (total: string) =>
      aprobarConPin(
        vendedora,
        token,
        {
          aprobadorId: admin.id,
          pin: PIN,
          lineas: [{ skuId: bolsaId, cantidad: 1, total, clienteId: null }],
        },
        null,
      );
    // El total de la bolsa no se negocia: ni menos ni sin el impuesto.
    expect(await codigoDe(pedir("0.20"))).toBe("BOLSA_SIN_DESCUENTO");
    const { aprobacionIds } = await pedir("0.70");
    const { venta } = await vender(
      [],
      "0.70",
      { lineas: [{ skuId: bolsaId, cantidad: 1, aprobacionIds }] },
      token,
    );
    expect(venta.total).toBe("0.70");
  });
});

describe("descuentos, cupones y puntos (regla 5)", () => {
  it("BO-04: el descuento sobre el total deja la bolsa en S/ 0.70", async () => {
    const poloId = await polo("100.00");
    const bolsaId = await bolsaConStock(5);
    const { token } = await cajaLista();
    // S/ 90.70 es lo que paga el cliente: el polo a S/ 90.00 y la bolsa entera.
    const c = await cotizarVenta(vendedora, token, {
      clienteId: null,
      lineas: [
        { skuId: poloId, cantidad: 1 },
        { skuId: bolsaId, cantidad: 1 },
      ],
      descuentoTotal: { total: "90.70", motivo: "ajuste_precio" },
    });
    expect(c.lineas.map((l) => [l.total, l.descuento])).toEqual([
      ["90.00", "10.00"],
      ["0.70", "0.00"],
    ]);
    expect(c).toMatchObject({ total: "90.70", descuento: "10.00", impuestoBolsas: "0.50" });
  });

  it("no acepta un descuento en la línea de la bolsa ni sobre un carrito solo de bolsas", async () => {
    const bolsaId = await bolsaConStock(5);
    expect(
      await codigoDe(
        vender([], "0.60", {
          lineas: [
            {
              skuId: bolsaId,
              cantidad: 1,
              descuento: { tipo: "monto", valor: "0.10" },
              motivo: "ajuste_precio",
            },
          ],
        }),
      ),
    ).toBe("BOLSA_SIN_DESCUENTO");
    expect(
      await codigoDe(
        vender([[bolsaId, 1]], "0.60", {
          descuentoTotal: { total: "0.60", motivo: "ajuste_precio" },
        }),
      ),
    ).toBe("SOLO_BOLSAS");
  });

  it("BO-05: el cupón de 10 % descuenta el polo y no la bolsa", async () => {
    const codigo = `BO-${randomBytes(3).toString("hex").toUpperCase()}`;
    await crearCupon(
      admin,
      {
        codigo,
        descripcion: "Prueba bolsas",
        tipo: "porcentaje",
        valor: "10.00",
        alcance: "pedido",
        categoriaId: null,
        marcaId: null,
        canalWeb: false,
        canalTienda: true,
        canalChat: false,
        vigenteDesde: null,
        vigenteHasta: null,
        usosMaximos: null,
        usosPorDocumento: null,
        compraMinima: null,
        topeDescuento: null,
      },
      null,
    );
    const poloId = await polo("100.00");
    const bolsaId = await bolsaConStock(5);
    const { venta } = await vender(
      [
        [bolsaId, 1],
        [poloId, 1],
      ],
      "90.70",
      { cupon: codigo },
    );
    expect(venta.total).toBe("90.70");
    expect(await lineaDe(venta.ventaId, bolsaId)).toMatchObject({ total: "0.70", cuponId: null });
    expect((await lineaDe(venta.ventaId, poloId)).total).toBe("90.00");
  });

  it("BO-05: el canje de puntos se reparte solo entre los demás productos", async () => {
    const clienteId = await inscrito(250);
    const { canjeId } = await pedirCodigoCanje(
      vendedora,
      { clienteId, puntos: 250, productos: ["100.00"], destino: { tipo: "caja" } },
      { localId: tienda },
      { claves },
    );
    const [fila] = await db()
      .select({ cifrado: correo.codigoCifrado })
      .from(correo)
      .where(and(eq(correo.entidad, "puntos_canje"), eq(correo.entidadId, canjeId)));
    await confirmarCodigoCanje(
      vendedora,
      { canjeId, codigo: descifrarCodigo(claves, fila?.cifrado ?? "") },
      { localId: tienda },
      { claves },
    );
    const poloId = await polo("100.00");
    const bolsaId = await bolsaConStock(5);
    const { token } = await cajaLista();
    const lineas = [
      { skuId: bolsaId, cantidad: 1 },
      { skuId: poloId, cantidad: 1 },
    ];
    const c = await cotizarVenta(vendedora, token, {
      clienteId,
      lineas,
      canjePuntosId: canjeId,
    });
    expect(c.lineas.map((l) => l.descuentoPuntos)).toEqual(["0.00", "5.00"]);
    const { venta } = await vender(
      [],
      "95.70",
      { clienteId, lineas, canjePuntosId: canjeId },
      token,
    );
    expect(venta).toMatchObject({ total: "95.70", puntos: { ganados: 95, canjeados: 250 } });
    expect(await lineaDe(venta.ventaId, bolsaId)).toMatchObject({
      descuentoPuntos: "0.00",
      total: "0.70",
    });
  });

  it("BO-06: gana 59 puntos, no 60", async () => {
    const { venta } = await ventaBO01({ clienteId: await inscrito() });
    expect(venta.puntos.ganados).toBe(59);
  });
});

describe("devolución y anulación (regla 7)", () => {
  it("BO-08 y BO-10: la nota es 07 por S/ 59.90; la bolsa no se ofrece ni se acepta", async () => {
    const clienteId = await inscrito();
    const { venta, token, bolsaId, poloId } = await ventaBO01({ clienteId });
    const buscada = await buscarVentaParaDevolver(encargada, {
      serie: venta.serie,
      correlativo: venta.correlativo,
    });
    expect(buscada.lineas.map((l) => l.skuId)).toEqual([poloId]);
    const pedido = (ventaLineaId: string) => ({
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId, cantidad: 1 }],
      motivo: "falla" as const,
    });
    const bolsa = await lineaDe(venta.ventaId, bolsaId);
    expect(await codigoDe(cotizarDevolucion(encargada, pedido(bolsa.id)))).toBe(
      "BOLSA_SIN_DEVOLUCION",
    );
    expect(
      await codigoDe(
        registrarDevolucion(
          encargada,
          token,
          { ...pedido(bolsa.id), condicionesConfirmadas: true },
          null,
        ),
      ),
    ).toBe("BOLSA_SIN_DEVOLUCION");

    const r = await registrarDevolucion(
      encargada,
      token,
      {
        ...pedido(buscada.lineas[0]?.ventaLineaId ?? ""),
        condicionesConfirmadas: true,
        reembolso: { medio: "efectivo" },
      },
      null,
    );
    expect(r).toMatchObject({ tipo: "parcial", total: "59.90" });
    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    expect(nota).toMatchObject({ motivoNota: "07", impuestoBolsas: "0.00", total: "59.90" });
    expect(await stockDe(bolsaId)).toBe(19);
    expect(await stockDe(poloId)).toBe(10);
  });

  it("BO-09: anular revierte todo y la bolsa vuelve al stock", async () => {
    const { venta, token, bolsaId, poloId } = await ventaBO01();
    await anularVenta(
      vendedora,
      token,
      { ventaId: venta.ventaId, aprobadorId: encargada.id, pin: PIN, motivo: "Error" },
      null,
    );
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, venta.ventaId));
    // El documento no se edita: queda anulado con su impuesto, y se da de baja entero.
    expect(v).toMatchObject({ estado: "anulada", impuestoBolsas: "0.50", total: "60.60" });
    const [c] = await db()
      .select({ porDarDeBaja: comprobante.porDarDeBaja })
      .from(comprobante)
      .where(eq(comprobante.id, venta.comprobanteId));
    expect(c?.porDarDeBaja).toBe(true);
    expect(await stockDe(bolsaId)).toBe(20);
    expect(await stockDe(poloId)).toBe(10);
  });
});

describe("el ICBPER no es venta (regla 10)", () => {
  it("la ficha del cliente cuenta S/ 60.10 y el margen usa la base sin el impuesto", async () => {
    const clienteId = await inscrito();
    const { bolsaId } = await ventaBO01({ clienteId });
    const ficha = await leerFichaComercial(admin, clienteId);
    expect(ficha.indicadores.totalComprado).toBe("60.10");
    expect(ficha.margen?.ventaNeta).toBe("50.93");
    const { nombre } = await productoDe(bolsaId);
    const r = await reporteMargen(admin, { localId: tienda, agrupar: "producto" });
    expect(r.filas.find((f) => f.nombre === nombre)).toMatchObject({
      ventaNeta: "0.17",
      costo: "0.10",
    });
  });
});

describe("BO-12: el documento hacia Nubefact sale de lo guardado", () => {
  it("lleva el impuesto en la línea y en la cabecera", async () => {
    const { venta } = await ventaBO01();
    const p = crearProveedorDePrueba();
    const r = await procesarComprobante(venta.comprobanteId, {
      proveedor: p.proveedor,
      origen: "worker",
    });
    expect(r.estado).toBe("aceptado");
    const doc = p.llamadas[0]?.cuerpo as DocumentoNubefact;
    expect(doc).toMatchObject({
      total_igv: "9.17",
      total_impuestos_bolsas: "0.50",
      total: "60.60",
    });
    const { items } = doc;
    expect(items.map((i) => i.impuesto_bolsas ?? null).sort()).toEqual(["0.50", null].sort());
  });
});

describe("marca del producto y tarifa (reglas 1 y 4)", () => {
  it("la tarifa vigente es S/ 0.50 y la aplicación no la puede cambiar", async () => {
    const [t] = await db().select().from(icbperTarifa).orderBy(desc(icbperTarifa.vigenteDesde));
    expect(t).toMatchObject({ vigenteDesde: "2023-01-01", monto: "0.50" });
    await expect(
      db().insert(icbperTarifa).values({ vigenteDesde: "2099-01-01", monto: "0.10" }),
    ).rejects.toThrow();
    await expect(db().update(icbperTarifa).set({ monto: "0.10" })).rejects.toThrow();
  });

  it("solo la marca quien gestiona el catálogo, y no se publica en la web", async () => {
    const bolsa = await productoDe(await bolsaConStock(1));
    expect(await codigoDe(marcarPagaIcbper(vendedora, bolsa.id, false, null))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(publicarEnWeb(admin, bolsa.id, true, null))).toBe("BOLSA_SIN_WEB");
    const publicado = await productoDe(await polo());
    await publicarEnWeb(admin, publicado.id, true, null);
    expect(await codigoDe(marcarPagaIcbper(admin, publicado.id, true, null))).toBe("BOLSA_SIN_WEB");
    await publicarEnWeb(admin, publicado.id, false, null);
  });

  it("un producto exonerado o con serie no se marca", async () => {
    const exonerado = await productoDe(await polo());
    await db().update(producto).set({ afectacionIgv: "20" }).where(eq(producto.id, exonerado.id));
    expect(await codigoDe(marcarPagaIcbper(admin, exonerado.id, true, null))).toBe(
      "BOLSA_NO_GRAVADA",
    );
    const conSerie = await productoDe(await polo());
    await db().update(producto).set({ controlaSerie: true }).where(eq(producto.id, conSerie.id));
    expect(await codigoDe(marcarPagaIcbper(admin, conSerie.id, true, null))).toBe(
      "BOLSA_CON_SERIE",
    );
  });
});

describe("reporte mensual (BO-11)", () => {
  const mes = diaEnLima(new Date()).slice(0, 7);
  const deTda2 = (r: Awaited<ReturnType<typeof reporteBolsas>>) =>
    r.porTienda.find((t) => t.codigo === "TDA2") ?? {
      bolsas: 0,
      impuesto: "0.00",
      ventaNeta: "0.00",
      costo: "0.00",
    };

  it("118 bolsas y S/ 59.00: las 2 de una venta anulada no suman", async () => {
    // Otras pruebas venden bolsas en la misma tienda: se mide lo que sube.
    const antes = await reporteBolsas(admin, { mes });
    const bolsaId = await bolsaConStock(130);
    const { token } = await vender([[bolsaId, 118]], "82.60");
    const { venta } = await vender([[bolsaId, 2]], "1.40", {}, token);
    await anularVenta(
      vendedora,
      token,
      { ventaId: venta.ventaId, aprobadorId: encargada.id, pin: PIN, motivo: "Error" },
      null,
    );
    const despues = await reporteBolsas(admin, { mes });
    const [a, d] = [deTda2(antes), deTda2(despues)];
    const sube = (x: string | null, y: string | null) => (Number(y) - Number(x)).toFixed(2);
    expect(d.bolsas - a.bolsas).toBe(118);
    expect(sube(a.impuesto, d.impuesto)).toBe("59.00");
    expect(sube(a.ventaNeta, d.ventaNeta)).toBe("20.00");
    expect(sube(a.costo, d.costo)).toBe("11.80");
    expect(despues.anuladas - antes.anuladas).toBe(2);
    expect(despues).toMatchObject({ enCurso: true, todosLosLocales: true, conCostos: true });
  });

  it("el contador ve todo menos el costo; la encargada, su tienda; la vendedora, nada", async () => {
    await vender([[await bolsaConStock(1), 1]], "0.70");
    const contador = await reporteBolsas(await actorDemo("demo.contador"), { mes });
    expect(contador).toMatchObject({ todosLosLocales: true, conCostos: false });
    expect(contador.total).toMatchObject({ costo: null, margen: null });
    expect(hojasBolsas(contador)[0]?.filas[1]).not.toContain("Costo");
    const propia = await reporteBolsas(encargada, { mes });
    expect(propia.todosLosLocales).toBe(false);
    expect(propia.porTienda.map((t) => t.codigo)).toEqual(["TDA2"]);
    expect(await codigoDe(reporteBolsas(vendedora, { mes }))).toBe("NO_AUTORIZADO");
  });

  it("sin mes, o con uno que no vale, muestra el mes pasado completo", async () => {
    const ahora = new Date("2026-03-01T03:00:00Z"); // 28 de febrero, 22:00 en Lima.
    expect(await reporteBolsas(admin, {}, ahora)).toMatchObject({
      mes: "2026-01",
      desde: "2026-01-01",
      hasta: "2026-01-31",
      enCurso: false,
    });
    expect((await reporteBolsas(admin, { mes: "2026-13" }, ahora)).mes).toBe("2026-01");
    expect((await reporteBolsas(admin, { mes: "2028-02" }, ahora)).hasta).toBe("2028-02-29");
  });
});

describe("botón «+ Bolsa plástica» (regla 2)", () => {
  it("ofrece las bolsas activas con precio, su stock en la tienda y el ICBPER de hoy", async () => {
    const bolsaId = await bolsaConStock(7);
    const comun = await polo();
    const { token } = await cajaLista();
    const r = await listarBolsasParaVender(vendedora, token);
    expect(r.icbper).toBe("0.50");
    expect(r.bolsas.find((b) => b.skuId === bolsaId)).toMatchObject({
      precioBase: "0.20",
      stock: 7,
    });
    expect(r.bolsas.some((b) => b.skuId === comun)).toBe(false);
    await db().update(sku).set({ activo: false }).where(eq(sku.id, bolsaId));
    const sinElla = await listarBolsasParaVender(vendedora, token);
    expect(sinElla.bolsas.some((b) => b.skuId === bolsaId)).toBe(false);
  });
});

describe("BO-P3: los pedidos por chat salen sin bolsa plástica", () => {
  it("ni se cotiza ni se guarda un pedido con bolsa", async () => {
    const ctx = await prepararPedidos();
    const bolsaId = await bolsaConStock(5);
    const datos = pedidoBase(ctx, [[bolsaId, 1]]);
    expect(await codigoDe(crearPedido(ctx.online, datos, null))).toBe("BOLSA_SOLO_EN_CAJA");
    expect(await codigoDe(cotizarPedido(ctx.online, datos))).toBe("BOLSA_SOLO_EN_CAJA");
  });
});
