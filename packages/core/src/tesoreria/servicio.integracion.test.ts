// Cuadro de banco y efectivo contra PostgreSQL (docs/modulos/contabilidad.md §12.6, 9.4b). Se
// corren con `pnpm test:integracion`. Cada corrida usa su propia caja y una cuenta de banco con
// nombre al azar, y busca sus renglones por id: otras pruebas venden en paralelo.
import { obtenerDb } from "@aspire/db";
import { cuentaDinero, movimientoDinero } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { registrarMovimientoCaja } from "../caja/servicio-turnos";
import { actorDemo } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  anularMovimientoDinero,
  asignarMedioACuenta,
  crearCuentaDinero,
  cuadroDinero,
  editarCuentaDinero,
  registrarMovimientoDinero,
  registrarTrasladoDinero,
  sustentarMovimientoDinero,
} from "./servicio";

let admin: ActorConDatos;
let contador: ActorConDatos;
let cuentaCaja: string;
let cuentaBoveda: string;
let banco: string;
let ventaPagoMonto: string;
let pagoMenorId: string;
const hoy = diaEnLima(new Date());

beforeAll(async () => {
  const ctx = await prepararPos("it.tesoreria");
  admin = ctx.admin;
  contador = await actorDemo("demo.contador");
  const { cajaId, token } = await cajaLista();
  const [c] = await obtenerDb()
    .select({
      id: cuentaDinero.id,
      localId: sql<string>`(select local_id from erp.caja where id = ${cajaId})`,
    })
    .from(cuentaDinero)
    .where(eq(cuentaDinero.cajaId, cajaId));
  if (!c) throw new Error("La caja no tiene su cuenta (CB-P2).");
  cuentaCaja = c.id;
  const [b] = await obtenerDb()
    .select({ id: cuentaDinero.id })
    .from(cuentaDinero)
    .where(eq(cuentaDinero.localId, c.localId));
  if (!b) throw new Error("La tienda no tiene su bóveda (CB-P2).");
  cuentaBoveda = b.id;

  const skuId = await skuConStock({ precio: "59.00", stock: 5, costo: "25" });
  await registrarVenta(ctx.vendedora, token, ventaSimple(skuId, 1, "59.00"), null);
  ventaPagoMonto = "59.00";
  await registrarMovimientoCaja(
    ctx.encargada1,
    token,
    { tipo: "egreso", monto: "30.00", motivo: "a bóveda", aBoveda: true },
    null,
  );
  pagoMenorId = (
    await registrarMovimientoCaja(
      ctx.encargada1,
      token,
      { tipo: "egreso", monto: "8.00", motivo: "taxi" },
      null,
    )
  ).movimientoId;

  banco = (
    await crearCuentaDinero(
      admin,
      { tipo: "banco", nombre: `Banco IT ${crypto.randomUUID().slice(0, 8)}` },
      null,
    )
  ).id;
  await editarCuentaDinero(
    admin,
    {
      id: banco,
      nombre: (await nombreDe(banco)) ?? "",
      activa: true,
      saldoInicial: "10000",
      saldoInicialFecha: hoy,
    },
    null,
  );
});

async function nombreDe(id: string): Promise<string | undefined> {
  const [f] = await obtenerDb()
    .select({ n: cuentaDinero.nombre })
    .from(cuentaDinero)
    .where(eq(cuentaDinero.id, id));
  return f?.n;
}

describe("lo que el ERP ya sabe entra solo", () => {
  it("venta en efectivo, retiro a bóveda y pago menor en la cuenta de la caja (CB-01, CB-06, CB-18)", async () => {
    const r = await cuadroDinero(contador, { cuentaId: cuentaCaja });
    const movs = r.filas.map((f) => f.movimiento);
    expect(movs).toContainEqual(
      expect.objectContaining({
        origen: "venta",
        sentido: "ingreso",
        monto: ventaPagoMonto,
        sustento: "sustentado",
      }),
    );
    expect(movs).toContainEqual(
      expect.objectContaining({ origen: "caja", sentido: "salida", monto: "30.00" }),
    );
    expect(movs).toContainEqual(
      expect.objectContaining({
        origenId: pagoMenorId,
        sentido: "salida",
        monto: "8.00",
        sustento: "por_sustentar",
      }),
    );
    // 59 − 30 − 8 = 21 (la caja nueva no tiene saldo inicial; el fondo no es un movimiento).
    expect(r.cuentas.find((c) => c.id === cuentaCaja)?.saldo).toBe("21.00");
  });

  it("el retiro marcado entra en la bóveda de la tienda (CB-18)", async () => {
    const r = await cuadroDinero(contador, { cuentaId: cuentaBoveda });
    expect(r.filas.map((f) => f.movimiento)).toContainEqual(
      expect.objectContaining({ origen: "caja", sentido: "ingreso", monto: "30.00" }),
    );
  });

  it("al pago menor se le pone el comprobante después y queda sustentado (CB-13)", async () => {
    await sustentarMovimientoDinero(
      contador,
      { origen: "caja", origenId: pagoMenorId, comprobante: "Recibo 12", nota: null },
      null,
    );
    const r = await cuadroDinero(contador, { cuentaId: cuentaCaja });
    expect(r.filas.find((f) => f.movimiento.origenId === pagoMenorId)?.movimiento).toMatchObject({
      sustento: "sustentado",
      comprobante: "Recibo 12",
    });
    await expect(
      sustentarMovimientoDinero(
        contador,
        { origen: "caja", origenId: pagoMenorId, comprobante: "x", nota: null },
        null,
      ),
    ).rejects.toMatchObject({ codigo: "YA_SUSTENTADO" });
  });
});

describe("movimientos manuales y saldo del banco", () => {
  it("CB-09 a CB-14: anotar, sustentar, anular y el saldo", async () => {
    const alquiler = await registrarMovimientoDinero(
      contador,
      {
        cuentaId: banco,
        fecha: hoy,
        sentido: "salida",
        monto: "2000",
        descripcion: "Alquiler",
        comprobante: "F001-55",
        numeroOperacion: "OP1",
        nota: null,
      },
      null,
    );
    const comision = await registrarMovimientoDinero(
      contador,
      {
        cuentaId: banco,
        fecha: hoy,
        sentido: "salida",
        monto: "5.90",
        descripcion: "Comisión",
        comprobante: null,
        numeroOperacion: null,
        nota: "pedir constancia",
      },
      null,
    );
    await registrarMovimientoDinero(
      contador,
      {
        cuentaId: banco,
        fecha: hoy,
        sentido: "ingreso",
        monto: "50",
        descripcion: "Yape",
        comprobante: null,
        numeroOperacion: "123456",
        nota: null,
      },
      null,
    );
    let r = await cuadroDinero(contador, { cuentaId: banco });
    expect(r.cuentas.find((c) => c.id === banco)?.saldo).toBe("8044.10");
    expect(r.porSustentar).toBe(2);

    await sustentarMovimientoDinero(
      contador,
      { origen: "manual", origenId: comision.id, comprobante: "Constancia 9", nota: null },
      null,
    );
    await anularMovimientoDinero(contador, { id: alquiler.id, motivo: "monto mal digitado" }, null);
    await registrarMovimientoDinero(
      contador,
      {
        cuentaId: banco,
        fecha: hoy,
        sentido: "salida",
        monto: "2100",
        descripcion: "Alquiler",
        comprobante: "F001-55",
        numeroOperacion: "OP1",
        nota: null,
      },
      null,
    );
    r = await cuadroDinero(contador, { cuentaId: banco });
    expect(r.cuentas.find((c) => c.id === banco)?.saldo).toBe("7944.10");
    expect(r.filas.find((f) => f.movimiento.origenId === alquiler.id)?.movimiento.anulado).toBe(
      true,
    );
    await expect(
      anularMovimientoDinero(contador, { id: alquiler.id, motivo: "otra vez" }, null),
    ).rejects.toMatchObject({
      codigo: "MOVIMIENTO_ANULADO",
    });
  });

  it("CB-12 depósito de bóveda al banco: sale de una y entra en la otra; se anula entero", async () => {
    const antes = await cuadroDinero(contador, {});
    const saldo = (r: typeof antes, id: string) => r.cuentas.find((c) => c.id === id)?.saldo;
    const { trasladoId } = await registrarTrasladoDinero(
      contador,
      {
        desdeCuentaId: cuentaBoveda,
        haciaCuentaId: banco,
        fecha: hoy,
        monto: "10",
        descripcion: "Depósito",
        numeroOperacion: "DEP1",
      },
      null,
    );
    const despues = await cuadroDinero(contador, {});
    expect(Number(saldo(despues, banco)) - Number(saldo(antes, banco))).toBeCloseTo(10);
    const filas = await obtenerDb()
      .select()
      .from(movimientoDinero)
      .where(eq(movimientoDinero.trasladoId, trasladoId));
    expect(filas).toHaveLength(2);
    await anularMovimientoDinero(contador, { id: filas[0]?.id ?? "", motivo: "error" }, null);
    const anuladas = await obtenerDb()
      .select()
      .from(movimientoDinero)
      .where(eq(movimientoDinero.trasladoId, trasladoId));
    expect(anuladas.every((f) => f.anuladoEn !== null)).toBe(true);
  });

  it("CB-17 monto cero: se rechaza", async () => {
    await expect(
      registrarMovimientoDinero(
        contador,
        {
          cuentaId: banco,
          fecha: hoy,
          sentido: "salida",
          monto: "0",
          descripcion: "x",
          comprobante: null,
          numeroOperacion: null,
          nota: null,
        },
        null,
      ),
    ).rejects.toMatchObject({ codigo: "MONTO_INVALIDO" });
  });

  it("la base no deja editar ni borrar un movimiento manual (regla 5)", async () => {
    const m = await registrarMovimientoDinero(
      contador,
      {
        cuentaId: banco,
        fecha: hoy,
        sentido: "ingreso",
        monto: "1",
        descripcion: "x",
        comprobante: "R1",
        numeroOperacion: null,
        nota: null,
      },
      null,
    );
    await expect(
      obtenerDb()
        .update(movimientoDinero)
        .set({ monto: "2.00" })
        .where(eq(movimientoDinero.id, m.id)),
    ).rejects.toThrow();
    await expect(
      obtenerDb().delete(movimientoDinero).where(eq(movimientoDinero.id, m.id)),
    ).rejects.toThrow();
  });
});

describe("cuentas y permisos (CB-P1, CB-P3)", () => {
  it("un medio se asigna a una cuenta de banco, no a una caja", async () => {
    await expect(
      asignarMedioACuenta(admin, { medio: "transferencia", cuentaId: cuentaCaja }, null),
    ).rejects.toMatchObject({
      codigo: "CUENTA_NO_VALIDA",
    });
  });

  it("gerente ve; no anota. Contador no crea cuentas. Encargada no ve", async () => {
    const gerente = await actorDemo("demo.gerente");
    const encargada = await actorDemo("demo.encargada");
    await expect(cuadroDinero(gerente, {})).resolves.toBeDefined();
    await expect(
      registrarMovimientoDinero(
        gerente,
        {
          cuentaId: banco,
          fecha: hoy,
          sentido: "ingreso",
          monto: "1",
          descripcion: "x",
          comprobante: null,
          numeroOperacion: null,
          nota: null,
        },
        null,
      ),
    ).rejects.toMatchObject({ codigo: "NO_AUTORIZADO" });
    await expect(
      crearCuentaDinero(contador, { tipo: "banco", nombre: "No" }, null),
    ).rejects.toMatchObject({
      codigo: "NO_AUTORIZADO",
    });
    await expect(cuadroDinero(encargada, {})).rejects.toMatchObject({ codigo: "NO_AUTORIZADO" });
  });
});
