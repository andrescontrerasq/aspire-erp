// Reglas puras de «Mis compras» (docs/modulos/mis-compras.md, casos MC-01 a MC-17, aprobados por
// Andrés el 2026-12-13). Las que tocan la base (vínculo, límites guardados, MC-10 a MC-12 y
// MC-17) están en `mis-compras.integracion.test.ts`; las de la API, en `apps/api`.
import { describe, expect, it } from "vitest";
import {
  armarCompra,
  CODIGO_WEB,
  cifrarCodigo,
  clavesCodigos,
  confirmarIntento,
  correoVerificable,
  descifrarCodigo,
  enmascararCorreoWeb,
  generarCodigo,
  hashCodigo,
  leerClaveCodigos,
  leerCursorCompras,
  cursorCompras,
  type CambioCorreo,
  type CodigoGuardado,
  type FilaCompra,
} from "./mis-compras";

const t = (iso: string) => new Date(iso);

describe("correo verificable (regla 3)", () => {
  it("MC-01: ficha creada en caja con ana@x.pe, sin cambios", () => {
    expect(correoVerificable({ canalOrigen: "caja", email: "ana@x.pe" }, [])).toBe("ana@x.pe");
  });

  it("MC-02: el correo se cambió desde la web a otro@y.pe: va al anterior, de origen erp", () => {
    const cambios: CambioCorreo[] = [
      {
        origen: "web",
        valorAnterior: "ana@x.pe",
        valorNuevo: "otro@y.pe",
        cambiadoEn: t("2026-12-01T10:00:00Z"),
      },
    ];
    expect(correoVerificable({ canalOrigen: "caja", email: "otro@y.pe" }, cambios)).toBe(
      "ana@x.pe",
    );
  });

  it("MC-02 (variante): el último que puso el ERP, aunque después la web lo cambie dos veces", () => {
    const cambios: CambioCorreo[] = [
      {
        origen: "web",
        valorAnterior: "c@z.pe",
        valorNuevo: "d@z.pe",
        cambiadoEn: t("2026-12-03T10:00:00Z"),
      },
      {
        origen: "erp",
        valorAnterior: "ana@x.pe",
        valorNuevo: "c@z.pe",
        cambiadoEn: t("2026-12-02T10:00:00Z"),
      },
      {
        origen: "web",
        valorAnterior: "d@z.pe",
        valorNuevo: "e@z.pe",
        cambiadoEn: t("2026-12-04T10:00:00Z"),
      },
    ];
    expect(correoVerificable({ canalOrigen: "web", email: "e@z.pe" }, cambios)).toBe("c@z.pe");
  });

  it("MC-03: ficha creada por la web, sin cambios en el ERP → ninguno", () => {
    expect(correoVerificable({ canalOrigen: "web", email: "ana@x.pe" }, [])).toBeNull();
    const cambios: CambioCorreo[] = [
      {
        origen: "web",
        valorAnterior: "ana@x.pe",
        valorNuevo: "b@x.pe",
        cambiadoEn: t("2026-12-01T10:00:00Z"),
      },
    ];
    expect(correoVerificable({ canalOrigen: "web", email: "b@x.pe" }, cambios)).toBeNull();
  });

  it("ficha creada por la web y luego corregida en el ERP: vale la del ERP (regla 8)", () => {
    const cambios: CambioCorreo[] = [
      {
        origen: "erp",
        valorAnterior: "ana@x.pe",
        valorNuevo: "ana.real@x.pe",
        cambiadoEn: t("2026-12-01T10:00:00Z"),
      },
    ];
    expect(correoVerificable({ canalOrigen: "web", email: "ana.real@x.pe" }, cambios)).toBe(
      "ana.real@x.pe",
    );
  });

  it("ficha de caja sin correo, que la web llenó después → ninguno", () => {
    const cambios: CambioCorreo[] = [
      {
        origen: "web",
        valorAnterior: null,
        valorNuevo: "ana@x.pe",
        cambiadoEn: t("2026-12-01T10:00:00Z"),
      },
    ];
    expect(correoVerificable({ canalOrigen: "caja", email: "ana@x.pe" }, cambios)).toBeNull();
  });

  it("el ERP borró el correo → ninguno", () => {
    const cambios: CambioCorreo[] = [
      {
        origen: "erp",
        valorAnterior: "ana@x.pe",
        valorNuevo: null,
        cambiadoEn: t("2026-12-01T10:00:00Z"),
      },
    ];
    expect(correoVerificable({ canalOrigen: "erp", email: null }, cambios)).toBeNull();
  });

  it("fichas del chat, del ERP y anteriores a la 0032 (`sin_dato`) cuentan como del ERP", () => {
    for (const canalOrigen of ["pedido", "erp", "sin_dato"] as const) {
      expect(correoVerificable({ canalOrigen, email: "ana@x.pe" }, [])).toBe("ana@x.pe");
    }
  });
});

describe("enmascarado del correo (regla 3, paso 3 del flujo)", () => {
  it("MC-01: ana@x.pe → a**@x.pe", () => {
    expect(enmascararCorreoWeb("ana@x.pe")).toBe("a**@x.pe");
  });

  it("deja la primera letra y el dominio; nunca el usuario completo", () => {
    expect(enmascararCorreoWeb("anita@gmail.com")).toBe("a****@gmail.com");
    expect(enmascararCorreoWeb("a@x.pe")).toBe("*@x.pe");
    expect(enmascararCorreoWeb(" juan.perez@gmail.com ")).toBe("j*********@gmail.com");
  });
});

describe("código (regla 2)", () => {
  it("6 dígitos, con ceros a la izquierda", () => {
    expect(generarCodigo(() => 42)).toBe("000042");
    expect(generarCodigo(() => 999_999)).toBe("999999");
    expect(generarCodigo()).toMatch(/^\d{6}$/);
  });

  it("límites aprobados: 10 minutos, 5 intentos, 3 por documento y hora, 10 por cuenta y día", () => {
    expect(CODIGO_WEB).toMatchObject({
      digitos: 6,
      minutosVigencia: 10,
      intentosMaximos: 5,
      porDocumentoPorHora: 3,
      porCuentaPorDia: 10,
      porPagina: 20,
    });
  });

  const creado = t("2026-12-13T10:00:00Z");
  const vigente: CodigoGuardado = {
    venceEn: t("2026-12-13T10:10:00Z"),
    intentos: 0,
    usadoEn: null,
  };

  it("MC-05: código correcto → vinculado y marcado usado", () => {
    const r = confirmarIntento(vigente, true, t("2026-12-13T10:05:00Z"));
    expect(r.resultado).toBe("vinculado");
    expect(r.codigo?.usadoEn).toEqual(t("2026-12-13T10:05:00Z"));
  });

  it("MC-06: incorrecto 5 veces → anulado; el correcto ya no sirve", () => {
    let codigo = vigente;
    const resultados: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = confirmarIntento(codigo, false, t("2026-12-13T10:01:00Z"));
      resultados.push(r.resultado);
      codigo = r.codigo ?? codigo;
    }
    expect(resultados).toEqual(["incorrecto", "incorrecto", "incorrecto", "incorrecto", "agotado"]);
    expect(confirmarIntento(codigo, true, t("2026-12-13T10:02:00Z")).resultado).toBe("agotado");
  });

  it("MC-07: código de hace 11 minutos → vencido, aunque sea correcto", () => {
    expect(confirmarIntento(vigente, true, t("2026-12-13T10:11:00Z")).resultado).toBe("vencido");
    // En el minuto 10 exacto ya venció.
    expect(confirmarIntento(vigente, true, t("2026-12-13T10:10:00Z")).resultado).toBe("vencido");
    expect(creado.getTime()).toBeLessThan(vigente.venceEn.getTime());
  });

  it("MC-08: código ya usado → rechazado", () => {
    const usado = { ...vigente, usadoEn: t("2026-12-13T10:03:00Z") };
    expect(confirmarIntento(usado, true, t("2026-12-13T10:04:00Z")).resultado).toBe("usado");
  });

  it("sin código pedido → sin_codigo", () => {
    expect(confirmarIntento(null, true, t("2026-12-13T10:04:00Z")).resultado).toBe("sin_codigo");
  });
});

describe("hash y cifrado del código (sección 4)", () => {
  const claves = clavesCodigos("una-clave-de-prueba-de-32-caracteres-o-mas");
  const cuenta = "0193b6f0-0000-7000-8000-000000000001";

  it("el hash depende de la cuenta y de la clave, y no es el código", () => {
    const h = hashCodigo(claves, cuenta, "123456");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(hashCodigo(claves, cuenta, "123456"));
    expect(h).not.toBe(hashCodigo(claves, "0193b6f0-0000-7000-8000-000000000002", "123456"));
    expect(h).not.toBe(
      hashCodigo(clavesCodigos("otra-clave-de-prueba-de-32-caracteres-x"), cuenta, "123456"),
    );
    expect(h).not.toContain("123456");
  });

  it("cifra y descifra; el texto cifrado no lleva el código y cambia en cada cifrado", () => {
    const a = cifrarCodigo(claves, "123456");
    const b = cifrarCodigo(claves, "123456");
    expect(a).not.toContain("123456");
    expect(a).not.toBe(b);
    expect(descifrarCodigo(claves, a)).toBe("123456");
  });

  it("con otra clave o alterado no se descifra", () => {
    const a = cifrarCodigo(claves, "123456");
    const otra = clavesCodigos("otra-clave-de-prueba-de-32-caracteres-x");
    expect(() => descifrarCodigo(otra, a)).toThrow();
    const alterado = a.slice(0, -2) + (a.endsWith("A") ? "BB" : "AA");
    expect(() => descifrarCodigo(claves, alterado)).toThrow();
  });

  it("la clave sale de CODIGOS_WEB_CLAVE (32 caracteres o más) y el error no la muestra", () => {
    expect(() => leerClaveCodigos({})).toThrow(/CODIGOS_WEB_CLAVE/);
    expect(() => leerClaveCodigos({ CODIGOS_WEB_CLAVE: "corta" })).toThrow(/CODIGOS_WEB_CLAVE/);
    try {
      leerClaveCodigos({ CODIGOS_WEB_CLAVE: "corta" });
    } catch (e) {
      expect(String(e)).not.toContain("corta");
    }
    expect(leerClaveCodigos({ CODIGOS_WEB_CLAVE: "x".repeat(32) })).toBeDefined();
  });
});

describe("cursor de la lista (20 por página)", () => {
  it("ida y vuelta; un cursor alterado no vale", () => {
    const c = cursorCompras({
      fecha: "2026-03-12 15:30:00.123456+00",
      ventaId: "0193b6f0-0000-7000-8000-000000000009",
    });
    expect(leerCursorCompras(c)).toEqual({
      fecha: "2026-03-12 15:30:00.123456+00",
      ventaId: "0193b6f0-0000-7000-8000-000000000009",
    });
    expect(leerCursorCompras("no-es-un-cursor")).toBeNull();
    expect(leerCursorCompras(Buffer.from("2026-03-12|x").toString("base64url"))).toBeNull();
    const sinId = Buffer.from("2026-03-12 15:30:00+00|x").toString("base64url");
    expect(leerCursorCompras(sinId)).toBeNull();
    const inyectado = Buffer.from(
      "2026-03-12 15:30:00+00'; drop table x;--|0193b6f0-0000-7000-8000-000000000009",
    ).toString("base64url");
    expect(leerCursorCompras(inyectado)).toBeNull();
  });
});

describe("armado de cada compra (regla 7)", () => {
  const base: FilaCompra = {
    ventaId: "0193b6f0-0000-7000-8000-000000000010",
    fecha: t("2026-03-12T15:30:00Z"),
    canal: "tienda",
    local: "Tienda 1",
    tipoComprobante: "03",
    serie: "B001",
    correlativo: 245,
    total: "339.80",
    estado: "completada",
    pedido: null,
    lineas: [
      {
        tipo: "producto",
        producto: "Zapatilla running",
        talla: "40",
        color: "Negro",
        cantidad: 1,
        precio_unitario: "289.90",
        descuento: "0.00",
        total: "289.90",
      },
      {
        tipo: "producto",
        producto: "Medias deportivas",
        talla: "M",
        color: "Blanco",
        cantidad: 2,
        precio_unitario: "24.95",
        descuento: "0.00",
        total: "49.90",
      },
    ],
    notas: [
      {
        serie: "BC01",
        correlativo: 3,
        fecha: "2026-03-15T11:00:00+00:00",
        monto: "24.95",
        lineas: [
          {
            tipo: "producto",
            producto: "Medias deportivas",
            talla: "M",
            color: "Blanco",
            cantidad: 1,
            total: "24.95",
          },
        ],
      },
    ],
  };

  it("MC-13: venta en tienda con 2 líneas y una nota de crédito parcial", () => {
    expect(armarCompra(base)).toEqual({
      fecha: "2026-03-12T15:30:00.000Z",
      canal: "tienda",
      local: "Tienda 1",
      comprobante: { tipo: "boleta", numero: "B001-00000245" },
      total: "339.80",
      estado: "emitido",
      pedido: null,
      lineas: [
        {
          producto: "Zapatilla running",
          talla: "40",
          color: "Negro",
          cantidad: 1,
          precio_unitario: "289.90",
          descuento: "0.00",
          total: "289.90",
        },
        {
          producto: "Medias deportivas",
          talla: "M",
          color: "Blanco",
          cantidad: 2,
          precio_unitario: "24.95",
          descuento: "0.00",
          total: "49.90",
        },
      ],
      notas_credito: [
        {
          numero: "BC01-00000003",
          fecha: "2026-03-15T11:00:00.000Z",
          monto: "24.95",
          lineas: [
            {
              producto: "Medias deportivas",
              talla: "M",
              color: "Blanco",
              cantidad: 1,
              total: "24.95",
            },
          ],
        },
      ],
    });
  });

  it("MC-15: venta anulada → estado anulado", () => {
    expect(armarCompra({ ...base, estado: "anulada", notas: [] }).estado).toBe("anulado");
  });

  it("canal: WhatsApp, Instagram y teléfono salen como chat; con su número de pedido", () => {
    for (const canal of ["whatsapp", "instagram", "facebook", "telefono"] as const) {
      const c = armarCompra({ ...base, canal, pedido: "PM-000012" });
      expect(c.canal).toBe("chat");
      expect(c.pedido).toBe("PM-000012");
    }
    expect(armarCompra({ ...base, canal: "web", pedido: "PW-000001" }).canal).toBe("web");
  });

  it("factura; envío como línea «Envío» sin talla ni color", () => {
    const c = armarCompra({
      ...base,
      tipoComprobante: "01",
      serie: "F001",
      lineas: [
        {
          tipo: "servicio",
          producto: null,
          talla: null,
          color: null,
          cantidad: 1,
          precio_unitario: "15.00",
          descuento: "0.00",
          total: "15.00",
        },
      ],
      notas: [],
    });
    expect(c.comprobante).toEqual({ tipo: "factura", numero: "F001-00000245" });
    expect(c.lineas[0]).toMatchObject({ producto: "Envío", talla: null, color: null });
  });
});
