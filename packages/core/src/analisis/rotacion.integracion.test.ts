// Rotación, ABC y stock parado comparado contra el PostgreSQL local (docs/modulos/analisis.md,
// sección 11: RT-07, RT-08, RT-09 y los permisos de R6). Requiere `pnpm db:migrate`,
// `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import { pedidoWeb, usuario } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { diaEnLima } from "../acceso/vigencia";
import type { ActorConDatos } from "../acceso/servicio";
import { aTexto, monto, restar } from "../dinero";
import { aprobarAjuste } from "../inventario";
import { crearAjusteEn } from "../inventario/servicio-ajustes";
import { actorDemo, codigoDe, crearSkuDePrueba } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { crearTokenServicio, desactivarTokenServicio } from "../tienda/servicio-tokens";
import { registrarVenta } from "../ventas/servicio-venta";
import { sumarDias } from "./consultas-comunes";
import { hojasAbc, hojasRotacion } from "./excel-reportes";
import { reporteStockParado } from "./servicio-reportes";
import { reporteAbc, reporteRotacion } from "./servicio-rotacion";

const nombreToken = `rotacion-${randomBytes(3).toString("hex")}`;
let admin: ActorConDatos;
let encargada: ActorConDatos;
let tienda2 = "";
let almacenTda2 = "";
/** Vendido una vez por caja y una por la web (RT-07). */
let vendido = "";
/** Ingreso el día 14 y salida el 16 (RT-08). */
let historico = "";
const hoy = diaEnLima(new Date());
const dia14 = sumarDias(hoy, -10);
const dia15 = sumarDias(hoy, -9);
const dia16 = sumarDias(hoy, -8);
const mediodia = (d: string) => new Date(`${d}T17:00:00Z`);

async function ajuste(skuId: string, cantidad: number, fecha: Date) {
  const [operaciones] = await obtenerDb()
    .select({ id: usuario.id })
    .from(usuario)
    .where(eq(usuario.username, "demo.operaciones"));
  const { id } = await obtenerDb().transaction((tx) =>
    crearAjusteEn(tx, {
      actorId: operaciones?.id ?? "",
      almacenId: almacenTda2,
      motivo: cantidad > 0 ? "inventario_inicial" : "merma",
      observacion: "Prueba de rotación",
      lineas: [
        cantidad > 0
          ? { skuId, cantidadContada: cantidad, costoUnitario: "20", costoEstimado: false }
          : { skuId, diferencia: cantidad },
      ],
      ip: null,
      ahora: fecha,
    }),
  );
  await aprobarAjuste(admin, id, null, fecha);
}

beforeAll(async () => {
  const ctx = await prepararPos("it.rotacion");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  tienda2 = ctx.tienda2;
  almacenTda2 = ctx.almacenTda2;

  // RT-08: 10 a S/ 20.00 el 14 y quedan 4 el 16.
  historico = await crearSkuDePrueba(admin.id);
  await ajuste(historico, 10, mediodia(dia14));
  await ajuste(historico, -6, mediodia(dia16));

  // RT-07: dos ventas de caja en TDA2 (base S/ 50.00, costo S/ 30.00); una pasa a ser web.
  vendido = await skuConStock({ precio: "59.00", stock: 10, costo: "30" });
  const { token } = await cajaLista();
  await registrarVenta(ctx.vendedora, token, ventaSimple(vendido, 1, "59.00"), null);
  const web = await registrarVenta(ctx.vendedora, token, ventaSimple(vendido, 1, "59.00"), null);
  // El cobro web llega en la ola 5: aquí se enlaza la venta al pedido como lo hará ese paso.
  const tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  await obtenerDb()
    .insert(pedidoWeb)
    .values({
      pedidoTiendaId: randomUUID(),
      tokenId,
      estado: "pagado",
      tipoDocumento: "1",
      numeroDocumento: String(randomInt(10_000_000, 99_999_999)),
      nombre: "Cliente de prueba",
      correo: "prueba@example.com",
      telefono: "999999999",
      clienteWebId: randomUUID(),
      consentimientoEn: new Date(),
      tipoComprobante: "03",
      entrega: "recojo",
      localRecojoId: tienda2,
      almacenOrigenId: almacenTda2,
      costoEnvio: "0.00",
      descuentoEnvio: "0.00",
      motivoEnvio: "recojo",
      total: "59.00",
      venceEn: new Date(),
      ventaId: web.ventaId,
      // Migración 0040: un pedido con venta tiene su hora de pago.
      pagadoEn: new Date(),
    });
});

afterAll(async () => {
  await desactivarTokenServicio(nombreToken);
});

describe("rotación (sección 11)", () => {
  it("RT-08: el valor del 15 toma el saldo del 14, no el actual", async () => {
    const delDia = await reporteRotacion(admin, {
      desde: dia15,
      hasta: dia15,
      localId: tienda2,
      agrupar: "sku",
    });
    expect(delDia.dias).toBe(1);
    expect(delDia.filas.find((f) => f.clave === historico)).toMatchObject({
      inventarioPromedio: "200.00",
      valorCierre: "200.00",
      costoVendido: "0.00",
      rotacion: "0.00",
      coberturaDias: "sin_ventas",
    });
    // Del 14 al 16: 200, 200 y 80 al cierre de cada día.
    const tresDias = await reporteRotacion(admin, {
      desde: dia14,
      hasta: dia16,
      localId: tienda2,
      agrupar: "sku",
    });
    expect(tresDias.filas.find((f) => f.clave === historico)).toMatchObject({
      inventarioPromedio: "160.00",
      valorCierre: "80.00",
    });
  });

  it("RT-07: el filtro web cuenta solo la venta web; el inventario no cambia", async () => {
    const leer = async (canal: "todos" | "caja" | "web" | "chat") =>
      (await reporteRotacion(admin, { canal, localId: tienda2, agrupar: "sku" })).filas.find(
        (f) => f.clave === vendido,
      );
    const [todos, caja, web, chat] = await Promise.all([
      leer("todos"),
      leer("caja"),
      leer("web"),
      leer("chat"),
    ]);
    expect(todos).toMatchObject({ unidades: 2, costoVendido: "60.00", ventaNeta: "100.00" });
    expect(caja).toMatchObject({ unidades: 1, costoVendido: "30.00", ventaNeta: "50.00" });
    expect(web).toMatchObject({ unidades: 1, costoVendido: "30.00", ventaNeta: "50.00" });
    expect(chat).toMatchObject({ unidades: 0, costoVendido: "0.00" });
    for (const f of [caja, web, chat]) {
      expect(f?.inventarioPromedio).toBe(todos?.inventarioPromedio);
      expect(f?.valorCierre).toBe(todos?.valorCierre);
    }
    expect(todos?.valorCierre).toBe("240.00");

    const abcWeb = await reporteAbc(admin, { canal: "web", localId: tienda2, nivel: "sku" });
    expect(abcWeb.filas.find((f) => f.clave === vendido)).toMatchObject({
      unidades: 1,
      ventaNeta: "50.00",
    });
  });

  it("R6: rotación solo con reportes.margen; ABC con reportes.ventas y sin costos", async () => {
    expect(await codigoDe(reporteRotacion(encargada, {}))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(reporteRotacion(await actorDemo("demo.contador"), {}))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(reporteAbc(await actorDemo("demo.vendedora"), {}))).toBe("NO_AUTORIZADO");
    const deEncargada = await reporteAbc(encargada, { nivel: "sku" });
    expect(deEncargada.locales.map((l) => l.codigo)).toEqual(["TDA2"]);
    expect(deEncargada.filas.find((f) => f.clave === vendido)?.existencia).toBe(8);
    const deContador = await reporteAbc(await actorDemo("demo.contador"), {});
    expect(deContador.filas.every((f) => f.existencia === null)).toBe(true);
    // R4: los últimos 90 días por defecto.
    expect(deContador.desde).toBe(sumarDias(hoy, -89));
  });

  it("ABC-04: con stock y sin venta va a «Sin ventas»", async () => {
    const r = await reporteAbc(admin, { localId: tienda2, nivel: "sku" });
    expect(r.filas.find((f) => f.clave === historico)?.clase).toBe("sin_ventas");
    expect(r.resumen.map((c) => c.clase)).toEqual(["A", "B", "C", "sin_ventas"]);
  });
});

describe("stock parado comparado (SP-20)", () => {
  it("compara con el cierre de hace N días; la encargada no ve soles", async () => {
    const r = await reporteStockParado(admin, { dias: 60 });
    expect(r.comparado?.al).toBe(sumarDias(hoy, -60));
    expect(r.comparado?.diferencia).toBe(
      aTexto(restar(monto(r.total?.parado ?? "0"), monto(r.comparado?.parado ?? "0"))),
    );
    expect((await reporteStockParado(encargada, { dias: 60 })).comparado).toBeNull();
  });
});

describe("RT-09: el Excel tiene los mismos números que la pantalla", () => {
  it("rotación y ABC", async () => {
    const r = await reporteRotacion(admin, { agrupar: "marca", canal: "caja" });
    const hoja = hojasRotacion(r)[0]?.filas ?? [];
    const total = hoja.at(-1);
    expect(total?.[0]).toBe("Total");
    expect(total?.[2]).toEqual({ soles: r.total.ventaNeta });
    expect(total?.[3]).toEqual({ soles: r.total.costoVendido });
    expect(total?.[4]).toEqual({ soles: r.total.inventarioPromedio });
    for (const f of r.filas) {
      expect(hoja.find((h) => h[0] === f.nombre)?.[4]).toEqual({ soles: f.inventarioPromedio });
    }

    const abc = await reporteAbc(admin, {});
    const hojaAbc = hojasAbc(abc)[0]?.filas ?? [];
    expect(hojaAbc.find((h) => h[0] === "Total")?.[2]).toEqual({ soles: abc.ventaTotal });
    for (const f of abc.filas.slice(0, 20)) {
      expect(hojaAbc.find((h) => h[1] === f.codigo)?.[6]).toEqual({ soles: f.ventaNeta });
    }
  });
});
