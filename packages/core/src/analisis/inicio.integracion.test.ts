// Inicio por rol contra el PostgreSQL local (docs/modulos/inicio.md, IN-10 a IN-15). Requiere
// `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { describe, expect, it } from "vitest";
import { resumenInicio } from ".";
import { listarOrdenesPorRecibir, listarPorLiberar } from "../compras";
import { actorDemo } from "../pruebas/integracion";

const claves = (i: Awaited<ReturnType<typeof resumenInicio>>) =>
  i.pendientes.map((p) => p.clave).sort();

describe("tarjetas por rol (sección 4)", () => {
  it("admin: números del día y del mes, y todos los pendientes", async () => {
    const i = await resumenInicio(await actorDemo("demo.admin"));
    expect(i.ventaDelDia).not.toBeNull();
    expect(i.ventaDelMes).not.toBeNull();
    expect(i.misVentas).toBeNull();
    expect(claves(i)).toEqual(
      [
        "ajustes",
        "aprobaciones_respondidas",
        "comprobantes",
        "esperando_pago",
        "eventos_tienda",
        "facturas_por_registrar",
        "por_aprobar",
        "por_despachar",
        "por_liberar",
        "por_recibir",
        "recojos",
        "transferencias",
      ].sort(),
    );
    expect(i.pendientes.every((p) => p.cantidad !== null)).toBe(true);
  });

  it("IN-12 vendedora: sus ventas y los recojos de su tienda; sin venta de la tienda, aprobaciones ni compras", async () => {
    const i = await resumenInicio(await actorDemo("demo.vendedora"));
    expect(i.ventaDelDia).toBeNull();
    expect(i.ventaDelMes).toBeNull();
    expect(i.misVentas).not.toBeNull();
    // Con `pedidos.ver` en su tienda (pedido-web.md, PW10) ya ve los recojos, como dice IN-12.
    expect(claves(i)).toEqual(["recojos"]);
  });

  it("IN-13 contador: venta del día y comprobantes; ni pedidos ni stock", async () => {
    const i = await resumenInicio(await actorDemo("demo.contador"));
    expect(i.ventaDelDia).not.toBeNull();
    expect(i.ventaDelMes).toBeNull();
    expect(claves(i)).toEqual(["comprobantes", "facturas_por_registrar"]);
  });

  it("encargada: el día de su tienda, sin el mes; aprobaciones, recepciones y pedidos de su tienda", async () => {
    const i = await resumenInicio(await actorDemo("demo.encargada"));
    expect(i.ventaDelDia?.porTienda).toEqual([]);
    expect(i.ventaDelMes).toBeNull();
    expect(claves(i)).toEqual(
      [
        "aprobaciones_respondidas",
        "esperando_pago",
        "por_aprobar",
        "por_recibir",
        "recojos",
        "transferencias",
      ].sort(),
    );
  });

  it("gerente y ventas_online", async () => {
    const g = await resumenInicio(await actorDemo("demo.gerente"));
    expect(g.ventaDelMes).not.toBeNull();
    expect(g.pendientes.find((p) => p.clave === "esperando_pago")?.titulo).toBe(
      "Pagos por confirmar",
    );
    const o = await resumenInicio(await actorDemo("demo.ventas_online"));
    expect(o.ventaDelDia).toBeNull();
    expect(o.pendientes.find((p) => p.clave === "esperando_pago")?.titulo).toBe(
      "Pedidos esperando pago",
    );
  });
});

describe("IN-14 y IN-15", () => {
  it("cada número coincide con la pantalla a la que lleva", async () => {
    const admin = await actorDemo("demo.admin");
    const i = await resumenInicio(admin);
    const n = (clave: string) => i.pendientes.find((p) => p.clave === clave)?.cantidad;
    expect(n("por_liberar")).toBe((await listarPorLiberar(admin)).length);
    expect(n("por_recibir")).toBe((await listarOrdenesPorRecibir(admin)).length);
  });

  it("ninguna tarjeta trae costo, margen ni datos personales", async () => {
    for (const u of ["demo.admin", "demo.gerente", "demo.encargada", "demo.contador"]) {
      const texto = JSON.stringify(await resumenInicio(await actorDemo(u)));
      expect(texto).not.toMatch(/costo|margen|telefono|correo|documento|direccion/i);
    }
  });
});
