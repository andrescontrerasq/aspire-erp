import { describe, expect, it } from "vitest";
import {
  armarCorreo,
  armarCorreoCobro,
  pedidoConfirmado,
  type DatosPedidoConfirmado,
} from "./plantillas";

// Datos de PW-01 (docs/modulos/pedido-web.md): A 199.90, B 89.90, envío 0.00, total 289.80.
const pw01: DatosPedidoConfirmado = {
  nombre: "Ana",
  numero: "PW-000001",
  lineas: [
    {
      nombre: "Zapatilla A",
      talla: "40",
      color: "Azul",
      cantidad: 1,
      precioUnitario: "199.90",
      total: "199.90",
    },
    {
      nombre: "Polo B",
      talla: "M",
      color: "Negro",
      cantidad: 1,
      precioUnitario: "89.90",
      total: "89.90",
    },
  ],
  descuento: "0.00",
  envio: "0.00",
  total: "289.80",
  entrega: {
    tipo: "recojo",
    local: "Aspire Miraflores",
    direccion: "Av. Larco 123",
    horario: "10:00 a 20:00",
  },
  documento: { tipo: "DNI", numero: "12348912" },
};

describe("plantillas", () => {
  it("CO-03: la confirmación lleva número, líneas y total, sin costos ni almacén ni DNI completo", () => {
    const { asunto, html, texto } = pedidoConfirmado(pw01);
    for (const versión of [html, texto]) {
      expect(versión).toContain("PW-000001");
      expect(versión).toContain("Zapatilla A");
      expect(versión).toContain("Polo B");
      expect(versión).toContain("S/ 199.90");
      expect(versión).toContain("S/ 89.90");
      expect(versión).toContain("S/ 289.80");
      expect(versión).toContain("DNI ****8912");
      expect(versión).not.toContain("12348912");
      expect(versión.toLowerCase()).not.toContain("costo");
      expect(versión.toLowerCase()).not.toContain("almacén");
    }
    expect(asunto).toBe("Tu pedido PW-000001 está confirmado");
  });

  it("escapa el HTML de todo texto que viene de datos", () => {
    const { html, texto } = pedidoConfirmado({
      ...pw01,
      nombre: '<script>alert("x")</script>',
      lineas: [{ ...pw01.lineas[0]!, nombre: "A & <b>B</b>" }],
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>B</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; &lt;b&gt;B&lt;/b&gt;");
    expect(texto).toContain("<script>"); // el texto plano no interpreta HTML
  });

  it("con descuento lo muestra y con envío lo cobra; los montos tienen dos decimales", () => {
    const { texto } = pedidoConfirmado({ ...pw01, descuento: "10.5", envio: "12", total: "291.8" });
    expect(texto).toContain("Descuento: - S/ 10.50");
    expect(texto).toContain("Envío: S/ 12.00");
    expect(texto).toContain("Total: S/ 291.80");
    expect(pedidoConfirmado(pw01).texto).toContain("Envío: Gratis");
  });

  it("rechaza un monto que no es decimal", () => {
    expect(() => pedidoConfirmado({ ...pw01, total: "1e3" })).toThrow();
  });

  it("el HTML es de una columna de 600 px máximo con colores de la marca", () => {
    const { html } = pedidoConfirmado(pw01);
    expect(html).toContain("max-width:600px");
    expect(html).toContain("#000970");
    expect(html).toContain("#14153F");
  });

  it("comprobante: enlace al PDF solo si es http(s)", () => {
    const base = {
      nombre: "Ana",
      numeroPedido: "PW-000001",
      comprobante: "B004-00000001",
      total: "289.80",
    };
    const ok = armarCorreo({
      tipo: "comprobante",
      datos: { ...base, urlPdf: "https://pse.example.com/p.pdf" },
    });
    expect(ok.html).toContain('href="https://pse.example.com/p.pdf"');
    expect(ok.texto).toContain("https://pse.example.com/p.pdf");
    expect(ok.asunto).toContain("B004-00000001");
    expect(() =>
      armarCorreo({ tipo: "comprobante", datos: { ...base, urlPdf: "javascript:alert(1)" } }),
    ).toThrow();
  });

  it("despachado lleva courier, guía y plazo", () => {
    const { texto } = armarCorreo({
      tipo: "pedido_despachado",
      datos: {
        nombre: "Ana",
        numero: "PW-000001",
        transportista: "Olva",
        guia: "G-77",
        plazo: "2 a 3 días",
      },
    });
    expect(texto).toContain("Olva");
    expect(texto).toContain("G-77");
    expect(texto).toContain("2 a 3 días");
  });

  it("recojo y recordatorio: fecha límite en hora de Lima (CO-08)", () => {
    // Pagado el lunes 14/12 15:00 Lima; día 7 = lunes 21/12. 02:00 UTC del 22 sigue siendo 21 en Lima.
    const datos = {
      nombre: "Ana",
      numero: "PW-000001",
      local: "Aspire Miraflores",
      direccion: "Av. Larco 123",
      horario: "10:00 a 20:00",
      fechaLimite: new Date("2026-12-22T02:00:00Z"),
    };
    const listo = armarCorreo({ tipo: "listo_para_recoger", datos });
    expect(listo.texto).toContain("lunes 21 de diciembre");
    const rec = armarCorreo({ tipo: "recordatorio_recojo", datos });
    expect(rec.asunto).toContain("quedan 2 días");
    expect(rec.texto).toContain("Av. Larco 123");
  });

  it("cancelado: motivo en palabras simples, monto y días de la devolución", () => {
    const { texto } = armarCorreo({
      tipo: "pedido_cancelado",
      datos: {
        nombre: "Ana",
        numero: "PW-000001",
        motivo: "recojo_vencido",
        montoDevuelto: "289.80",
        diasDevolucion: 5,
      },
    });
    expect(texto).toContain("No recogiste tu pedido dentro del plazo");
    expect(texto).toContain("S/ 289.80");
    expect(texto).toContain("5 días");
  });

  it("alerta_tienda: resumen y enlace al ERP, sin saludo a una clienta", () => {
    const { texto, html } = armarCorreo({
      tipo: "alerta_tienda",
      datos: {
        resumen: "3 eventos pasaron a fallido en la última hora.",
        urlErp: "https://erp.example.com/tienda/eventos",
      },
    });
    expect(texto).toContain("3 eventos pasaron a fallido");
    expect(html).toContain("https://erp.example.com/tienda/eventos");
    expect(texto).not.toContain("Hola");
  });

  it("codigo_verificacion (mis-compras.md, regla 2): el código, los 10 minutos y nada de la clienta", () => {
    const { asunto, texto, html } = armarCorreo({
      tipo: "codigo_verificacion",
      datos: { codigo: "048213", minutos: 10 },
    });
    expect(asunto).not.toContain("048213");
    expect(texto).toContain("048213");
    expect(html).toContain("048213");
    expect(texto).toContain("10 minutos");
    expect(texto).toContain("una sola vez");
  });

  it("codigo_puntos (puntos.md, regla 17): el código, los puntos, el monto y los 10 minutos", () => {
    const { asunto, texto, html } = armarCorreo({
      tipo: "codigo_puntos",
      datos: { codigo: "731904", minutos: 10, puntos: 250, monto: "5.00" },
    });
    expect(asunto).not.toContain("731904");
    expect(texto).toContain("731904");
    expect(html).toContain("731904");
    expect(texto).toContain("250 puntos");
    expect(texto).toContain("S/ 5.00");
    expect(texto).toContain("10 minutos");
  });

  it("terminos_puntos (regla 2): saludo, cada párrafo y la versión", () => {
    const { texto } = armarCorreo({
      tipo: "terminos_puntos",
      datos: { nombre: "Ana", version: "2026-12", parrafos: ["Primero.", "Segundo."] },
    });
    expect(texto).toContain("Ana");
    expect(texto).toContain("Primero.");
    expect(texto).toContain("Segundo.");
    expect(texto).toContain("2026-12");
  });

  it("aviso_vencimiento_puntos (regla 24): cuántos puntos, cuánto valen y cuándo vencen", () => {
    const { asunto, texto } = armarCorreo({
      tipo: "aviso_vencimiento_puntos",
      datos: { nombre: "Ana", puntos: 800, valor: "16.00", vencen: "15 dic. 2026" },
    });
    expect(asunto).toContain("15 dic. 2026");
    expect(texto).toContain("800 puntos");
    expect(texto).toContain("S/ 16.00");
  });

  // Cobro «a revisar» (pago-web.md, sección 12): Rosa pagó 289.70 por un pedido de 289.80.
  const cobroRosa = { nombre: "Rosa", numero: "PW-000001", monto: "289.70", moneda: "PEN" };

  it("RV-12: pago en revisión dice cuánto llegó y que no pague otra vez, sin prometer un plazo", () => {
    const { asunto, texto, html } = armarCorreoCobro({
      tipo: "pago_en_revision",
      datos: cobroRosa,
    });
    expect(asunto).toContain("PW-000001");
    for (const version of [texto, html]) {
      expect(version).toContain("Rosa");
      expect(version).toContain("PW-000001");
      expect(version).toContain("S/ 289.70");
      expect(version).toContain("no pagues otra vez");
      expect(version).toContain("Te avisaremos por este correo");
      expect(version).not.toMatch(/hábil|\bhoras?\b|\bdías?\b|mañana|transacción|tarjeta/i);
    }
  });

  it("RV-13: un cobro en otra moneda no se muestra en soles", () => {
    const datos = { ...cobroRosa, monto: "289.80", moneda: "USD" };
    for (const { texto, html } of [
      armarCorreoCobro({ tipo: "pago_en_revision", datos }),
      armarCorreoCobro({
        tipo: "pago_resuelto",
        datos: { ...datos, resolucion: "devuelto", diasDevolucion: 15 },
      }),
    ]) {
      expect(texto).toContain("USD 289.80");
      expect(`${texto}${html}`).not.toContain("S/");
    }
  });

  it("RV-14: devuelto dice el monto y hasta 15 días", () => {
    const { texto, html } = armarCorreoCobro({
      tipo: "pago_resuelto",
      datos: { ...cobroRosa, resolucion: "devuelto", diasDevolucion: 15 },
    });
    for (const version of [texto, html]) {
      expect(version).toContain("Te devolvimos S/ 289.70");
      expect(version).toContain("PW-000001");
      expect(version).toContain("hasta 15 días");
    }
  });

  it("RV-15: atendido no dice que se devolvió dinero", () => {
    const { asunto, texto, html } = armarCorreoCobro({
      tipo: "pago_resuelto",
      datos: { ...cobroRosa, resolucion: "atendido", diasDevolucion: 15 },
    });
    expect(texto).toContain("S/ 289.70");
    expect(texto).toContain("PW-000001");
    expect(`${asunto}${texto}${html}`).not.toMatch(/devol|devuel|15 días/i);
  });

  it("el asunto no admite saltos de línea", () => {
    const { asunto } = pedidoConfirmado({ ...pw01, numero: "PW-1\r\nBcc: x@y.z" });
    expect(asunto).not.toMatch(/[\r\n]/);
  });
});
