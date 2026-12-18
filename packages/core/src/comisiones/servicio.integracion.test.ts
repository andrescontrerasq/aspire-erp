// Comisiones contra PostgreSQL (docs/modulos/comisiones.md, entrega 10.3c): venta y devolución de
// una vendedora con ficha que comisiona, metas, permisos (CM-26) y cierre inmutable. Usa TDA2.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { comisionCierreLinea, comisionEsquema, ventaLinea } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { diaEnLima } from "../acceso/vigencia";
import type { ActorConDatos } from "../acceso/servicio";
import { crearTrabajador } from "../personal/servicio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { calcularComision } from "./reglas";
import {
  agregarAjuste,
  cerrarMes,
  comisionesDelMes,
  esquemaDelMes,
  guardarEsquema,
  guardarMeta,
  marcarComisiona,
  miComision,
} from "./servicio";

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let tienda2: string;
const dni = () => String(10_000_000 + randomInt(89_999_999));
const mesHoy = diaEnLima(new Date()).slice(0, 7);

beforeAll(async () => {
  // Usuarios nuevos en cada corrida: la ficha es una por usuario y la venta del mes se acumula.
  ({ admin, encargada1, vendedora, tienda2 } = await prepararPos(`it.cm${randomInt(1_000_000)}`));
  // El mes en curso necesita un esquema; si la base aún no tiene, se carga uno directo.
  if (!(await esquemaDelMes(mesHoy))) {
    await obtenerDb()
      .insert(comisionEsquema)
      .values({
        vigenteDesde: `${mesHoy}-01`,
        tasaBase: "1",
        factorLiquidacion: "0.5",
        createdBy: admin.id,
      });
  }
});

afterAll(async () => {
  await cerrarDb();
});

async function fichaQueComisiona(usuarioId: string): Promise<string> {
  const id = await crearTrabajador(
    admin,
    {
      nombres: `IT Comisión ${usuarioId.slice(0, 6)}`,
      tipoDocumento: "1",
      numeroDocumento: dni(),
      telefono: null,
      emergenciaNombre: null,
      emergenciaTelefono: null,
      cargo: "Vendedora",
      localId: tienda2,
      vinculo: "planilla",
      fechaIngreso: "2026-01-01",
      usuarioId,
    },
    null,
  );
  await marcarComisiona(admin, id, true, null);
  return id;
}

describe("comisiones con la base", () => {
  it("venta y devolución de la vendedora suman y restan su base sin IGV (CM-01, CM-12)", async () => {
    const trabajadorId = await fichaQueComisiona(vendedora.id);
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "118.00", stock: 5, costo: "40.000000" });
    const venta = await registrarVenta(vendedora, token, ventaSimple(skuId, 2, "236.00"), null);
    const [linea] = await obtenerDb()
      .select()
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, venta.ventaId));
    if (!linea) throw new Error("Sin línea.");
    expect(linea.baseImponible).toBe("200.00");
    await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );

    const r = await comisionesDelMes(admin, { mes: mesHoy });
    const mia = r.vendedoras.find((v) => v.trabajadorId === trabajadorId);
    expect(r.estado).toBe("abierto");
    expect(mia).toMatchObject({
      comisionable: "200.00",
      devoluciones: "100.00",
      ventaNeta: "100.00",
    });
    const esquema = await esquemaDelMes(mesHoy);
    if (!esquema || !mia) throw new Error("Sin esquema o sin fila.");
    expect(mia.comision).toBe(
      calcularComision({
        comisionable: "200.00",
        liquidacion: "0",
        devoluciones: "100.00",
        devolucionesLiquidacion: "0",
        meta: mia.meta,
        esquema,
      }).comision,
    );

    // CM-26: la vendedora ve solo la suya; no la de otras.
    expect((await miComision(vendedora, mesHoy))?.mia?.ventaNeta).toBe("100.00");
    expect(await codigoDe(comisionesDelMes(vendedora, { mes: mesHoy }))).toBe("NO_AUTORIZADO");
    // La encargada de TDA2 la ve; la de TDA1 no.
    expect(
      (await comisionesDelMes(encargada1, { mes: mesHoy })).vendedoras.some(
        (v) => v.trabajadorId === trabajadorId,
      ),
    ).toBe(true);
    const deTda1 = await actorDemo("demo.encargada");
    expect(
      (await comisionesDelMes(deTda1, { mes: mesHoy })).vendedoras.some(
        (v) => v.trabajadorId === trabajadorId,
      ),
    ).toBe(false);
  });

  it("metas: la encargada hasta fin del mes anterior; después el admin con motivo (CM-22, CM-23)", async () => {
    const otra = await prepararPos(`it.cm2${randomInt(1_000_000)}`);
    const trabajadorId = await fichaQueComisiona(otra.vendedora.id);
    const anio = 2100 + randomInt(800);
    await guardarMeta(
      encargada1,
      trabajadorId,
      { mes: `${anio}-01`, monto: "10000" },
      null,
      new Date(`${anio - 1}-12-31T12:00:00-05:00`),
    );
    expect(
      await codigoDe(
        guardarMeta(
          encargada1,
          trabajadorId,
          { mes: `${anio}-01`, monto: "9000" },
          null,
          new Date(`${anio}-01-02T12:00:00-05:00`),
        ),
      ),
    ).toBe("META_FUERA_DE_PLAZO");
    await guardarMeta(
      admin,
      trabajadorId,
      { mes: `${anio}-01`, monto: "9000", motivo: "Se cerró por obras una semana" },
      null,
      new Date(`${anio}-01-02T12:00:00-05:00`),
    );
  });

  it("cierre: solo desde el mes siguiente, una vez, con ajustes, y la base no deja editarlo (CM-24, CM-25)", async () => {
    const anio = 2100 + randomInt(800);
    const mes = `${anio}-03`;
    await guardarEsquema(
      admin,
      {
        vigenteDesde: `${mes}-01`,
        tasaBase: "1",
        tramos: [{ desdeCumplimiento: "100", tasa: "1.5" }],
        factorLiquidacion: "0.5",
      },
      null,
    );
    const otra = await prepararPos(`it.cm3${randomInt(1_000_000)}`);
    const trabajadorId = await fichaQueComisiona(otra.vendedora.id);
    await agregarAjuste(
      admin,
      trabajadorId,
      { mes, monto: "25.50", motivo: "Venta de noviembre mal asignada" },
      null,
    );
    expect(await codigoDe(cerrarMes(admin, mes, null, new Date(`${mes}-31T12:00:00-05:00`)))).toBe(
      "MES_EN_CURSO",
    );
    expect(
      await codigoDe(cerrarMes(encargada1, mes, null, new Date(`${anio}-04-05T12:00:00-05:00`))),
    ).toBe("NO_AUTORIZADO");
    const cierreId = await cerrarMes(admin, mes, null, new Date(`${anio}-04-05T12:00:00-05:00`));
    const r = await comisionesDelMes(admin, { mes });
    expect(r.estado).toBe("cerrado");
    expect(r.vendedoras.find((v) => v.trabajadorId === trabajadorId)).toMatchObject({
      ventaNeta: "0.00",
      comision: "0.00",
      ajustes: "25.50",
      total: "25.50",
    });
    expect(
      await codigoDe(cerrarMes(admin, mes, null, new Date(`${anio}-04-06T12:00:00-05:00`))),
    ).toBe("MES_YA_CERRADO");
    expect(
      await codigoDe(
        agregarAjuste(admin, trabajadorId, { mes, monto: "1.00", motivo: "Tarde" }, null),
      ),
    ).toBe("MES_YA_CERRADO");
    await expect(
      obtenerDb()
        .update(comisionCierreLinea)
        .set({ ajustes: "0.00", total: "0.00" })
        .where(eq(comisionCierreLinea.cierreId, cierreId)),
    ).rejects.toThrow();
  });
});
