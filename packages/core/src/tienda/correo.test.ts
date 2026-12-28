// Datos de las plantillas de la clienta a partir del pedido (correo.md, secciones 2 y 3).
import { armarCorreo } from "@aspire/correo";
import { describe, expect, it } from "vitest";
import { datosCorreoPedido, DIAS_DEVOLUCION_PASARELA, type PedidoParaCorreo } from "./correo";

const base: PedidoParaCorreo = {
  numero: "PW-000005",
  nombre: "Lucía Prueba",
  tipoDocumento: "1",
  numeroDocumento: "45678912",
  entrega: "despacho",
  direccion: "Av. Larco 123",
  referencia: "Frente al parque",
  local: null,
  lineas: [
    {
      nombre: "Zapatilla Runner",
      talla: "40",
      color: "Azul",
      cantidad: 1,
      precioUnitario: "199.90",
      total: "179.91",
      descuento: "19.99",
    },
  ],
  costoEnvio: "10.00",
  descuentoEnvio: "0.00",
  total: "189.91",
  pagadoEn: new Date("2026-12-14T20:00:00.000Z"), // lunes 14/12, 15:00 en Lima
  motivoCancelacion: null,
};

describe("datosCorreoPedido", () => {
  it("pedido confirmado (PW-05): descuento de las líneas, envío y total del pedido", () => {
    const d = datosCorreoPedido("pedido_confirmado", base);
    expect(d).toMatchObject({
      tipo: "pedido_confirmado",
      datos: {
        numero: "PW-000005",
        descuento: "19.99",
        envio: "10.00",
        total: "189.91",
        entrega: { tipo: "domicilio", direccion: "Av. Larco 123 · Frente al parque" },
        documento: { tipo: "1", numero: "45678912" },
      },
    });
    // CO-03: el DNI sale enmascarado y sin costos ni almacén.
    const correo = armarCorreo(d);
    expect(correo.texto).toContain("189.91");
    expect(correo.texto).not.toContain("45678912");
    expect(`${correo.html}${correo.texto}`).not.toMatch(/costo|almac/i);
  });

  it("envío gratis por cupón: el envío del correo resta el descuento del envío", () => {
    const d = datosCorreoPedido("pedido_confirmado", {
      ...base,
      lineas: [{ ...base.lineas[0]!, total: "89.90", precioUnitario: "89.90", descuento: "0.00" }],
      costoEnvio: "10.00",
      descuentoEnvio: "10.00",
      total: "89.90",
    });
    expect(d).toMatchObject({ datos: { descuento: "0.00", envio: "0.00", total: "89.90" } });
  });

  it("listo para recoger (DW-04): local, horario y fecha límite del día 7 a las 22:00", () => {
    const d = datosCorreoPedido("listo_para_recoger", {
      ...base,
      entrega: "recojo",
      direccion: null,
      referencia: null,
      local: { nombre: "Tienda 2", direccion: "Jr. Prueba 456", horario: null },
    });
    expect(d).toMatchObject({
      tipo: "listo_para_recoger",
      // RC-16: sin horario guardado, el texto genérico.
      datos: {
        local: "Tienda 2",
        direccion: "Jr. Prueba 456",
        horario: "El horario de atención de la tienda",
      },
    });
    if (d.tipo !== "listo_para_recoger") throw new Error("tipo");
    // Lunes 21/12 a las 22:00 en Lima = 22/12 03:00 UTC.
    expect(d.datos.fechaLimite.toISOString()).toBe("2026-12-22T03:00:00.000Z");
  });

  it.each(["pedido_confirmado", "listo_para_recoger", "recordatorio_recojo"] as const)(
    "RC-15: %s muestra el horario de la tienda",
    (tipo) => {
      const horario = "Lun a sáb de 10:00 a 20:00";
      const d = datosCorreoPedido(tipo, {
        ...base,
        entrega: "recojo",
        direccion: null,
        referencia: null,
        local: { nombre: "Tienda 1", direccion: "Jr. Prueba 123", horario },
      });
      expect(armarCorreo(d).texto).toContain(horario);
    },
  );

  it("un recojo sin local no se arma", () => {
    expect(() => datosCorreoPedido("listo_para_recoger", base)).toThrow();
  });

  it("cancelado por pago tardío sin stock: devuelve el total en los días de la pasarela", () => {
    const d = datosCorreoPedido("pedido_cancelado", {
      ...base,
      motivoCancelacion: "pago_tardio_sin_stock",
    });
    expect(d).toEqual({
      tipo: "pedido_cancelado",
      datos: {
        nombre: "Lucía Prueba",
        numero: "PW-000005",
        motivo: "pago_tardio_sin_stock",
        montoDevuelto: "189.91",
        diasDevolucion: DIAS_DEVOLUCION_PASARELA,
      },
    });
    expect(
      datosCorreoPedido("pedido_cancelado", { ...base, motivoCancelacion: "cancelado_erp" }),
    ).toMatchObject({ datos: { motivo: "cancelado_desde_erp" } });
  });

  it("un pedido cancelado sin cobro (abandono) no tiene correo de cancelación", () => {
    expect(() =>
      datosCorreoPedido("pedido_cancelado", { ...base, motivoCancelacion: "abandono" }),
    ).toThrow();
  });

  it("DW-01: despachado lleva courier, guía y el plazo de la zona; sin costos ni documento", () => {
    const d = datosCorreoPedido("pedido_despachado", {
      ...base,
      despacho: { courier: "Olva Courier", guia: "OL-123", plazo: "1 a 2 días hábiles" },
    });
    expect(d).toEqual({
      tipo: "pedido_despachado",
      datos: {
        nombre: "Lucía Prueba",
        numero: "PW-000005",
        transportista: "Olva Courier",
        guia: "OL-123",
        plazo: "1 a 2 días hábiles",
      },
    });
    const correo = armarCorreo(d);
    expect(`${correo.html}${correo.texto}`).not.toMatch(/45678912|costo|almac/i);
  });

  it("un despacho sin courier ni guía no se arma", () => {
    expect(() => datosCorreoPedido("pedido_despachado", base)).toThrow();
  });

  it("recordatorio del recojo (DW-05): la misma fecha límite del día 7 a las 22:00", () => {
    const d = datosCorreoPedido("recordatorio_recojo", {
      ...base,
      entrega: "recojo",
      direccion: null,
      referencia: null,
      local: { nombre: "Tienda 2", direccion: "Jr. Prueba 456", horario: null },
    });
    if (d.tipo !== "recordatorio_recojo") throw new Error("tipo");
    expect(d.datos.fechaLimite.toISOString()).toBe("2026-12-22T03:00:00.000Z");
  });

  it("cancelado por recojo vencido (DW-06)", () => {
    expect(
      datosCorreoPedido("pedido_cancelado", { ...base, motivoCancelacion: "recojo_vencido" }),
    ).toMatchObject({ datos: { motivo: "recojo_vencido", montoDevuelto: "189.91" } });
  });
});
