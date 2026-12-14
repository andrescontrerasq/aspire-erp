// Servicios del POS contra PostgreSQL (docs/modulos/pos.md, secciones 3 a 7 y 13; entrega B2):
// equipo, turno, venta con kardex y correlativo, aprobaciones y PIN con bloqueo.
// Usa la tienda TDA2 con usuarios propios (it.pos.*) para no tocar los PIN de los usuarios demo.
// Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  aprobacion,
  cliente,
  comprobante,
  comprobanteLinea,
  movimientoKardex,
  pinIntento,
  turnoCaja,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { cajaDelEquipo, desvincularEquipo, vincularEquipo } from "../caja/servicio-equipos";
import { abrirTurno, consultarCaja, registrarMovimientoCaja } from "../caja/servicio-turnos";
import { actorDemo, codigoDe, rucAlAzar } from "../pruebas/integracion";
import {
  cajaLista,
  crearCaja,
  PIN,
  prepararPos,
  skuConStock,
  stockDe,
  ultimoCorrelativo,
  ventaSimple,
} from "../pruebas/pos";
import {
  aprobarConPin,
  cancelarSolicitudes,
  consultarSolicitudes,
  listarAprobadores,
  listarPorAprobar,
  responderAprobacion,
  solicitarAprobacion,
} from "./servicio-aprobaciones";
import { registrarVenta, type DatosVenta } from "./servicio-venta";

const db = () => obtenerDb();

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let encargada2: ActorConDatos;
let vendedora: ActorConDatos;
let vendedoraTda1: ActorConDatos;
/** De TDA1: no puede abrir una caja de TDA2. */
let encargadaTda1: ActorConDatos;
let contador: ActorConDatos;
let almacenTda2: string;

beforeAll(async () => {
  ({ admin, encargada1, encargada2, vendedora, almacenTda2 } = await prepararPos("it.pos"));
  vendedoraTda1 = await actorDemo("demo.vendedora");
  encargadaTda1 = await actorDemo("demo.encargada");
  contador = await actorDemo("demo.contador");
});

afterAll(async () => {
  await cerrarDb();
});

describe("equipo de caja", () => {
  it("solo el admin vincula; el token desvinculado deja de servir", async () => {
    const cajaId = await crearCaja();
    expect(await codigoDe(vincularEquipo(encargada1, { cajaId, nombre: "X" }, null))).toBe(
      "NO_AUTORIZADO",
    );
    const { equipoId, token } = await vincularEquipo(admin, { cajaId, nombre: "Mostrador" }, null);
    expect((await cajaDelEquipo(db(), token))?.cajaId).toBe(cajaId);
    expect((await cajaDelEquipo(db(), token))?.almacenId).toBe(almacenTda2);
    await desvincularEquipo(admin, equipoId, null);
    expect(await cajaDelEquipo(db(), token)).toBeNull();
    expect(await codigoDe(desvincularEquipo(admin, equipoId, null))).toBe("EQUIPO_NO_VINCULADO");
  });

  it("sin equipo vinculado no se abre turno ni se vende", async () => {
    expect(
      await codigoDe(abrirTurno(encargada1, "token-falso", { fondoContado: "100" }, null)),
    ).toBe("EQUIPO_NO_VINCULADO");
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "5" });
    expect(
      await codigoDe(registrarVenta(vendedora, undefined, ventaSimple(skuId, 1, "10"), null)),
    ).toBe("EQUIPO_NO_VINCULADO");
  });
});

describe("turno de caja", () => {
  it("abre con S/ 100.00, no abre un segundo turno y pide observación si el fondo no cuadra", async () => {
    const cajaId = await crearCaja();
    const { token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop" }, null);
    expect(await codigoDe(abrirTurno(vendedora, token, { fondoContado: "100" }, null))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(abrirTurno(encargadaTda1, token, { fondoContado: "100" }, null))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(abrirTurno(encargada1, token, { fondoContado: "90.00" }, null))).toBe(
      "OBSERVACION_REQUERIDA",
    );
    const { turnoId } = await abrirTurno(
      encargada1,
      token,
      { fondoContado: "90.00", observacion: "El turno anterior dejó S/ 90" },
      null,
    );
    const [turno] = await db().select().from(turnoCaja).where(eq(turnoCaja.id, turnoId));
    expect(turno?.fondoInicial).toBe("90.00");
    expect(await codigoDe(abrirTurno(encargada2, token, { fondoContado: "100" }, null))).toBe(
      "TURNO_YA_ABIERTO",
    );
    const estado = await consultarCaja(vendedora, token);
    expect(estado.turno?.id).toBe(turnoId);
    expect(estado.turno?.deOtroDia).toBe(false);
  });

  it("registra movimientos con motivo; la vendedora no", async () => {
    const { token } = await cajaLista();
    await registrarMovimientoCaja(
      encargada1,
      token,
      { tipo: "egreso", monto: "20.00", motivo: "Bolsas" },
      null,
    );
    expect(
      await codigoDe(
        registrarMovimientoCaja(
          vendedora,
          token,
          { tipo: "ingreso", monto: "10", motivo: "Sencillo" },
          null,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
    await expect(
      registrarMovimientoCaja(encargada1, token, { tipo: "egreso", monto: "5", motivo: " " }, null),
    ).rejects.toThrow();
  });

  it("no vende sin turno ni con un turno abierto otro día", async () => {
    const cajaId = await crearCaja();
    const { token } = await vincularEquipo(admin, { cajaId, nombre: "Laptop" }, null);
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "5" });
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 1, "10"), null)),
    ).toBe("SIN_TURNO");
    const { turnoId } = await abrirTurno(encargada1, token, { fondoContado: "100" }, null);
    await db()
      .update(turnoCaja)
      .set({ abiertoEn: new Date(Date.now() - 26 * 3600 * 1000) })
      .where(eq(turnoCaja.id, turnoId));
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 1, "10"), null)),
    ).toBe("TURNO_DE_OTRO_DIA");
    expect(await stockDe(skuId)).toBe(5);
  });
});

describe("venta", () => {
  it("guarda líneas, pagos, comprobante con el correlativo siguiente y su salida del kardex", async () => {
    const { cajaId, token } = await cajaLista();
    const skuId = await skuConStock({ precio: "12.90", stock: 10, costo: "5.000000" });
    const antes = await ultimoCorrelativo(cajaId);

    const r = await registrarVenta(vendedora, token, ventaSimple(skuId, 3, "50.00"), null);
    expect(r.total).toBe("38.70");
    expect(r.vuelto).toBe("11.30");
    expect(r.correlativo).toBe(antes + 1);
    expect(await ultimoCorrelativo(cajaId)).toBe(antes + 1);

    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v).toMatchObject({
      total: "38.70",
      baseImponible: "32.80",
      igv: "5.90",
      createdBy: vendedora.id,
      vendedoraId: vendedora.id,
      tipoComprobante: "03",
    });
    const [linea] = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(linea).toMatchObject({
      cantidad: 3,
      precioLista: "12.90",
      precioUnitario: "12.90",
      origenPrecio: "base",
      descuento: "0.00",
      costoUnitario: "5.000000",
      costoTotal: "15.00",
    });
    const pagos = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, r.ventaId));
    expect(pagos).toHaveLength(1);
    expect(pagos[0]).toMatchObject({
      medioPago: "efectivo",
      monto: "38.70",
      montoRecibido: "50.00",
      vuelto: "11.30",
    });

    const [comp] = await db().select().from(comprobante).where(eq(comprobante.ventaId, r.ventaId));
    expect(comp).toMatchObject({
      estadoSunat: "pendiente",
      correlativo: r.correlativo,
      total: "38.70",
      clienteNombre: "VARIOS",
    });
    const lineasComp = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.comprobanteId));
    expect(lineasComp).toHaveLength(1);

    const [mov] = await db()
      .select()
      .from(movimientoKardex)
      .where(eq(movimientoKardex.ventaLineaId, linea?.id ?? ""));
    expect(mov).toMatchObject({ tipo: "salida_venta", cantidad: -3, saldoCantidad: 7 });
    expect(await stockDe(skuId)).toBe(7);
  });

  it("aplica la escala de 6 unidades y cobra mixto efectivo + Yape", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "12.90", escala6: "11.90", stock: 20, costo: "5" });
    const r = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 6, "0"),
        pagos: [
          { medio: "efectivo", monto: "50.00" },
          { medio: "yape", monto: "21.40", numeroOperacion: "YP-123" },
        ],
      },
      null,
    );
    expect(r.total).toBe("71.40");
    expect(r.vuelto).toBe("0.00");
    const [linea] = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(linea?.origenPrecio).toBe("escala");
    const pagos = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, r.ventaId));
    expect(pagos.map((p) => p.medioPago).sort()).toEqual(["efectivo", "yape"]);
  });

  it("todo o nada: si el cobro o el stock fallan, no se consume el correlativo ni se mueve stock", async () => {
    const { cajaId, token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 2, costo: "5" });
    const antes = await ultimoCorrelativo(cajaId);
    expect(
      await codigoDe(
        registrarVenta(
          vendedora,
          token,
          { ...ventaSimple(skuId, 1, "0"), pagos: [{ medio: "yape", monto: "10.00" }] },
          null,
        ),
      ),
    ).toBe("NUMERO_OPERACION_REQUERIDO");
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 1, "5.00"), null)),
    ).toBe("PAGO_INSUFICIENTE");
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 3, "30.00"), null)),
    ).toBe("STOCK_INSUFICIENTE");
    expect(await ultimoCorrelativo(cajaId)).toBe(antes);
    expect(await stockDe(skuId)).toBe(2);
    const r = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "10.00"), null);
    expect(r.correlativo).toBe(antes + 1);
  });

  it("dos ventas simultáneas del último SKU: una vende y la otra recibe stock insuficiente", async () => {
    const a = await cajaLista();
    const b = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 1, costo: "5" });
    const resultados = await Promise.allSettled([
      registrarVenta(vendedora, a.token, ventaSimple(skuId, 1, "10.00"), null),
      registrarVenta(vendedora, b.token, ventaSimple(skuId, 1, "10.00"), null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === "rejected");
    expect(rechazo?.reason).toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
    });
    expect(await stockDe(skuId)).toBe(0);
  });

  it("ventas simultáneas en la misma caja no repiten correlativo ni dejan huecos", async () => {
    const { cajaId, token } = await cajaLista();
    const skus = await Promise.all(
      [1, 2, 3, 4].map(() => skuConStock({ precio: "10.00", stock: 3, costo: "5" })),
    );
    const antes = await ultimoCorrelativo(cajaId);
    const hechas = await Promise.all(
      skus.map((skuId) => registrarVenta(vendedora, token, ventaSimple(skuId, 1, "10.00"), null)),
    );
    expect(hechas.map((h) => h.correlativo).sort((x, y) => x - y)).toEqual([
      antes + 1,
      antes + 2,
      antes + 3,
      antes + 4,
    ]);
  });

  it("guarda quién atendió y quién cobró; rechaza a una vendedora de otra tienda", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "5" });
    const r = await registrarVenta(
      encargada1,
      token,
      ventaSimple(skuId, 1, "10.00", { vendedoraId: vendedora.id }),
      null,
    );
    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v).toMatchObject({ createdBy: encargada1.id, vendedoraId: vendedora.id });
    expect(
      await codigoDe(
        registrarVenta(
          encargada1,
          token,
          ventaSimple(skuId, 1, "10.00", { vendedoraId: vendedoraTda1.id }),
          null,
        ),
      ),
    ).toBe("VENDEDORA_INVALIDA");
  });

  it("boleta de S/ 700.00 sin documento: pide el cliente; factura con RUC y dirección", async () => {
    const { cajaId, token } = await cajaLista();
    const skuId = await skuConStock({ precio: "100.00", stock: 20, costo: "5" });
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 7, "700.00"), null)),
    ).toBe("CLIENTE_REQUERIDO");
    const [empresa] = await db()
      .insert(cliente)
      .values({
        tipoDocumento: "6",
        numeroDocumento: rucAlAzar(),
        nombre: "Club Deportivo IT SAC",
        direccion: "Av. Prueba 123, Lima",
        createdBy: vendedora.id,
      })
      .returning({ id: cliente.id });
    const antesFactura = await ultimoCorrelativo(cajaId, "01");
    const r = await registrarVenta(
      vendedora,
      token,
      ventaSimple(skuId, 7, "700.00", { clienteId: empresa?.id ?? null, tipoComprobante: "01" }),
      null,
    );
    expect(r.tipoComprobante).toBe("01");
    expect(r.serie.startsWith("F")).toBe(true);
    expect(r.correlativo).toBe(antesFactura + 1);
    expect(
      await codigoDe(
        registrarVenta(
          vendedora,
          token,
          ventaSimple(skuId, 1, "100", { tipoComprobante: "01" }),
          null,
        ),
      ),
    ).toBe("RUC_REQUERIDO");
  });

  it("el contador no vende", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 1, costo: "5" });
    expect(await codigoDe(registrarVenta(contador, token, ventaSimple(skuId, 1, "10"), null))).toBe(
      "NO_AUTORIZADO",
    );
  });
});

describe("descuentos y aprobación con PIN", () => {
  it("hasta el 5 % no pide aprobación; sobre el 5 % la aprueba otra encargada con su PIN", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "100.00", stock: 10, costo: "5" });

    const cinco = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "95.00"),
        lineas: [
          {
            skuId,
            cantidad: 1,
            descuento: { tipo: "porcentaje", valor: "5" },
            motivo: "cliente_frecuente",
          },
        ],
      },
      null,
    );
    expect(cinco.total).toBe("95.00");

    const conDiez = (aprobacionIds: string[]): DatosVenta => ({
      ...ventaSimple(skuId, 1, "90.00"),
      lineas: [
        {
          skuId,
          cantidad: 1,
          descuento: { tipo: "porcentaje", valor: "10" },
          motivo: "ajuste_precio",
          aprobacionIds,
        },
      ],
    });
    expect(await codigoDe(registrarVenta(vendedora, token, conDiez([]), null))).toBe(
      "REQUIERE_APROBACION_DESCUENTO",
    );
    const lineaAAprobar = {
      skuId,
      cantidad: 1,
      total: "90.00",
      clienteId: null,
      motivo: "ajuste_precio" as const,
    };
    // La vendedora no aprueba (aquí vende la encargada 1).
    expect(
      await codigoDe(
        aprobarConPin(
          encargada1,
          token,
          { aprobadorId: vendedora.id, pin: PIN, lineas: [lineaAAprobar] },
          null,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
    const { aprobacionIds } = await aprobarConPin(
      vendedora,
      token,
      { aprobadorId: encargada2.id, pin: PIN, lineas: [lineaAAprobar] },
      null,
    );
    expect(aprobacionIds).toHaveLength(1);
    const r = await registrarVenta(vendedora, token, conDiez(aprobacionIds), null);
    const [linea] = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(linea).toMatchObject({ descuento: "10.00", descuentoAutorizadoPor: encargada2.id });
    const [ap] = await db()
      .select()
      .from(aprobacion)
      .where(eq(aprobacion.id, aprobacionIds[0] ?? ""));
    expect(ap).toMatchObject({ ventaId: r.ventaId, estado: "aprobada", canal: "pin" });

    // Ya usada: no sirve para otra venta.
    expect(await codigoDe(registrarVenta(vendedora, token, conDiez(aprobacionIds), null))).toBe(
      "REQUIERE_APROBACION_DESCUENTO",
    );
  });

  it("la aprobación deja de valer si cambia la cantidad; la encargada no se aprueba a sí misma", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "100.00", stock: 10, costo: "5" });
    const { aprobacionIds } = await aprobarConPin(
      vendedora,
      token,
      {
        aprobadorId: encargada2.id,
        pin: PIN,
        lineas: [{ skuId, cantidad: 1, total: "90.00", clienteId: null, motivo: "ajuste_precio" }],
      },
      null,
    );
    expect(
      await codigoDe(
        registrarVenta(
          vendedora,
          token,
          {
            ...ventaSimple(skuId, 2, "180.00"),
            lineas: [
              {
                skuId,
                cantidad: 2,
                descuento: { tipo: "porcentaje", valor: "10" },
                motivo: "ajuste_precio",
                aprobacionIds,
              },
            ],
          },
          null,
        ),
      ),
    ).toBe("REQUIERE_APROBACION_DESCUENTO");
    expect(
      await codigoDe(
        aprobarConPin(
          encargada1,
          token,
          {
            aprobadorId: encargada1.id,
            pin: PIN,
            lineas: [
              { skuId, cantidad: 1, total: "90.00", clienteId: null, motivo: "ajuste_precio" },
            ],
          },
          null,
        ),
      ),
    ).toBe("AUTOAPROBACION");
  });

  it("el quinto PIN errado bloquea aunque nada se guarde, y bloqueado no acepta ni el correcto", async () => {
    const { cajaId, token } = await cajaLista();
    const skuId = await skuConStock({ precio: "100.00", stock: 10, costo: "5" });
    const pedir = (pin: string) =>
      codigoDe(
        aprobarConPin(
          vendedora,
          token,
          {
            aprobadorId: encargada1.id,
            pin,
            lineas: [
              { skuId, cantidad: 1, total: "90.00", clienteId: null, motivo: "ajuste_precio" },
            ],
          },
          null,
        ),
      );
    for (let i = 0; i < 4; i++) expect(await pedir("000000")).toBe("PIN_INCORRECTO");
    expect(await pedir("000000")).toBe("PIN_BLOQUEADO");
    expect(await pedir(PIN)).toBe("PIN_BLOQUEADO");
    // El bloqueo es de esa caja (pos.md, sección 7, «Bloqueo del PIN por caja»).
    const deEstaCaja = and(
      eq(pinIntento.aprobadorId, encargada1.id),
      eq(pinIntento.cajaId, cajaId),
    );
    const [fila] = await db()
      .select({ hasta: pinIntento.bloqueadoHasta })
      .from(pinIntento)
      .where(deEstaCaja);
    expect(fila?.hasta).not.toBeNull();

    // Pasados los 15 minutos, el correcto entra y reinicia el contador.
    await db()
      .update(pinIntento)
      .set({ bloqueadoHasta: new Date(Date.now() - 1000) })
      .where(deEstaCaja);
    expect(await pedir(PIN)).toBeUndefined();
    const [despues] = await db()
      .select({ fallos: pinIntento.intentosFallidos })
      .from(pinIntento)
      .where(deEstaCaja);
    expect(despues?.fallos).toBe(0);
  });
});

describe("venta bajo costo y aprobación remota", () => {
  it("la caja pide, la encargada no puede responder, el admin aprueba desde «Por aprobar» y se cobra", async () => {
    const { token } = await cajaLista();
    // Valor sin IGV 8.47 < costo 9.00.
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "9.000000" });
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 1, "10.00"), null)),
    ).toBe("REQUIERE_APROBACION_BAJO_COSTO");
    const { aprobacionIds } = await solicitarAprobacion(
      vendedora,
      token,
      [{ skuId, cantidad: 1, total: "10.00", clienteId: null }],
      null,
    );
    const [id] = aprobacionIds;
    if (!id) throw new Error("Sin solicitud.");
    expect((await consultarSolicitudes(vendedora, token, [id]))[0]?.estado).toBe("pendiente");

    expect(await codigoDe(responderAprobacion(encargada1, [id], { aprobar: true }, null))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(listarPorAprobar(encargada1))).toBe("NO_AUTORIZADO");
    const lista = await listarPorAprobar(admin);
    const vista = lista.find((s) => s.ids.includes(id))?.lineas[0];
    expect(vista).toMatchObject({
      costoUnitario: "9.000000",
      totalLinea: "10.00",
      valorUnitario: "8.474576",
    });
    expect(vista?.margen).toBe("-0.53");

    await responderAprobacion(admin, [id], { aprobar: true }, null);
    expect((await consultarSolicitudes(vendedora, token, [id]))[0]?.estado).toBe("aprobada");
    expect(
      await codigoDe(responderAprobacion(admin, [id], { aprobar: false, motivo: "No" }, null)),
    ).toBe("SOLICITUD_RESPONDIDA");

    const r = await registrarVenta(
      vendedora,
      token,
      { ...ventaSimple(skuId, 1, "10.00"), lineas: [{ skuId, cantidad: 1, aprobacionIds }] },
      null,
    );
    const [linea] = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(linea?.bajoCostoAutorizadoPor).toBe(admin.id);
  });

  it("una solicitud vence a los 10 minutos y una cancelada queda vencida", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "9" });
    const pedir = async () =>
      (
        await solicitarAprobacion(
          vendedora,
          token,
          [{ skuId, cantidad: 1, total: "10.00", clienteId: null }],
          null,
        )
      ).aprobacionIds[0] ?? "";
    const vieja = await pedir();
    await db()
      .update(aprobacion)
      .set({ venceEn: new Date(Date.now() - 1000) })
      .where(eq(aprobacion.id, vieja));
    expect(await codigoDe(responderAprobacion(admin, [vieja], { aprobar: true }, null))).toBe(
      "SOLICITUD_VENCIDA",
    );
    expect((await consultarSolicitudes(vendedora, token, [vieja]))[0]?.estado).toBe("vencida");

    const cancelada = await pedir();
    await cancelarSolicitudes(vendedora, token, [cancelada]);
    expect((await consultarSolicitudes(vendedora, token, [cancelada]))[0]?.estado).toBe("vencida");
    expect(await codigoDe(responderAprobacion(admin, [cancelada], { aprobar: true }, null))).toBe(
      "SOLICITUD_VENCIDA",
    );
  });

  it("un rechazo llega a la caja con su motivo", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "9" });
    const { aprobacionIds } = await solicitarAprobacion(
      vendedora,
      token,
      [{ skuId, cantidad: 1, total: "10.00", clienteId: null }],
      null,
    );
    const id = aprobacionIds[0] ?? "";
    expect(
      await codigoDe(responderAprobacion(admin, [id], { aprobar: false }, null)),
    ).not.toBeUndefined();
    await responderAprobacion(
      admin,
      [id],
      { aprobar: false, motivo: "Precio de liquidación vencido" },
      null,
    );
    expect((await consultarSolicitudes(vendedora, token, [id]))[0]).toMatchObject({
      estado: "rechazada",
      motivo: "Precio de liquidación vencido",
    });
  });
});

describe("aprobaciones de varias líneas (C2b)", () => {
  it("con PIN aprueba de una vez las líneas del descuento sobre el total; un PIN errado es un solo intento", async () => {
    const { cajaId, token } = await cajaLista();
    const a = await skuConStock({ precio: "100.00", stock: 5, costo: "5" });
    const b = await skuConStock({ precio: "100.00", stock: 5, costo: "5" });
    const c = await skuConStock({ precio: "50.00", stock: 5, costo: "5" });
    // S/ 180 por A y B: 10 % cada una (sobre el tope de 5 %). C va sin descuento.
    const lineaA = {
      skuId: a,
      cantidad: 1,
      total: "90.00",
      clienteId: null,
      motivo: "cliente_frecuente" as const,
    };
    const lineaB = { ...lineaA, skuId: b };
    const lineaC = { skuId: c, cantidad: 1, total: "50.00", clienteId: null };
    const lineas = [lineaA, lineaB, lineaC];
    // Caja nueva: su contador del PIN empieza en 0.
    expect(
      await codigoDe(
        aprobarConPin(
          vendedora,
          token,
          { aprobadorId: encargada2.id, pin: "000000", lineas },
          null,
        ),
      ),
    ).toBe("PIN_INCORRECTO");
    const [fallos] = await db()
      .select({ n: pinIntento.intentosFallidos })
      .from(pinIntento)
      .where(and(eq(pinIntento.aprobadorId, encargada2.id), eq(pinIntento.cajaId, cajaId)));
    expect(fallos?.n).toBe(1);

    const r = await aprobarConPin(
      vendedora,
      token,
      { aprobadorId: encargada2.id, pin: PIN, lineas },
      null,
    );
    expect(r.aprobacionIds).toHaveLength(2);
    expect(r.lineas.map((l) => l.skuId).sort()).toEqual([a, b].sort());
    const idsDe = (skuId: string) => r.lineas.find((l) => l.skuId === skuId)?.aprobacionIds ?? [];

    const venta = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(a, 1, "180.00"),
        lineas: [
          { skuId: a, cantidad: 1, aprobacionIds: idsDe(a) },
          { skuId: b, cantidad: 1, aprobacionIds: idsDe(b) },
        ],
        descuentoTotal: { total: "180.00", motivo: "cliente_frecuente" },
      },
      null,
    );
    expect(venta.total).toBe("180.00");
    const vendidas = await db()
      .select()
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, venta.ventaId));
    expect(vendidas.map((l) => l.descuentoAutorizadoPor)).toEqual([encargada2.id, encargada2.id]);

    // Si ninguna línea lo necesita, no se pide.
    expect(
      await codigoDe(
        aprobarConPin(
          vendedora,
          token,
          { aprobadorId: encargada2.id, pin: PIN, lineas: [lineaC] },
          null,
        ),
      ),
    ).toBe("APROBACION_INNECESARIA");
    // Un mismo SKU dos veces no es un carrito.
    expect(
      await codigoDe(
        aprobarConPin(
          vendedora,
          token,
          { aprobadorId: encargada2.id, pin: PIN, lineas: [lineaA, lineaA] },
          null,
        ),
      ),
    ).toBe("LINEA_REPETIDA");
  });

  it("una solicitud remota de varias líneas es una tarjeta en «Por aprobar» y se responde junta", async () => {
    const { token } = await cajaLista();
    const bajoCosto = await skuConStock({ precio: "10.00", stock: 5, costo: "9.000000" });
    const conDescuento = await skuConStock({ precio: "100.00", stock: 5, costo: "5" });
    const lineaBajoCosto = { skuId: bajoCosto, cantidad: 2, total: "20.00", clienteId: null };
    // 10 %: lo podría aprobar una encargada, pero va al admin junto con el bajo costo.
    const lineaDescuento = {
      skuId: conDescuento,
      cantidad: 1,
      total: "90.00",
      clienteId: null,
      motivo: "liquidacion" as const,
    };
    // Solo con lo de la encargada, no se pide al admin.
    expect(await codigoDe(solicitarAprobacion(vendedora, token, [lineaDescuento], null))).toBe(
      "APROBACION_CON_PIN",
    );

    const pedida = await solicitarAprobacion(
      vendedora,
      token,
      [lineaBajoCosto, lineaDescuento],
      null,
    );
    expect(pedida.aprobacionIds).toHaveLength(2);
    const solicitud = (await listarPorAprobar(admin)).find((s) =>
      s.ids.includes(pedida.aprobacionIds[0] ?? ""),
    );
    expect([...(solicitud?.ids ?? [])].sort()).toEqual([...pedida.aprobacionIds].sort());
    expect(solicitud?.total).toBe("110.00");
    expect(solicitud?.lineas).toHaveLength(2);
    expect(solicitud?.lineas.find((l) => l.skuId === conDescuento)).toMatchObject({
      tipos: ["descuento_sobre_tope"],
      descuento: "10.00",
      porcentajeDescuento: "10.00",
      motivo: "liquidacion",
    });
    expect(solicitud?.lineas.find((l) => l.skuId === bajoCosto)?.tipos).toEqual([
      "venta_bajo_costo",
    ]);

    await responderAprobacion(admin, pedida.aprobacionIds, { aprobar: true }, null);
    const estados = await consultarSolicitudes(vendedora, token, pedida.aprobacionIds);
    expect(estados.map((e) => e.estado)).toEqual(["aprobada", "aprobada"]);

    const idsDe = (skuId: string) =>
      pedida.lineas.find((l) => l.skuId === skuId)?.aprobacionIds ?? [];
    const venta = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(bajoCosto, 2, "110.00"),
        lineas: [
          { skuId: bajoCosto, cantidad: 2, aprobacionIds: idsDe(bajoCosto) },
          {
            skuId: conDescuento,
            cantidad: 1,
            descuento: { tipo: "monto", valor: "10.00" },
            motivo: "liquidacion",
            aprobacionIds: idsDe(conDescuento),
          },
        ],
      },
      null,
    );
    expect(venta.total).toBe("110.00");
  });

  it("si una fila de la solicitud ya venció, no se responde ninguna", async () => {
    const { token } = await cajaLista();
    const x = await skuConStock({ precio: "10.00", stock: 5, costo: "9" });
    const y = await skuConStock({ precio: "10.00", stock: 5, costo: "9" });
    const pedida = await solicitarAprobacion(
      vendedora,
      token,
      [
        { skuId: x, cantidad: 1, total: "10.00", clienteId: null },
        { skuId: y, cantidad: 1, total: "10.00", clienteId: null },
      ],
      null,
    );
    const [vieja, otra] = pedida.aprobacionIds;
    await db()
      .update(aprobacion)
      .set({ venceEn: new Date(Date.now() - 1000) })
      .where(eq(aprobacion.id, vieja ?? ""));
    expect(
      await codigoDe(responderAprobacion(admin, pedida.aprobacionIds, { aprobar: true }, null)),
    ).toBe("SOLICITUD_VENCIDA");
    const [fila] = await db()
      .select({ estado: aprobacion.estado })
      .from(aprobacion)
      .where(eq(aprobacion.id, otra ?? ""));
    expect(fila?.estado).toBe("pendiente");
  });

  it("lista a quienes aprueban con PIN: encargadas de la tienda y admins, sin quien vende", async () => {
    const { token } = await cajaLista();
    const ids = (await listarAprobadores(encargada1, token)).map((a) => a.id);
    expect(ids).toContain(encargada2.id);
    expect(ids).toContain(admin.id);
    expect(ids).not.toContain(encargada1.id);
    expect(ids).not.toContain(vendedora.id);
    expect(ids).not.toContain(encargadaTda1.id);
    const deLaVendedora = await listarAprobadores(vendedora, token);
    expect(deLaVendedora.map((a) => a.id)).toContain(encargada1.id);
    // Primero las encargadas.
    expect(deLaVendedora[0]?.rol).toBe("encargada");
    expect(await codigoDe(listarAprobadores(contador, token))).toBe("NO_AUTORIZADO");
  });
});
