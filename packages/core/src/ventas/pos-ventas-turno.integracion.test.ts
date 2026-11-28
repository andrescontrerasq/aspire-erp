// Ventas del turno (docs/modulos/pos.md, pantalla 5; entrega C3a): la lista de la caja con lo que
// hace falta para dar el ticket de nuevo, anular y corregir el medio de pago.
// Usa la tienda TDA2 con usuarios propios (it.posvt.*). Se corre con `pnpm test:integracion`.
import { cerrarDb } from "@aspire/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { vincularEquipo } from "../caja/servicio-equipos";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, crearCaja, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { anularVenta, corregirMedioPago } from "./servicio-anulacion";
import { buscarVentaParaDevolver, registrarDevolucion } from "./servicio-devolucion";
import { registrarVenta } from "./servicio-venta";
import { listarVentasDelTurno } from "./servicio-ventas-turno";

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let vendedoraTda1: ActorConDatos;

beforeAll(async () => {
  ({ admin, encargada1, vendedora } = await prepararPos("it.posvt"));
  vendedoraTda1 = await actorDemo("demo.vendedora");
});

afterAll(async () => {
  await cerrarDb();
});

describe("ventas del turno", () => {
  it("lista las del turno abierto, la más reciente primero, con sus pagos y sin el costo", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "30.00", stock: 10, costo: "12.34" });
    const primera = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "50"), null);
    const segunda = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 2, "0"),
        pagos: [
          { medio: "efectivo", monto: "20" },
          { medio: "yape", monto: "40.00", numeroOperacion: "778899" },
        ],
      },
      null,
    );

    const { turnoId, ventas } = await listarVentasDelTurno(vendedora, token);
    expect(turnoId).not.toBeNull();
    expect(ventas.map((v) => v.ventaId)).toEqual([segunda.ventaId, primera.ventaId]);
    expect(ventas[1]).toMatchObject({
      total: "30.00",
      estado: "completada",
      cobradaPor: vendedora.id,
      conDevolucion: false,
      noAnulable: null,
      clienteNombre: expect.any(String) as string,
    });
    expect(ventas[1]?.comprobante.tipo).toBe("03");
    expect(ventas[1]?.comprobante.numero).toMatch(/^B[A-Z0-9]{3}-\d+$/);
    // Recién cobrada, sin pasar por Nubefact: en proceso (facturacion.md, E1).
    expect(ventas[1]?.comprobante.estado).toBe("en_proceso");
    expect(ventas[1]?.pagos).toEqual([
      expect.objectContaining({ medio: "efectivo", monto: "30.00", corregido: false }),
    ]);
    expect(ventas[0]?.pagos.map((p) => [p.medio, p.monto, p.numeroOperacion])).toEqual([
      ["efectivo", "20.00", null],
      ["yape", "40.00", "778899"],
    ]);
    expect(JSON.stringify(ventas)).not.toContain("12.34");
  });

  it("muestra solo los pagos vigentes tras corregir el medio", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "45.00", stock: 3, costo: "10" });
    await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "0"),
        pagos: [{ medio: "yape", monto: "45.00", numeroOperacion: "123" }],
      },
      null,
    );
    const [antes] = (await listarVentasDelTurno(vendedora, token)).ventas;
    const yape = antes?.pagos[0];
    await corregirMedioPago(
      vendedora,
      token,
      {
        ventaPagoId: yape?.id ?? "",
        medio: "efectivo",
        aprobadorId: encargada1.id,
        pin: PIN,
        motivo: "Pagó en efectivo",
      },
      null,
    );
    const [despues] = (await listarVentasDelTurno(vendedora, token)).ventas;
    expect(despues?.pagos).toHaveLength(1);
    expect(despues?.pagos[0]).toMatchObject({
      medio: "efectivo",
      monto: "45.00",
      corregido: true,
    });
    expect(despues?.pagos[0]?.id).not.toBe(yape?.id);
  });

  it("dice por qué no se anula: ya anulada o con devolución", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "20.00", stock: 5, costo: "8" });
    const anulada = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "20"), null);
    await anularVenta(
      vendedora,
      token,
      { ventaId: anulada.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "Error" },
      null,
    );
    const devuelta = await registrarVenta(vendedora, token, ventaSimple(skuId, 2, "40"), null);
    const buscada = await buscarVentaParaDevolver(encargada1, {
      serie: devuelta.serie,
      correlativo: devuelta.correlativo,
    });
    await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: devuelta.ventaId,
        lineas: [{ ventaLineaId: buscada.lineas[0]?.ventaLineaId ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );

    const { ventas } = await listarVentasDelTurno(vendedora, token);
    const a = ventas.find((v) => v.ventaId === anulada.ventaId);
    const d = ventas.find((v) => v.ventaId === devuelta.ventaId);
    expect(a?.estado).toBe("anulada");
    expect(a?.noAnulable).toBe("Esta venta ya está anulada.");
    expect(d?.conDevolucion).toBe(true);
    expect(d?.noAnulable).toMatch(/devolución/);
  });

  it("sin turno abierto, vacía; sin equipo o en otra tienda, no lista", async () => {
    const cajaId = await crearCaja();
    const { token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop IT" }, null);
    expect(await listarVentasDelTurno(vendedora, token)).toEqual({ turnoId: null, ventas: [] });
    expect(await codigoDe(listarVentasDelTurno(vendedora, "token-falso"))).toBe(
      "EQUIPO_NO_VINCULADO",
    );
    expect(await codigoDe(listarVentasDelTurno(vendedoraTda1, token))).toBe("NO_AUTORIZADO");
  });
});
