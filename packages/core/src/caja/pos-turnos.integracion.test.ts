// «Turnos» en el ERP (docs/modulos/pos.md, pantalla 9 y punto 49; entrega C4b).
// Usa la tienda TDA2 con usuarios propios (it.posturnos.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { turnoCaja } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, crearCaja, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { anularVenta } from "../ventas/servicio-anulacion";
import { registrarVenta } from "../ventas/servicio-venta";
import { listarVentasDelTurno } from "../ventas/servicio-ventas-turno";
import { cerrarTurno } from "./servicio-cierre";
import { vincularEquipo } from "./servicio-equipos";
import { listarTurnos, type TurnoResumen } from "./servicio-reporte-turnos";
import { abrirTurno } from "./servicio-turnos";

const db = () => obtenerDb();
let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let tienda2: string;

const contado = (efectivo: string, otros: Partial<Record<string, string>> = {}) => ({
  efectivo,
  yape: "",
  plin: "",
  tarjeta: "",
  transferencia: "",
  ...otros,
});

const fechaLima = (fecha: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(fecha);
const hoy = () => fechaLima(new Date());

function buscar(lista: TurnoResumen[], id: string): TurnoResumen | undefined {
  return lista.find((t) => t.id === id);
}

beforeAll(async () => {
  ({ admin, encargada1, vendedora, tienda2 } = await prepararPos("it.posturnos"));
});

afterAll(async () => {
  await cerrarDb();
});

describe("listar turnos", () => {
  it("un turno cerrado trae sus ventas sin las anuladas, las diferencias y la observación", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "40.00", stock: 10, costo: "10" });
    await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "40"), null);
    await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "0"),
        pagos: [{ medio: "yape", monto: "40.00", numeroOperacion: "901" }],
      },
      null,
    );
    const anulada = await registrarVenta(vendedora, token, ventaSimple(skuId, 2, "80"), null);
    await anularVenta(
      vendedora,
      token,
      { ventaId: anulada.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "Error" },
      null,
    );
    // Efectivo esperado 140.00, contado 138.50; Yape cuadra.
    const { turnoId } = await cerrarTurno(
      encargada1,
      token,
      { contado: contado("138.50", { yape: "40.00" }), observacion: "Faltó sencillo" },
      null,
    );

    const lista = await listarTurnos(encargada1, { localId: tienda2, desde: hoy(), hasta: hoy() });
    const turno = buscar(lista, turnoId);
    expect(turno).toMatchObject({
      estado: "cerrado",
      abiertoPor: encargada1.nombre,
      cerradoPor: encargada1.nombre,
      fondoInicial: "100.00",
      diferenciaFondo: "0.00",
      ventas: { cantidad: 2, total: "80.00" },
      diferencias: [{ medio: "efectivo", diferencia: "-1.50" }],
      observacion: "Faltó sencillo",
    });
    expect(turno?.cerradoEn).toBeInstanceOf(Date);
    // Nunca el costo ni lo esperado.
    expect(JSON.stringify(turno)).not.toMatch(/costo|esperado/i);
  });

  it("un turno abierto sale sin ventas ni arqueo", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "25.00", stock: 5, costo: "10" });
    await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "25"), null);
    const { turnoId } = await listarVentasDelTurno(encargada1, token);
    const abierto = buscar(await listarTurnos(admin, { localId: tienda2 }), turnoId ?? "");
    expect(abierto).toMatchObject({
      estado: "abierto",
      ventas: null,
      diferencias: null,
      cerradoPor: null,
    });
    await cerrarTurno(encargada1, token, { contado: contado("125.00") }, null);
  });

  it("dice la diferencia del fondo inicial con el fondo fijo y la observación de apertura", async () => {
    const cajaId = await crearCaja();
    const { token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop IT" }, null);
    const { turnoId } = await abrirTurno(
      encargada1,
      token,
      { fondoContado: "90.00", observacion: "El turno anterior dejó 90" },
      null,
    );
    const turno = buscar(await listarTurnos(encargada1, { localId: tienda2 }), turnoId);
    expect(turno).toMatchObject({
      estado: "abierto",
      fondoInicial: "90.00",
      diferenciaFondo: "-10.00",
      observacionApertura: "El turno anterior dejó 90",
    });
    await cerrarTurno(encargada1, token, { contado: contado("90.00") }, null);
  });

  it("filtra por la fecha de apertura en hora de Lima", async () => {
    const { token } = await cajaLista();
    const { turnoId } = await cerrarTurno(encargada1, token, { contado: contado("100") }, null);
    // Un día lejano y distinto en cada corrida: el listado corta en LIMITE_TURNOS filas, y si la prueba
    // movía siempre el turno a «hace tres días», cada corrida sumaba un turno a ese mismo día en la
    // base local hasta que el turno de la prueba quedaba fuera del tope.
    const diasAtras = 10 + Math.floor(Math.random() * 3000);
    const diaLejano = new Date(Date.now() - diasAtras * 24 * 60 * 60 * 1000);
    await db().update(turnoCaja).set({ abiertoEn: diaLejano }).where(eq(turnoCaja.id, turnoId));

    const deHoy = await listarTurnos(admin, { localId: tienda2, desde: hoy(), hasta: hoy() });
    expect(buscar(deHoy, turnoId)).toBeUndefined();
    const dia = fechaLima(diaLejano);
    const deEseDia = await listarTurnos(admin, { localId: tienda2, desde: dia, hasta: dia });
    expect(buscar(deEseDia, turnoId)).toBeDefined();
    expect(deEseDia.every((t) => fechaLima(t.abiertoEn) === dia)).toBe(true);
    // Una fecha mal escrita se ignora (ese extremo queda abierto), no rompe.
    const malEscrita = await listarTurnos(admin, { localId: tienda2, desde: "ayer", hasta: dia });
    expect(buscar(malEscrita, turnoId)).toBeDefined();
  });
});

describe("permisos de «Turnos»", () => {
  it("la encargada de otra tienda no ve los de TDA2 ni los pide por su id", async () => {
    const { token } = await cajaLista();
    const { turnoId } = await cerrarTurno(encargada1, token, { contado: contado("100") }, null);
    const encargadaTda1 = await actorDemo("demo.encargada");
    const suyos = await listarTurnos(encargadaTda1);
    expect(buscar(suyos, turnoId)).toBeUndefined();
    expect(await codigoDe(listarTurnos(encargadaTda1, { localId: tienda2 }))).toBe("NO_AUTORIZADO");
  });

  it("gerente, contador y operaciones ven todas las tiendas; la vendedora no entra", async () => {
    const { token } = await cajaLista();
    const { turnoId } = await cerrarTurno(encargada1, token, { contado: contado("100") }, null);
    for (const usuario of ["demo.gerente", "demo.contador", "demo.operaciones"]) {
      const actor = await actorDemo(usuario);
      expect(buscar(await listarTurnos(actor), turnoId)).toBeDefined();
    }
    expect(await codigoDe(listarTurnos(vendedora))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(listarTurnos(vendedora, { localId: tienda2 }))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(listarTurnos(await actorDemo("demo.compras")))).toBe("NO_AUTORIZADO");
  });
});
