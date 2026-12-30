import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { DocumentoNubefact } from "@aspire/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { configDesdeEntorno, crearProveedorNubefact } from ".";

// docs/modulos/facturacion.md, secciones 3, 6 y 9: el adaptador se prueba contra un servidor
// HTTP falso con respuestas copiadas de la documentación de Nubefact. No llama a Nubefact.

const TOKEN = "token-de-prueba-8d19d8c7c1f64026";

interface Pedido {
  metodo: string | undefined;
  autorizacion: string | undefined;
  tipoContenido: string | undefined;
  cuerpo: string;
}

type Manejador = (pedido: Pedido, res: ServerResponse) => void;

let servidor: Server;
let ruta: string;
let pedidos: Pedido[] = [];
let manejador: Manejador = (_p, res) => res.end();

function json(res: ServerResponse, estado: number, cuerpo: unknown): void {
  res.writeHead(estado, { "Content-Type": "application/json" });
  res.end(JSON.stringify(cuerpo));
}

beforeAll(async () => {
  servidor = createServer((req: IncomingMessage, res: ServerResponse) => {
    let cuerpo = "";
    req.setEncoding("utf8");
    req.on("data", (parte: string) => (cuerpo += parte));
    req.on("end", () => {
      const pedido = {
        metodo: req.method,
        autorizacion: req.headers.authorization,
        tipoContenido: req.headers["content-type"],
        cuerpo,
      };
      pedidos.push(pedido);
      manejador(pedido, res);
    });
  });
  await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
  const { port } = servidor.address() as AddressInfo;
  ruta = `http://127.0.0.1:${String(port)}/api/v1/cuenta-demo`;
});

afterAll(async () => {
  await new Promise((listo) => servidor.close(listo));
});

afterEach(() => {
  pedidos = [];
});

/** Respuesta de `generar_comprobante` (documentación, operación 1). */
const ACEPTADA = {
  tipo_de_comprobante: 2,
  serie: "B001",
  numero: 15,
  enlace: "https://www.nubefact.com/cpe/d268f882-4554-a403c6712e6",
  aceptada_por_sunat: true,
  sunat_description: "La Boleta numero B001-15, ha sido aceptada",
  sunat_note: null,
  sunat_responsecode: "0",
  sunat_soap_error: "",
  pdf_zip_base64: "UEsDBBQAAAAIAA==",
  cadena_para_codigo_qr:
    "20600695771 | 03 | B001 | 000015 | 9.14 | 59.90 | 27-11-2026 | - | 00000000 | xMLF= |",
  codigo_hash: "xMLFMnbgp1/bHEy572RKRTE9hPY=",
  codigo_de_barras: "20600695771|03|B001|000015|9.14|59.90|27-11-2026|-|00000000|xMLF=|",
  enlace_del_pdf: "https://www.nubefact.com/cpe/d268f882.pdf",
  enlace_del_xml: "https://www.nubefact.com/cpe/d268f882.xml",
  enlace_del_cdr: "https://www.nubefact.com/cpe/d268f882.cdr",
};

const DOCUMENTO: DocumentoNubefact = {
  operacion: "generar_comprobante",
  tipo_de_comprobante: 2,
  serie: "B001",
  numero: 15,
  sunat_transaction: 1,
  cliente_tipo_de_documento: "-",
  cliente_numero_de_documento: "00000000",
  cliente_denominacion: "VARIOS",
  cliente_direccion: "",
  cliente_email: "",
  fecha_de_emision: "27-11-2026",
  moneda: 1,
  porcentaje_de_igv: "18.00",
  total_gravada: "50.76",
  total_exonerada: "",
  total_inafecta: "",
  total_igv: "9.14",
  total_descuento: "",
  total: "59.90",
  documento_que_se_modifica_tipo: "",
  documento_que_se_modifica_serie: "",
  documento_que_se_modifica_numero: "",
  tipo_de_nota_de_credito: "",
  enviar_automaticamente_a_la_sunat: true,
  enviar_automaticamente_al_cliente: false,
  cancelado: true,
  observaciones: "",
  items: [
    {
      unidad_de_medida: "NIU",
      codigo: "2900000000017",
      codigo_producto_sunat: "",
      descripcion: 'Polo "Runner" Niño',
      cantidad: "1",
      valor_unitario: "50.7627118644",
      precio_unitario: "59.90",
      descuento: "",
      subtotal: "50.76",
      tipo_de_igv: 1,
      igv: "9.14",
      total: "59.90",
      anticipo_regularizacion: false,
    },
  ],
};

function proveedor(timeoutMs?: number) {
  return crearProveedorNubefact({ ruta, token: TOKEN, ...(timeoutMs ? { timeoutMs } : {}) });
}

describe("emitir", () => {
  it("POST a la ruta con el token en Authorization y JSON; devuelve la respuesta sin campos extra", async () => {
    manejador = (_p, res) => json(res, 200, ACEPTADA);
    const r = await proveedor().emitir(DOCUMENTO);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]?.metodo).toBe("POST");
    expect(pedidos[0]?.autorizacion).toBe(TOKEN);
    expect(pedidos[0]?.tipoContenido).toMatch(/^application\/json/);
    expect(r).toEqual({
      ok: true,
      respuesta: {
        aceptada_por_sunat: true,
        sunat_description: "La Boleta numero B001-15, ha sido aceptada",
        sunat_note: null,
        sunat_responsecode: "0",
        sunat_soap_error: "",
        enlace: "https://www.nubefact.com/cpe/d268f882-4554-a403c6712e6",
        enlace_del_pdf: "https://www.nubefact.com/cpe/d268f882.pdf",
        enlace_del_xml: "https://www.nubefact.com/cpe/d268f882.xml",
        enlace_del_cdr: "https://www.nubefact.com/cpe/d268f882.cdr",
        cadena_para_codigo_qr: ACEPTADA.cadena_para_codigo_qr,
        codigo_hash: "xMLFMnbgp1/bHEy572RKRTE9hPY=",
      },
    });
  });

  it('los montos van como números JSON exactos (59.90, no "59.90" ni 59.9) y los vacíos como ""', async () => {
    manejador = (_p, res) => json(res, 200, ACEPTADA);
    await proveedor().emitir(DOCUMENTO);
    const cuerpo = pedidos[0]?.cuerpo ?? "";
    expect(cuerpo).toContain('"total":59.90');
    expect(cuerpo).toContain('"valor_unitario":50.7627118644');
    expect(cuerpo).toContain('"porcentaje_de_igv":18.00');
    expect(cuerpo).toContain('"cantidad":1');
    expect(cuerpo).toContain('"descuento":""');
    expect(cuerpo).toContain('"total_exonerada":""');
    // Los textos siguen siendo texto, con sus comillas escapadas.
    expect(cuerpo).toContain('"descripcion":"Polo \\"Runner\\" Niño"');
    expect(cuerpo).toContain('"cliente_numero_de_documento":"00000000"');
    expect(cuerpo).toContain('"serie":"B001"');
    expect(() => JSON.parse(cuerpo) as unknown).not.toThrow();
  });

  it("BO-12: el ICBPER viaja como número, en la línea y en la cabecera", async () => {
    manejador = (_p, res) => json(res, 200, ACEPTADA);
    const items = DOCUMENTO.items.map((i) => ({ ...i, impuesto_bolsas: "0.50" }));
    await proveedor().emitir({ ...DOCUMENTO, total_impuestos_bolsas: "0.50", items });
    const cuerpo = pedidos[0]?.cuerpo ?? "";
    expect(cuerpo).toContain('"total_impuestos_bolsas":0.50');
    expect(cuerpo).toContain('"impuesto_bolsas":0.50');
  });

  it("el total gratuito viaja como número (facturacion.md, sección 14)", async () => {
    manejador = (_p, res) => json(res, 200, ACEPTADA);
    await proveedor().emitir({ ...DOCUMENTO, total_gratuita: "11.80" });
    expect(pedidos[0]?.cuerpo ?? "").toContain('"total_gratuita":11.80');
  });

  it("un monto con un formato que no es número: se niega a enviarlo (error de programación)", async () => {
    manejador = (_p, res) => json(res, 200, ACEPTADA);
    await expect(proveedor().emitir({ ...DOCUMENTO, total: "59,90" })).rejects.toThrow(/monto/i);
    expect(pedidos).toHaveLength(0);
  });

  it("sunat_responsecode numérico se lee como texto", async () => {
    manejador = (_p, res) => json(res, 200, { ...ACEPTADA, sunat_responsecode: 0 });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(r.ok && r.respuesta.sunat_responsecode).toBe("0");
  });

  it("campos de texto ausentes quedan en null", async () => {
    manejador = (_p, res) =>
      json(res, 200, {
        tipo_de_comprobante: 2,
        serie: "B001",
        numero: 15,
        aceptada_por_sunat: false,
      });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(r).toEqual({
      ok: true,
      respuesta: {
        aceptada_por_sunat: false,
        sunat_description: null,
        sunat_note: null,
        sunat_responsecode: null,
        sunat_soap_error: null,
        enlace: null,
        enlace_del_pdf: null,
        enlace_del_xml: null,
        enlace_del_cdr: null,
        cadena_para_codigo_qr: null,
        codigo_hash: null,
      },
    });
  });
});

describe("errores de Nubefact y de HTTP (sección 6)", () => {
  it("{ errors, codigo: 23 }: fallo nubefact 23 con su mensaje, aunque llegue con HTTP 400", async () => {
    manejador = (_p, res) =>
      json(res, 400, { errors: "Este documento ya existe en NubeFacT", codigo: 23 });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(r).toEqual({
      ok: false,
      fallo: { tipo: "nubefact", codigo: 23 },
      mensaje: "Nubefact 23: Este documento ya existe en NubeFacT",
    });
  });

  it("{ errors, codigo: 20 } con HTTP 200 también es un fallo", async () => {
    manejador = (_p, res) =>
      json(res, 200, {
        errors: "El archivo enviado no cumple con el formato establecido",
        codigo: 20,
      });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "nubefact", codigo: 20 });
  });

  it("{ errors, codigo: 21 }: el fallo lleva el texto para distinguir un problema de la cuenta", async () => {
    manejador = (_p, res) =>
      json(res, 400, {
        errors: "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'",
        codigo: 21,
      });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({
      tipo: "nubefact",
      codigo: 21,
      detalle: "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'",
    });
  });

  it('código como texto ("10") se lee como número', async () => {
    manejador = (_p, res) => json(res, 401, { errors: "Token inválido", codigo: "10" });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "nubefact", codigo: 10 });
  });

  it("HTTP 500 con HTML: fallo http 500", async () => {
    manejador = (_p, res) => {
      res.writeHead(500, { "Content-Type": "text/html" });
      res.end("<html>Internal Server Error</html>");
    };
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "http", estado: 500 });
  });

  it("HTTP 200 que no es JSON: respuesta_invalida", async () => {
    manejador = (_p, res) => {
      res.writeHead(200);
      res.end("ok");
    };
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "respuesta_invalida" });
  });

  it("HTTP 200 sin aceptada_por_sunat: respuesta_invalida, y el mensaje nombra el campo", async () => {
    manejador = (_p, res) => json(res, 200, { serie: "B001", numero: 15 });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "respuesta_invalida" });
    expect(!r.ok && r.mensaje).toContain("aceptada_por_sunat");
  });

  it("2xx sin tipo, serie ni número (no se puede saber de qué documento es): respuesta_invalida", async () => {
    manejador = (_p, res) => json(res, 200, { aceptada_por_sunat: true });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "respuesta_invalida" });
  });

  it("respuesta de más de 1 MB: respuesta_invalida", async () => {
    manejador = (_p, res) => json(res, 200, { ...ACEPTADA, relleno: "x".repeat(1_100_000) });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "respuesta_invalida" });
  });

  it("el identificador de la cuenta no sale en el mensaje aunque Nubefact lo repita suelto", async () => {
    manejador = (_p, res) =>
      json(res, 400, { errors: "La cuenta cuenta-demo no existe", codigo: 11 });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(!r.ok && r.mensaje).toBe("Nubefact 11: La cuenta [oculto] no existe");
  });

  it("respuesta de otro documento (otro número o serie): respuesta_invalida", async () => {
    manejador = (_p, res) => json(res, 200, { ...ACEPTADA, numero: 16 });
    const otroNumero = await proveedor().emitir(DOCUMENTO);
    expect(!otroNumero.ok && otroNumero.fallo).toEqual({ tipo: "respuesta_invalida" });
    manejador = (_p, res) => json(res, 200, { ...ACEPTADA, serie: "B002" });
    const otraSerie = await proveedor().emitir(DOCUMENTO);
    expect(!otraSerie.ok && otraSerie.fallo).toEqual({ tipo: "respuesta_invalida" });
  });

  it("Nubefact tarda más que el tope: timeout", async () => {
    manejador = (_p, res) => {
      setTimeout(() => json(res, 200, ACEPTADA), 400);
    };
    const r = await proveedor(100).emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "timeout" });
  });

  it("el tope de una llamada (5 s del cobro) se puede pasar por opción", async () => {
    manejador = (_p, res) => {
      setTimeout(() => json(res, 200, ACEPTADA), 400);
    };
    const r = await proveedor(10_000).emitir(DOCUMENTO, { timeoutMs: 100 });
    expect(!r.ok && r.fallo).toEqual({ tipo: "timeout" });
  });

  it("nadie escucha en el puerto: red, y el mensaje no trae ni el token ni la ruta", async () => {
    const cerrado = createServer();
    await new Promise<void>((listo) => cerrado.listen(0, "127.0.0.1", listo));
    const { port } = cerrado.address() as AddressInfo;
    await new Promise((listo) => cerrado.close(listo));
    const rutaCerrada = `http://127.0.0.1:${String(port)}/api/v1/cuenta-secreta`;
    const r = await crearProveedorNubefact({ ruta: rutaCerrada, token: TOKEN }).emitir(DOCUMENTO);
    expect(!r.ok && r.fallo).toEqual({ tipo: "red" });
    expect(!r.ok && r.mensaje).not.toContain(TOKEN);
    expect(!r.ok && r.mensaje).not.toContain("cuenta-secreta");
  });

  it("ningún mensaje de fallo trae el token, aunque Nubefact lo repita", async () => {
    manejador = (_p, res) => json(res, 401, { errors: `Token ${TOKEN} no válido`, codigo: 10 });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.mensaje).not.toContain(TOKEN);
  });

  it("un mensaje de Nubefact muy largo se corta en 500 caracteres", async () => {
    manejador = (_p, res) => json(res, 400, { errors: "x".repeat(2000), codigo: 21 });
    const r = await proveedor().emitir(DOCUMENTO);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.mensaje.length).toBeLessThanOrEqual(500);
  });
});

describe("consultar, anular y consultar la baja", () => {
  it("consultar envía consultar_comprobante con tipo, serie y número", async () => {
    manejador = (_p, res) => json(res, 200, ACEPTADA);
    const r = await proveedor().consultar({ tipo_de_comprobante: 2, serie: "B001", numero: 15 });
    expect(JSON.parse(pedidos[0]?.cuerpo ?? "")).toEqual({
      operacion: "consultar_comprobante",
      tipo_de_comprobante: 2,
      serie: "B001",
      numero: 15,
    });
    expect(r.ok).toBe(true);
  });

  it("anular envía generar_anulacion y lee el ticket (documentación, operación 3)", async () => {
    manejador = (_p, res) =>
      json(res, 200, {
        numero: 15,
        enlace: "https://www.nubefact.com/anulacion/b7fc0c001-b31a",
        sunat_ticket_numero: "1494358661332",
        aceptada_por_sunat: false,
        sunat_description: null,
        sunat_note: null,
        sunat_responsecode: null,
        sunat_soap_error: "",
        enlace_del_pdf: "https://www.nubefact.com/anulacion/b7fc0c001-b31a.pdf",
      });
    const r = await proveedor().anular({
      operacion: "generar_anulacion",
      tipo_de_comprobante: 2,
      serie: "B001",
      numero: 15,
      motivo: "Venta anulada",
      codigo_unico: "",
    });
    expect(JSON.parse(pedidos[0]?.cuerpo ?? "")).toMatchObject({
      operacion: "generar_anulacion",
      motivo: "Venta anulada",
    });
    expect(r).toEqual({
      ok: true,
      respuesta: {
        sunat_ticket_numero: "1494358661332",
        aceptada_por_sunat: false,
        sunat_description: null,
        sunat_note: null,
        sunat_responsecode: null,
        sunat_soap_error: "",
      },
    });
  });

  // Revisión 2026-12-23 (pasada contra la demo, casos 1 a 3): en la respuesta de una baja,
  // `numero` es el de la comunicación de baja (RA-AAAAMMDD-numero), no el del comprobante.
  it("caso 1: anular con el número de la comunicación de baja y aceptada: se lee la respuesta", async () => {
    manejador = (_p, res) =>
      json(res, 200, {
        numero: 2000,
        sunat_ticket_numero: "2026122301107105552",
        aceptada_por_sunat: true,
        sunat_description: "La Comunicación de Baja RA-20261223-2000 ha sido ACEPTADA",
        sunat_note: null,
        sunat_responsecode: "0",
        sunat_soap_error: null,
      });
    const r = await proveedor().anular({
      operacion: "generar_anulacion",
      tipo_de_comprobante: 1,
      serie: "F001",
      numero: 4,
      motivo: "Venta anulada",
      codigo_unico: "",
    });
    expect(r).toEqual({
      ok: true,
      respuesta: {
        sunat_ticket_numero: "2026122301107105552",
        aceptada_por_sunat: true,
        sunat_description: "La Comunicación de Baja RA-20261223-2000 ha sido ACEPTADA",
        sunat_note: null,
        sunat_responsecode: "0",
        sunat_soap_error: null,
      },
    });
  });

  it("caso 2: anular con el número de la comunicación de baja y sin respuesta de SUNAT: se lee el ticket", async () => {
    manejador = (_p, res) =>
      json(res, 200, {
        numero: 2001,
        sunat_ticket_numero: "2026122301107105553",
        aceptada_por_sunat: false,
        sunat_description: null,
        sunat_note: null,
        sunat_responsecode: null,
        sunat_soap_error: null,
      });
    const r = await proveedor().anular({
      operacion: "generar_anulacion",
      tipo_de_comprobante: 2,
      serie: "B001",
      numero: 15,
      motivo: "Venta anulada",
      codigo_unico: "",
    });
    expect(r.ok && r.respuesta).toMatchObject({
      sunat_ticket_numero: "2026122301107105553",
      aceptada_por_sunat: false,
    });
  });

  it("caso 3: consultarAnulacion envía consultar_anulacion y lee la baja aunque el número sea el de la comunicación", async () => {
    manejador = (_p, res) =>
      json(res, 200, {
        numero: 2000,
        sunat_ticket_numero: "2026122301107105552",
        aceptada_por_sunat: true,
        sunat_description: "La Comunicación de Baja RA-20261223-2000 ha sido ACEPTADA",
        sunat_responsecode: "0",
      });
    const r = await proveedor().consultarAnulacion({
      tipo_de_comprobante: 1,
      serie: "F001",
      numero: 4,
    });
    expect(JSON.parse(pedidos[0]?.cuerpo ?? "")).toMatchObject({
      operacion: "consultar_anulacion",
    });
    expect(r.ok && r.respuesta).toMatchObject({
      sunat_ticket_numero: "2026122301107105552",
      aceptada_por_sunat: true,
      sunat_responsecode: "0",
    });
  });
});

describe("configuración", () => {
  it("rechaza una ruta http que no sea local (el token viajaría sin cifrar)", () => {
    expect(() =>
      crearProveedorNubefact({ ruta: "http://api.nubefact.com/api/v1/x", token: TOKEN }),
    ).toThrow(/https/);
  });

  it("rechaza una ruta que no es URL o un token vacío", () => {
    expect(() => crearProveedorNubefact({ ruta: "no-es-url", token: TOKEN })).toThrow(/ruta/i);
    expect(() =>
      crearProveedorNubefact({ ruta: "https://api.nubefact.com/x", token: " " }),
    ).toThrow(/token/i);
  });

  it("configDesdeEntorno lee NUBEFACT_RUTA, NUBEFACT_TOKEN y NUBEFACT_MODO", () => {
    expect(
      configDesdeEntorno({
        NUBEFACT_RUTA: "https://api.nubefact.com/api/v1/abc",
        NUBEFACT_TOKEN: TOKEN,
        NUBEFACT_MODO: "demo",
        NODE_ENV: "development",
      }),
    ).toEqual({ ruta: "https://api.nubefact.com/api/v1/abc", token: TOKEN, modo: "demo" });
  });

  it("sin ruta o sin token: error que nombra la variable y no muestra valores", () => {
    expect(() => configDesdeEntorno({ NUBEFACT_TOKEN: TOKEN, NUBEFACT_MODO: "demo" })).toThrow(
      /NUBEFACT_RUTA/,
    );
    expect(() =>
      configDesdeEntorno({ NUBEFACT_RUTA: "https://x.pe/a", NUBEFACT_MODO: "demo" }),
    ).toThrow(/NUBEFACT_TOKEN/);
    let mensaje = "";
    try {
      configDesdeEntorno({ NUBEFACT_TOKEN: TOKEN, NUBEFACT_MODO: "demo" });
    } catch (error) {
      mensaje = String(error);
    }
    expect(mensaje).toMatch(/NUBEFACT_RUTA/);
    expect(mensaje).not.toContain(TOKEN);
  });

  it("NUBEFACT_MODO distinto de demo o produccion: error", () => {
    expect(() =>
      configDesdeEntorno({
        NUBEFACT_RUTA: "https://x.pe/a",
        NUBEFACT_TOKEN: TOKEN,
        NUBEFACT_MODO: "prod",
      }),
    ).toThrow(/NUBEFACT_MODO/);
  });

  it("modo produccion fuera de NODE_ENV=production: error (no se emite de verdad desde desarrollo)", () => {
    const base = {
      NUBEFACT_RUTA: "https://x.pe/a",
      NUBEFACT_TOKEN: TOKEN,
      NUBEFACT_MODO: "produccion",
    };
    expect(() => configDesdeEntorno({ ...base, NODE_ENV: "development" })).toThrow(/producci/i);
    expect(() => configDesdeEntorno(base)).toThrow(/producci/i);
    expect(configDesdeEntorno({ ...base, NODE_ENV: "production" }).modo).toBe("produccion");
  });
});
