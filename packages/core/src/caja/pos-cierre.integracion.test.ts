// Cierre del turno con arqueo ciego (docs/modulos/pos.md, sección 10; entrega C4a).
// Usa la tienda TDA2 con usuarios propios (it.poscierre.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { aprobacion, arqueo, turnoCaja } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { codigoDe } from "../pruebas/integracion";
import { cajaLista, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { anularVenta, corregirMedioPago } from "../ventas/servicio-anulacion";
import { solicitarAprobacion } from "../ventas/servicio-aprobaciones";
import { buscarVentaParaDevolver, registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { listarVentasDelTurno } from "../ventas/servicio-ventas-turno";
import { ErrorDiferenciaArqueo } from "./arqueo";
import { cerrarTurno, leerReporteCierre } from "./servicio-cierre";
import { registrarMovimientoCaja } from "./servicio-turnos";

const db = () => obtenerDb();
let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;

const contado = (efectivo: string, otros: Partial<Record<string, string>> = {}) => ({
  efectivo,
  yape: "",
  plin: "",
  tarjeta: "",
  transferencia: "",
  ...otros,
});

async function estadoTurno(turnoId: string) {
  const [fila] = await db().select().from(turnoCaja).where(eq(turnoCaja.id, turnoId));
  return fila;
}

beforeAll(async () => {
  ({ admin, encargada1, vendedora } = await prepararPos("it.poscierre"));
});

afterAll(async () => {
  await cerrarDb();
});

describe("cerrar el turno", () => {
  it("cuenta solo los pagos vigentes, sin las anuladas, con movimientos y reembolsos", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "40.00", stock: 20, costo: "10" });
    // 1) Efectivo con vuelto: entra 40.00.
    await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "50"), null);
    // 2) Yape corregido a efectivo: el Yape ya no cuenta, el efectivo sí.
    await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "0"),
        pagos: [{ medio: "yape", monto: "40.00", numeroOperacion: "111" }],
      },
      null,
    );
    const yape = (await listarVentasDelTurno(vendedora, token)).ventas[0]?.pagos[0];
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
    // 3) Tarjeta 80.00, anulada: no cuenta.
    const anulada = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 2, "0"),
        pagos: [{ medio: "tarjeta", monto: "80.00", numeroOperacion: "222" }],
      },
      null,
    );
    await anularVenta(
      vendedora,
      token,
      { ventaId: anulada.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "Error" },
      null,
    );
    // 4) Plin 40.00 y devolución por falla con reembolso en efectivo de 40.00.
    const devuelta = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "0"),
        pagos: [{ medio: "plin", monto: "40.00", numeroOperacion: "333" }],
      },
      null,
    );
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
        motivo: "falla",
        condicionesConfirmadas: false,
        reembolso: { medio: "efectivo" },
      },
      null,
    );
    // 5) Movimientos: +20 de sencillo, −7.50 de un pago menor.
    await registrarMovimientoCaja(
      encargada1,
      token,
      { tipo: "ingreso", monto: "20", motivo: "Sencillo" },
      null,
    );
    await registrarMovimientoCaja(
      encargada1,
      token,
      { tipo: "egreso", monto: "7.50", motivo: "Agua" },
      null,
    );

    // Efectivo: 100 + 40 + 40 + 20 − 7.50 − 40 = 152.50. Plin: 40. Tarjeta: 0 (anulada).
    const r = await cerrarTurno(
      encargada1,
      token,
      { contado: contado("152.50", { plin: "40" }) },
      null,
    );
    expect(r.hayDiferencia).toBe(false);
    expect(r.filas).toEqual([
      { medio: "efectivo", esperado: "152.50", contado: "152.50", diferencia: "0.00" },
      { medio: "yape", esperado: "0.00", contado: "0.00", diferencia: "0.00" },
      { medio: "plin", esperado: "40.00", contado: "40.00", diferencia: "0.00" },
      { medio: "tarjeta", esperado: "0.00", contado: "0.00", diferencia: "0.00" },
      { medio: "transferencia", esperado: "0.00", contado: "0.00", diferencia: "0.00" },
    ]);
    expect(r).toMatchObject({ fondoQueda: "100.00", retiroBoveda: "52.50", faltaFondo: false });

    const turno = await estadoTurno(r.turnoId);
    expect(turno).toMatchObject({ estado: "cerrado", cerradoPor: encargada1.id });
    expect(turno?.fondoQueda).toBe("100.00");

    const reporte = await leerReporteCierre(encargada1, r.turnoId);
    expect(reporte.resumen.ventas).toEqual({ cantidad: 3, total: "120.00" });
    expect(reporte.resumen.anuladas).toEqual({ cantidad: 1, total: "80.00" });
    expect(reporte.resumen.porMedio.efectivo).toEqual({ pagos: 2, total: "80.00" });
    expect(reporte.resumen.porMedio.yape).toEqual({ pagos: 0, total: "0.00" });
    expect(reporte.resumen.reembolsos.efectivo).toBe("40.00");
    expect(reporte.resumen).toMatchObject({ ingresos: "20.00", egresos: "7.50" });
    expect(reporte.movimientos.map((m) => m.motivo)).toEqual(["Sencillo", "Agua"]);
    expect(reporte.arqueo).toEqual(r.filas);
    expect(reporte).toMatchObject({
      fondoInicial: "100.00",
      fondoQueda: "100.00",
      retiroBoveda: "52.50",
      faltaFondo: false,
      hayDiferencia: false,
      observacion: null,
    });
    // Sin costos.
    expect(JSON.stringify(reporte)).not.toContain("10.000000");

    // Con el turno cerrado ya no se vende.
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 1, "40"), null)),
    ).toBe("SIN_TURNO");
  });

  it("arqueo ciego: con diferencia y sin observación dice el medio y no guarda nada", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "30.00", stock: 5, costo: "10" });
    await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "30"), null);

    let error: unknown;
    try {
      await cerrarTurno(encargada1, token, { contado: contado("120.00") }, null);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDiferenciaArqueo);
    expect((error as ErrorDiferenciaArqueo).medios).toEqual(["efectivo"]);
    expect((error as Error).message).not.toMatch(/\d/);

    const { turnoId } = await listarVentasDelTurno(vendedora, token);
    expect((await estadoTurno(turnoId ?? ""))?.estado).toBe("abierto");
    expect(
      await db()
        .select()
        .from(arqueo)
        .where(eq(arqueo.turnoCajaId, turnoId ?? "")),
    ).toEqual([]);
    // El reporte no sale con el turno abierto: lo esperado no se ve antes de cerrar.
    expect(await codigoDe(leerReporteCierre(encargada1, turnoId ?? ""))).toBe("TURNO_ABIERTO");

    // Con observación cierra y la diferencia queda guardada.
    const r = await cerrarTurno(
      encargada1,
      token,
      { contado: contado("120.00"), observacion: "Faltan 10, se revisa" },
      null,
    );
    expect(r.filas[0]).toEqual({
      medio: "efectivo",
      esperado: "130.00",
      contado: "120.00",
      diferencia: "-10.00",
    });
    const reporte = await leerReporteCierre(admin, r.turnoId);
    expect(reporte).toMatchObject({ hayDiferencia: true, observacion: "Faltan 10, se revisa" });
  });

  it("si lo contado no alcanza para el fondo, queda todo y no hay retiro", async () => {
    const { token } = await cajaLista();
    const r = await cerrarTurno(
      encargada1,
      token,
      { contado: contado("80.00"), observacion: "Faltan 20" },
      null,
    );
    expect(r).toMatchObject({ fondoQueda: "80.00", retiroBoveda: "0.00", faltaFondo: true });
    expect(await leerReporteCierre(encargada1, r.turnoId)).toMatchObject({
      fondoQueda: "80.00",
      retiroBoveda: "0.00",
      faltaFondo: true,
    });
  });

  it("el cierre nunca queda antes de la apertura, aunque el reloj de la app vaya atrasado", async () => {
    const { token } = await cajaLista();
    // La app y la base no comparten reloj, y la base guarda microsegundos: un cierre en el mismo
    // milisegundo (o con la app un poco atrasada) quedaba antes de la apertura y la base lo
    // rechazaba (turno_cierre_despues_de_apertura). Aquí el reloj de la app va un minuto atrás.
    const atrasado = new Date(Date.now() - 60_000);
    const r = await cerrarTurno(encargada1, token, { contado: contado("100.00") }, null, atrasado);
    const turno = await estadoTurno(r.turnoId);
    expect(turno?.estado).toBe("cerrado");
    expect(turno?.cerradoEn?.getTime()).toBeGreaterThanOrEqual(turno?.abiertoEn.getTime() ?? 0);
  });

  it("la vendedora no cierra ni lee el reporte", async () => {
    const { token } = await cajaLista();
    expect(await codigoDe(cerrarTurno(vendedora, token, { contado: contado("100") }, null))).toBe(
      "NO_AUTORIZADO",
    );
    const r = await cerrarTurno(encargada1, token, { contado: contado("100") }, null);
    expect(await codigoDe(leerReporteCierre(vendedora, r.turnoId))).toBe("NO_AUTORIZADO");
  });

  it("dos cierres a la vez: uno cierra y el otro no encuentra turno", async () => {
    const { token } = await cajaLista();
    const resultados = await Promise.allSettled([
      cerrarTurno(encargada1, token, { contado: contado("100") }, null),
      cerrarTurno(admin, token, { contado: contado("100") }, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallo = resultados.find((r) => r.status === "rejected");
    expect((fallo?.reason as { codigo?: string }).codigo).toBe("SIN_TURNO");
  });

  it("una venta a la vez que el cierre: si se registró, el arqueo la cuenta", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "25.00", stock: 5, costo: "10" });
    const [venta, cierre] = await Promise.allSettled([
      registrarVenta(vendedora, token, ventaSimple(skuId, 1, "25"), null),
      cerrarTurno(encargada1, token, { contado: contado("100"), observacion: "Prueba" }, null),
    ]);
    expect(cierre.status).toBe("fulfilled");
    if (cierre.status !== "fulfilled") return;
    const esperado = cierre.value.filas[0]?.esperado;
    if (venta.status === "fulfilled") expect(esperado).toBe("125.00");
    else {
      expect((venta.reason as { codigo?: string }).codigo).toBe("SIN_TURNO");
      expect(esperado).toBe("100.00");
    }
  });

  it("cierra un turno de un día anterior", async () => {
    const { token } = await cajaLista();
    const { turnoId } = await listarVentasDelTurno(encargada1, token);
    await db()
      .update(turnoCaja)
      .set({ abiertoEn: new Date(Date.now() - 26 * 60 * 60 * 1000) })
      .where(eq(turnoCaja.id, turnoId ?? ""));
    const r = await cerrarTurno(encargada1, token, { contado: contado("100.00") }, null);
    expect(r.turnoId).toBe(turnoId);
    expect((await estadoTurno(r.turnoId))?.estado).toBe("cerrado");
  });

  it("las solicitudes remotas pendientes de la caja vencen al cerrar", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "9.000000" });
    const { aprobacionIds } = await solicitarAprobacion(
      vendedora,
      token,
      [{ skuId, cantidad: 1, total: "10.00", clienteId: null }],
      null,
    );
    await cerrarTurno(encargada1, token, { contado: contado("100") }, null);
    const [fila] = await db()
      .select({ estado: aprobacion.estado })
      .from(aprobacion)
      .where(eq(aprobacion.id, aprobacionIds[0] ?? ""));
    expect(fila?.estado).toBe("vencida");
  });
});
