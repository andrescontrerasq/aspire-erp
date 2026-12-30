// Impuestos del mes contra PostgreSQL (docs/modulos/contabilidad.md §12, entrega 9.2b). Se corren
// con `pnpm test:integracion`. Otras pruebas emiten comprobantes en paralelo, así que se buscan
// los de esta prueba por su id en vez de comparar los totales del mes.
import { obtenerDb } from "@aspire/db";
import { comprobante } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { anularVenta } from "../ventas/servicio-anulacion";
import { buscarVentaParaDevolver, registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { registrosDelMes } from "./registros";
import { reporteImpuestos, ventasParaImpuestos } from "./servicio";

let admin: ActorConDatos;
let encargada: ActorConDatos;
let idVenta: string;
let idNota: string;
let idAnulada: string;
let vendidaSerie: string;
let vendidaNumero: number;
let anuladaNumero: number;

async function comprobanteDe(campo: "ventaId" | "devolucionId", id: string): Promise<string> {
  const [fila] = await obtenerDb()
    .select({ id: comprobante.id })
    .from(comprobante)
    .where(eq(comprobante[campo], id));
  if (!fila) throw new Error("Sin comprobante");
  return fila.id;
}

beforeAll(async () => {
  const ctx = await prepararPos("it.impuestos");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  const { token } = await cajaLista();
  const skuId = await skuConStock({ precio: "59.00", stock: 10, costo: "25" });

  // 2 a S/ 59.00 = 118.00 (base 100.00, IGV 18.00); se devuelve 1 (base 50.00, IGV 9.00).
  const vendida = await registrarVenta(ctx.vendedora, token, ventaSimple(skuId, 2, "118.00"), null);
  idVenta = await comprobanteDe("ventaId", vendida.ventaId);
  vendidaSerie = vendida.serie;
  vendidaNumero = vendida.correlativo;
  const buscada = await buscarVentaParaDevolver(encargada, {
    serie: vendida.serie,
    correlativo: vendida.correlativo,
  });
  const devolucion = await registrarDevolucion(
    encargada,
    token,
    {
      ventaId: vendida.ventaId,
      lineas: [{ ventaLineaId: buscada.lineas[0]?.ventaLineaId ?? "", cantidad: 1 }],
      motivo: "falla",
      condicionesConfirmadas: false,
      reembolso: { medio: "efectivo" },
    },
    null,
  );
  idNota = await comprobanteDe("devolucionId", devolucion.devolucionId);

  const anulada = await registrarVenta(ctx.vendedora, token, ventaSimple(skuId, 1, "59.00"), null);
  idAnulada = await comprobanteDe("ventaId", anulada.ventaId);
  anuladaNumero = anulada.correlativo;
  await anularVenta(
    ctx.vendedora,
    token,
    { ventaId: anulada.ventaId, aprobadorId: encargada.id, pin: PIN, motivo: "Error" },
    null,
  );
});

describe("lo que leen las reglas", () => {
  it("la venta suma, la nota resta y la anulada no cuenta (RE-02, RE-06)", async () => {
    const docs = await ventasParaImpuestos(diaEnLima(new Date()));
    const de = (id: string) => docs.find((d) => d.id === id);
    expect(de(idVenta)).toMatchObject({
      tipo: "comprobante",
      base: "100.00",
      igv: "18.00",
      anulado: false,
    });
    expect(de(idNota)).toMatchObject({
      tipo: "nota_credito",
      base: "50.00",
      igv: "9.00",
      anulado: false,
    });
    expect(de(idAnulada)?.anulado).toBe(true);
  });
});

describe("reporteImpuestos", () => {
  it("arma el mes en curso con los meses del año y el aviso del tope", async () => {
    const mes = diaEnLima(new Date()).slice(0, 7);
    const r = await reporteImpuestos(admin, { mes });
    expect(r.mes).toBe(mes);
    expect(r.enCurso).toBe(true);
    expect(r.antesDelInicio).toBe(false);
    expect(r.actual?.mes).toBe(mes);
    expect(r.mesesDelAnio.at(-1)?.mes).toBe(mes);
    expect(r.tope).toBe("525000.00");
  });

  it("antes de diciembre de 2026 no hay cifras", async () => {
    const r = await reporteImpuestos(admin, { mes: "2026-11" });
    expect(r.antesDelInicio).toBe(true);
    expect(r.actual).toBeNull();
  });

  it("RE-P5: lo ven admin, contador y gerente; la encargada no", async () => {
    expect(await codigoDe(reporteImpuestos(encargada, {}))).toBe("NO_AUTORIZADO");
    await expect(reporteImpuestos(await actorDemo("demo.contador"), {})).resolves.toBeDefined();
    await expect(reporteImpuestos(await actorDemo("demo.gerente"), {})).resolves.toBeDefined();
  });
});

describe("registros para el contador (§12.5)", () => {
  it("la venta y su nota salen con sus montos; la anulada, en 0 con su estado", async () => {
    const r = await registrosDelMes(await actorDemo("demo.contador"), {
      mes: diaEnLima(new Date()).slice(0, 7),
    });
    const venta = r.ventas.find((v) => v.serie === vendidaSerie && v.numero === vendidaNumero);
    expect(venta).toMatchObject({ base: "100.00", igv: "18.00", total: "118.00", cuenta: true });
    const nota = r.ventas.find((v) => v.modifica === `${vendidaSerie}-${String(vendidaNumero)}`);
    expect(nota).toMatchObject({ tipo: "Nota de crédito", base: "50.00", igv: "9.00" });
    const anulada = r.ventas.find((v) => v.serie === vendidaSerie && v.numero === anuladaNumero);
    expect(anulada).toMatchObject({ base: "0.00", total: "0.00", cuenta: false });
    expect(anulada?.estadoSunat).toBe("por dar de baja");
  });

  it("los baja el contador y el admin; el gerente no (llevan datos de clientes)", async () => {
    await expect(registrosDelMes(admin, {})).resolves.toBeDefined();
    expect(await codigoDe(registrosDelMes(await actorDemo("demo.gerente"), {}))).toBe(
      "NO_AUTORIZADO",
    );
  });
});
