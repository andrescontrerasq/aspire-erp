import { describe, expect, it } from "vitest";
import {
  errorApi,
  paginaInstantanea,
  respuestaCancelacion,
  solicitudCancelacion,
  respuestaCotizacionEnvio,
  respuestaDisponibilidad,
  respuestaLocales,
  respuestaPedidoCreado,
  respuestaReconciliacion,
  solicitudCotizacionEnvio,
  solicitudDisponibilidad,
  solicitudPedido,
  solicitudReconciliacion,
} from ".";
import {
  clienteDni,
  datosPrecio,
  entregaDespacho,
  pedidoBoleta,
  sin,
  sobre,
  UUID_A,
  UUID_B,
} from "./fixtures";

describe("POST /v1/disponibilidad (sección 5.2)", () => {
  const linea = { sku_id: UUID_B, cantidad: 2 };

  it("acepta de 1 a 50 líneas", () => {
    expect(solicitudDisponibilidad.safeParse({ lineas: [linea] }).success).toBe(true);
    expect(solicitudDisponibilidad.safeParse({ lineas: Array(50).fill(linea) }).success).toBe(true);
  });

  it("rechaza 0 líneas y 51 líneas", () => {
    expect(solicitudDisponibilidad.safeParse({ lineas: [] }).success).toBe(false);
    expect(solicitudDisponibilidad.safeParse({ lineas: Array(51).fill(linea) }).success).toBe(
      false,
    );
  });

  it.each([0, -1, 1.5, "2"])("rechaza la cantidad %j", (cantidad) => {
    expect(solicitudDisponibilidad.safeParse({ lineas: [{ ...linea, cantidad }] }).success).toBe(
      false,
    );
  });

  it("rechaza un campo de más", () => {
    expect(solicitudDisponibilidad.safeParse({ lineas: [linea], almacen_id: UUID_A }).success).toBe(
      false,
    );
  });

  it("9.4: acepta un cupón, con documento opcional; el documento sin cupón no", () => {
    const documento = { tipo_documento: "dni", numero_documento: "45678912" };
    expect(solicitudDisponibilidad.safeParse({ lineas: [linea], cupon: "VERANO10" }).success).toBe(
      true,
    );
    expect(
      solicitudDisponibilidad.safeParse({ lineas: [linea], cupon: "VERANO10", documento }).success,
    ).toBe(true);
    expect(solicitudDisponibilidad.safeParse({ lineas: [linea], documento }).success).toBe(false);
  });

  describe("respuesta", () => {
    const ok = {
      lineas: [{ sku_id: UUID_B, precio: "59.90", nivel: "disponible" }],
      cabe_en_un_almacen: true,
      recojo: [{ local_id: UUID_A, disponible: true }],
    };

    it("acepta precio, nivel y si cabe en un solo almacén", () => {
      expect(respuestaDisponibilidad.safeParse(ok).success).toBe(true);
    });

    it("con cupón: descuento y si participa por línea, y el resumen del cupón", () => {
      const conCupon = {
        lineas: [
          {
            sku_id: UUID_B,
            precio: "59.90",
            nivel: "disponible",
            descuento: "5.99",
            participa_cupon: true,
          },
        ],
        cabe_en_un_almacen: true,
        recojo: [],
        cupon: { tipo: "descuento", descuento: "5.99" },
      };
      expect(respuestaDisponibilidad.safeParse(conCupon).success).toBe(true);
      const conMotivo = { ...conCupon.lineas[0], motivo: "bajo_costo" };
      expect(respuestaDisponibilidad.safeParse({ ...conCupon, lineas: [conMotivo] }).success).toBe(
        false,
      );
    });

    it("nunca devuelve cantidades ni de qué almacén saldría", () => {
      for (const extra of [{ cantidad: 7 }, { existencia: 7 }, { almacen_id: UUID_A }]) {
        const linea = { ...ok.lineas[0]!, ...extra };
        expect(respuestaDisponibilidad.safeParse({ ...ok, lineas: [linea] }).success).toBe(false);
      }
      expect(respuestaDisponibilidad.safeParse({ ...ok, almacen_id: UUID_A }).success).toBe(false);
    });
  });
});

describe("recojo en tienda (recojo-tienda.md)", () => {
  const tienda = {
    id: UUID_A,
    nombre: "Tienda 1",
    direccion: "Av. Prueba 123",
    ubigeo: "150122",
    horario: null,
  };

  it("la disponibilidad por tienda es sí o no, sin cantidades", () => {
    const con = (recojo: unknown) =>
      respuestaDisponibilidad.safeParse({ lineas: [], cabe_en_un_almacen: true, recojo }).success;
    expect(con([{ local_id: UUID_A, disponible: false }])).toBe(true);
    expect(con([{ local_id: UUID_A, disponible: 3 }])).toBe(false);
    expect(con([{ local_id: UUID_A, disponible: true, cantidad: 3 }])).toBe(false);
  });

  it("RC-03, RC-04 y RC-05: lista vacía, horario null o texto", () => {
    expect(respuestaLocales.safeParse({ locales: [] }).success).toBe(true);
    expect(respuestaLocales.safeParse({ locales: [tienda] }).success).toBe(true);
    const conHorario = { ...tienda, horario: "Lun a sáb de 10:00 a 20:00" };
    expect(respuestaLocales.safeParse({ locales: [conHorario] }).success).toBe(true);
  });

  it("RC-08: rechaza un campo de más", () => {
    const mal = { ...tienda, codigo_establecimiento_sunat: "0001" };
    expect(respuestaLocales.safeParse({ locales: [mal] }).success).toBe(false);
  });
});

describe("POST /v1/pedidos: solicitud (sección 5.3)", () => {
  it("acepta una boleta con despacho", () => {
    expect(solicitudPedido.safeParse(pedidoBoleta).success).toBe(true);
  });

  it("acepta un recojo en tienda, sin dirección", () => {
    const recojo = {
      ...pedidoBoleta,
      entrega: { tipo: "recojo", local_id: UUID_B },
      costo_envio_esperado: "0.00",
    };
    expect(solicitudPedido.safeParse(recojo).success).toBe(true);
  });

  it("rechaza una dirección en un recojo (Ley 29733: solo lo necesario)", () => {
    const mal = {
      ...pedidoBoleta,
      entrega: { tipo: "recojo", local_id: UUID_B, direccion: "Av. Larco 123" },
    };
    expect(solicitudPedido.safeParse(mal).success).toBe(false);
  });

  it("acepta un despacho con referencia", () => {
    const entrega = { ...entregaDespacho, referencia: "Frente al parque" };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, entrega }).success).toBe(true);
  });

  it("PW3: el despacho va por ubigeo de 6 dígitos, no por distrito en texto", () => {
    const enTexto = { ...entregaDespacho, distrito: "Miraflores" };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, entrega: enTexto }).success).toBe(false);
    const corto = { ...entregaDespacho, ubigeo: "1501" };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, entrega: corto }).success).toBe(false);
  });

  it("PW7: hasta 10 unidades por línea", () => {
    const linea = (cantidad: number) => [{ ...pedidoBoleta.lineas[0], cantidad }];
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, lineas: linea(10) }).success).toBe(true);
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, lineas: linea(11) }).success).toBe(false);
  });

  it("rechaza un despacho sin dirección o sin ubigeo", () => {
    for (const falta of ["direccion", "ubigeo"] as const) {
      const incompleta = sin(entregaDespacho, falta);
      expect(solicitudPedido.safeParse({ ...pedidoBoleta, entrega: incompleta }).success).toBe(
        false,
      );
    }
  });

  it("acepta una factura con RUC y razón social", () => {
    const factura = {
      ...pedidoBoleta,
      cliente: { ...clienteDni, tipo_documento: "ruc", numero_documento: "20123456789" },
      comprobante: { tipo: "factura", razon_social: "Deportes SAC" },
    };
    expect(solicitudPedido.safeParse(factura).success).toBe(true);
  });

  it("rechaza una factura sin RUC (con DNI)", () => {
    const mal = { ...pedidoBoleta, comprobante: { tipo: "factura", razon_social: "Deportes SAC" } };
    expect(solicitudPedido.safeParse(mal).success).toBe(false);
  });

  it("rechaza una factura sin razón social", () => {
    const mal = {
      ...pedidoBoleta,
      cliente: { ...clienteDni, tipo_documento: "ruc", numero_documento: "20123456789" },
      comprobante: { tipo: "factura" },
    };
    expect(solicitudPedido.safeParse(mal).success).toBe(false);
  });

  it("rechaza un pedido sin documento: la web no vende a VARIOS (punto 10)", () => {
    const sinDocumento = sin(clienteDni, "numero_documento", "tipo_documento");
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, cliente: sinDocumento }).success).toBe(
      false,
    );
    expect(
      solicitudPedido.safeParse({
        ...pedidoBoleta,
        cliente: { ...clienteDni, tipo_documento: "varios" },
      }).success,
    ).toBe(false);
  });

  it.each([
    ["dni", "1234567"],
    ["dni", "123456789"],
    ["dni", "1234567a"],
    ["ruc", "2012345678"],
    ["ruc", "201234567890"],
  ])("rechaza %s con número %s", (tipo_documento, numero_documento) => {
    const cliente = { ...clienteDni, tipo_documento, numero_documento };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, cliente }).success).toBe(false);
  });

  it("acepta carné de extranjería", () => {
    const cliente = { ...clienteDni, tipo_documento: "ce", numero_documento: "001234567" };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, cliente }).success).toBe(true);
  });

  it("exige el consentimiento aceptado y su fecha", () => {
    for (const consentimiento of [
      { aceptado: false, en: "2026-12-01T15:00:00.000Z" },
      { aceptado: true },
    ]) {
      const cliente = { ...clienteDni, consentimiento };
      expect(solicitudPedido.safeParse({ ...pedidoBoleta, cliente }).success).toBe(false);
    }
  });

  it("el cupón es opcional y es un texto no vacío", () => {
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, cupon: "VERANO10" }).success).toBe(true);
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, cupon: "" }).success).toBe(false);
  });

  it("rechaza un pedido sin líneas y uno con más de 50", () => {
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, lineas: [] }).success).toBe(false);
    const muchas = Array(51).fill(pedidoBoleta.lineas[0]);
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, lineas: muchas }).success).toBe(false);
  });

  it("los precios, el envío y el total esperados son montos de texto", () => {
    const l = { ...pedidoBoleta.lineas[0]!, precio_unitario_esperado: 59.9 };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, lineas: [l] }).success).toBe(false);
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, costo_envio_esperado: "10" }).success).toBe(
      false,
    );
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, total_esperado: 129.8 }).success).toBe(
      false,
    );
  });

  it("rechaza un campo de más en el pedido y en cada línea", () => {
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, descuento: "5.00" }).success).toBe(false);
    const l = { ...pedidoBoleta.lineas[0]!, costo: "30.00" };
    expect(solicitudPedido.safeParse({ ...pedidoBoleta, lineas: [l] }).success).toBe(false);
  });
});

describe("POST /v1/pedidos: respuesta 201", () => {
  const creado = {
    pedido_id: "PW-000001",
    vence_en: "2026-12-01T15:30:00.000Z",
    lineas: [
      {
        sku_id: UUID_B,
        cantidad: 2,
        precio_unitario: "59.90",
        descuento: "0.00",
        total: "119.80",
        participa_cupon: false,
      },
    ],
    descuento: "0.00",
    envio: "10.00",
    motivo_envio: "tarifa",
    cupon_aplicado: false,
    total: "129.80",
  };

  it("acepta el pedido creado con montos confirmados", () => {
    expect(respuestaPedidoCreado.safeParse(creado).success).toBe(true);
  });

  it("el número del pedido tiene el formato PW-000001", () => {
    expect(respuestaPedidoCreado.safeParse({ ...creado, pedido_id: "PW-1" }).success).toBe(false);
    expect(respuestaPedidoCreado.safeParse({ ...creado, pedido_id: "PM-000001" }).success).toBe(
      false,
    );
  });

  it("PW8: la línea dice si participa del cupón, nunca el motivo", () => {
    const linea = { ...creado.lineas[0], motivo: "bajo_costo" };
    expect(respuestaPedidoCreado.safeParse({ ...creado, lineas: [linea] }).success).toBe(false);
  });

  it("rechaza un campo de más", () => {
    expect(respuestaPedidoCreado.safeParse({ ...creado, almacen_id: UUID_A }).success).toBe(false);
  });
});

describe("errores de la API (sección 5.1 y 5.3)", () => {
  const base = { mensaje: "No hay stock suficiente de este SKU" };

  it.each([
    "sin_stock",
    "precio_cambio",
    "sin_almacen_unico",
    "clave_reutilizada",
    "pedido_pagado",
    "cupon_invalido",
    "sku_no_disponible",
    "no_autorizado",
    "limite_excedido",
    "solicitud_invalida",
    "cuerpo_muy_grande",
    "tiempo_agotado",
    "no_encontrado",
    "error_interno",
  ])("acepta el código %s", (error) => {
    expect(errorApi.safeParse({ error, ...base }).success).toBe(true);
  });

  it("rechaza un código que no existe y un error sin mensaje", () => {
    expect(errorApi.safeParse({ error: "se_cayo", ...base }).success).toBe(false);
    expect(errorApi.safeParse({ error: "sin_stock" }).success).toBe(false);
  });

  it("sin_stock da el nivel por línea y no la cantidad", () => {
    const bien = {
      error: "sin_stock",
      ...base,
      detalle: { lineas: [{ sku_id: UUID_B, nivel: "agotado" }] },
    };
    expect(errorApi.safeParse(bien).success).toBe(true);
    const mal = {
      error: "sin_stock",
      ...base,
      detalle: { lineas: [{ sku_id: UUID_B, nivel: "agotado", cantidad: 0 }] },
    };
    expect(errorApi.safeParse(mal).success).toBe(false);
  });

  it("PW-35: pedido_ya_existe trae el número del pedido que ya existe", () => {
    const bien = {
      error: "pedido_ya_existe",
      mensaje: "Ese pedido ya existe",
      detalle: { pedido_id: "PW-000001" },
    };
    expect(errorApi.safeParse(bien).success).toBe(true);
    expect(errorApi.safeParse({ ...bien, detalle: undefined }).success).toBe(false);
  });

  it("precio_cambio devuelve los montos vigentes", () => {
    const bien = {
      error: "precio_cambio",
      mensaje: "Cambió un precio",
      detalle: {
        lineas: [{ sku_id: UUID_B, precio_unitario: "62.90" }],
        envio: "10.00",
        total: "135.80",
      },
    };
    expect(errorApi.safeParse(bien).success).toBe(true);
    const mal = { ...bien, detalle: { ...bien.detalle, total: 135.8 } };
    expect(errorApi.safeParse(mal).success).toBe(false);
  });
});

describe("POST /v1/pedidos/{id}/cancelar (sección 5.4)", () => {
  it("pide el motivo: abandono o pago rechazado", () => {
    expect(solicitudCancelacion.safeParse({ motivo: "abandono" }).success).toBe(true);
    expect(solicitudCancelacion.safeParse({ motivo: "pago_rechazado" }).success).toBe(true);
    expect(solicitudCancelacion.safeParse({ motivo: "otro" }).success).toBe(false);
    expect(solicitudCancelacion.safeParse({}).success).toBe(false);
  });

  it("PW-42: un pedido vencido responde vencido", () => {
    expect(
      respuestaCancelacion.safeParse({ pedido_id: "PW-000001", estado: "vencido" }).success,
    ).toBe(true);
  });

  it("responde el pedido cancelado, igual si se cancela dos veces", () => {
    expect(
      respuestaCancelacion.safeParse({ pedido_id: "PW-000001", estado: "cancelado" }).success,
    ).toBe(true);
    expect(
      respuestaCancelacion.safeParse({ pedido_id: "PW-000001", estado: "pagado" }).success,
    ).toBe(false);
  });
});

describe("GET /v1/catalogo/instantanea (sección 8)", () => {
  it("una página trae los mismos eventos y el cursor de la siguiente", () => {
    const pagina = { items: [sobre("precio", datosPrecio)], siguiente: "cursor-2" };
    expect(paginaInstantanea.safeParse(pagina).success).toBe(true);
    expect(paginaInstantanea.safeParse({ ...pagina, siguiente: null }).success).toBe(true);
  });

  it("rechaza un ítem que no es un evento válido", () => {
    const pagina = { items: [sobre("precio", { precio: 59.9 })], siguiente: null };
    expect(paginaInstantanea.safeParse(pagina).success).toBe(false);
  });
});

describe("POST /v1/reconciliacion (sección 8)", () => {
  const ok = {
    fecha: "2026-12-01",
    corrio_en: "2026-12-01T08:00:00.000Z",
    diferencias: { producto: 0, precio: 2, disponibilidad: 1, tarifa_envio: 0 },
  };

  it("acepta fecha, hora y cuántas diferencias por tipo", () => {
    expect(solicitudReconciliacion.safeParse(ok).success).toBe(true);
  });

  it("rechaza fechas mal escritas y conteos negativos o decimales", () => {
    expect(solicitudReconciliacion.safeParse({ ...ok, fecha: "01/12/2026" }).success).toBe(false);
    expect(
      solicitudReconciliacion.safeParse({ ...ok, diferencias: { ...ok.diferencias, precio: -1 } })
        .success,
    ).toBe(false);
    expect(
      solicitudReconciliacion.safeParse({ ...ok, diferencias: { ...ok.diferencias, precio: 1.5 } })
        .success,
    ).toBe(false);
  });

  it("no admite datos personales ni detalle por entidad (solo conteos)", () => {
    expect(
      solicitudReconciliacion.safeParse({ ...ok, detalle: [{ sku_id: UUID_B }] }).success,
    ).toBe(false);
    expect(solicitudReconciliacion.safeParse({ ...ok, correo: "a@b.com" }).success).toBe(false);
  });

  it("la respuesta dice si se registró o ya estaba, sin nada de más", () => {
    expect(respuestaReconciliacion.safeParse({ id: UUID_B, estado: "registrado" }).success).toBe(
      true,
    );
    expect(respuestaReconciliacion.safeParse({ id: UUID_B, estado: "ya_registrado" }).success).toBe(
      true,
    );
    expect(
      respuestaReconciliacion.safeParse({ id: UUID_B, estado: "registrado", token: "x" }).success,
    ).toBe(false);
  });
});

describe("POST /v1/envio/cotizacion (envios.md, sección 7)", () => {
  it("acepta despacho con ubigeo y recojo sin destino", () => {
    expect(
      solicitudCotizacionEnvio.safeParse({
        entrega: "despacho",
        ubigeo: "150122",
        total_productos: "120.00",
      }).success,
    ).toBe(true);
    expect(
      solicitudCotizacionEnvio.safeParse({ entrega: "recojo", total_productos: "0.00" }).success,
    ).toBe(true);
  });

  it("rechaza ubigeos mal escritos, montos sin 2 decimales y campos de más", () => {
    const ok = { entrega: "despacho", ubigeo: "150122", total_productos: "120.00" };
    expect(solicitudCotizacionEnvio.safeParse({ ...ok, ubigeo: "1501" }).success).toBe(false);
    expect(solicitudCotizacionEnvio.safeParse({ ...ok, total_productos: "120" }).success).toBe(
      false,
    );
    expect(solicitudCotizacionEnvio.safeParse({ ...ok, direccion: "Av. Larco 123" }).success).toBe(
      false,
    );
    expect(
      solicitudCotizacionEnvio.safeParse({
        entrega: "recojo",
        ubigeo: "150122",
        total_productos: "1.00",
      }).success,
    ).toBe(false);
  });

  it("la respuesta da el envío, el motivo y el plazo; el recojo, sin plazo", () => {
    expect(
      respuestaCotizacionEnvio.safeParse({
        envio: "10.00",
        motivo: "tarifa",
        plazo: { dias_min: 1, dias_max: 2, texto: "1 a 2 días hábiles" },
      }).success,
    ).toBe(true);
    expect(
      respuestaCotizacionEnvio.safeParse({ envio: "0.00", motivo: "recojo", plazo: null }).success,
    ).toBe(true);
    expect(
      respuestaCotizacionEnvio.safeParse({ envio: "0.00", motivo: "cupon", plazo: null }).success,
    ).toBe(false);
    expect(
      respuestaCotizacionEnvio.safeParse({
        envio: "10.00",
        motivo: "tarifa",
        plazo: null,
        zona_id: UUID_A,
      }).success,
    ).toBe(false);
  });

  it("sin cobertura es un error con su propio código", () => {
    expect(
      errorApi.safeParse({
        error: "envio_sin_cobertura",
        mensaje: "Por ahora no hacemos envíos a Loreto",
      }).success,
    ).toBe(true);
  });
});
