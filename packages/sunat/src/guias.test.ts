import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolverConsultaGuia, resolverEmisionGuia, type GuiaNubefact } from "@aspire/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { crearProveedorGuiasNubefact, proveedorGuiasDesdeEntorno } from ".";

// docs/modulos/facturacion.md, 13.8, 13.12 y 13.14 (GR-23 a GR-34 y GR-52): el adaptador contra un
// servidor HTTP falso con las respuestas de la documentación de Nubefact, leídas con las reglas de
// `core`. No llama a Nubefact. Datos ficticios.

const TOKEN = "token-de-prueba-8d19d8c7c1f64026";
const CONDUCTOR = {
  numeroDocumento: "12345678",
  licencia: "Q12345678",
  nombres: "José",
  apellidos: "Pérez",
};

let servidor: Server;
let ruta: string;
let pedidos: { autorizacion: string | undefined; cuerpo: string }[] = [];
let responder: (res: ServerResponse) => void = (res) => res.end();

function json(estado: number, cuerpo: unknown): void {
  responder = (res) => {
    res.writeHead(estado, { "Content-Type": "application/json" });
    res.end(JSON.stringify(cuerpo));
  };
}

beforeAll(async () => {
  servidor = createServer((req, res) => {
    let cuerpo = "";
    req.setEncoding("utf8");
    req.on("data", (parte: string) => (cuerpo += parte));
    req.on("end", () => {
      pedidos.push({ autorizacion: req.headers.authorization, cuerpo });
      responder(res);
    });
  });
  await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
  ruta = `http://127.0.0.1:${String((servidor.address() as AddressInfo).port)}/api/v1/cuenta-demo`;
});

afterAll(async () => {
  await new Promise((listo) => servidor.close(listo));
});

afterEach(() => {
  pedidos = [];
});

/** Respuesta de `generar_guia` (documentación): la recibió y SUNAT aún no responde. */
const RECIBIDA = {
  nota_importante:
    "Para generar el PDF en las Guías de Remisión se requiere que la Sunat la acepte",
  tipo_de_comprobante: 7,
  serie: "T001",
  numero: 1,
  enlace: "",
  aceptada_por_sunat: false,
  sunat_description: null,
  sunat_note: null,
  sunat_responsecode: null,
  sunat_soap_error: null,
  pdf_zip_base64: "",
  xml_zip_base64: "",
  cdr_zip_base64: "",
  cadena_para_codigo_qr: "",
  enlace_del_pdf: "",
  enlace_del_xml: "",
  enlace_del_cdr: "",
};
/** Respuesta de `consultar_guia` (documentación): aceptada. */
const ACEPTADA = {
  ...RECIBIDA,
  enlace: "https://www.nubefact.com/guia/564db835",
  aceptada_por_sunat: true,
  cadena_para_codigo_qr:
    "https://e-factura.sunat.gob.pe/v1/contribuyente/gre/comprobantes/descargaqr?hashqr=PB9G",
  enlace_del_pdf: "https://www.nubefact.com/guia/564db835.pdf",
  enlace_del_xml: "https://www.nubefact.com/guia/564db835.xml",
  enlace_del_cdr: "https://www.nubefact.com/guia/564db835.cdr",
};

const GUIA: GuiaNubefact = {
  operacion: "generar_guia",
  tipo_de_comprobante: 7,
  serie: "T001",
  numero: 1,
  cliente_tipo_de_documento: 6,
  cliente_numero_de_documento: "20999999990",
  cliente_denominacion: "Empresa Ficticia S.A.C.",
  cliente_direccion: "Av. Siempre Viva 123",
  fecha_de_emision: "15-01-2027",
  observaciones: "TR-000123",
  motivo_de_traslado: "04",
  peso_bruto_total: "8.500",
  peso_bruto_unidad_de_medida: "KGM",
  numero_de_bultos: 2,
  tipo_de_transporte: "02",
  fecha_de_inicio_de_traslado: "15-01-2027",
  transportista_placa_numero: "ABC123",
  conductor_documento_tipo: "1",
  conductor_documento_numero: CONDUCTOR.numeroDocumento,
  conductor_nombre: CONDUCTOR.nombres,
  conductor_apellidos: CONDUCTOR.apellidos,
  conductor_numero_licencia: CONDUCTOR.licencia,
  punto_de_partida_ubigeo: "150101",
  punto_de_partida_direccion: "Jr. Central 100",
  punto_de_partida_codigo_establecimiento_sunat: "0000",
  punto_de_llegada_ubigeo: "150122",
  punto_de_llegada_direccion: "Av. Tienda 200",
  punto_de_llegada_codigo_establecimiento_sunat: "0001",
  enviar_automaticamente_al_cliente: false,
  items: [
    { unidad_de_medida: "NIU", codigo: "SKU-1", descripcion: 'Balón "N.º 5"', cantidad: "10" },
  ],
};
const CONSULTA = { serie: "T001", numero: 1, conductor: CONDUCTOR };

const proveedor = (timeoutMs?: number) =>
  crearProveedorGuiasNubefact({ ruta, token: TOKEN, ...(timeoutMs ? { timeoutMs } : {}) });

const numero = { serie: "T001", correlativo: 1 };
const emitir = async () =>
  resolverEmisionGuia(
    { ...numero, intento: 1, algunIntentoPudoLlegar: false, consultasHechas: 0 },
    await proveedor().emitirGuia(GUIA),
  );
const consultar = async () =>
  resolverConsultaGuia(
    { ...numero, estado: "enviado", consultasHechas: 1, emisionesHechas: 1 },
    await proveedor().consultarGuia(CONSULTA),
  );

describe("lo que se envía", () => {
  it("generar_guia con el token, el peso y las cantidades como números y el resto como texto", async () => {
    json(200, RECIBIDA);
    await proveedor().emitirGuia(GUIA);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]?.autorizacion).toBe(TOKEN);
    const cuerpo = pedidos[0]?.cuerpo ?? "";
    expect(cuerpo).toContain('"peso_bruto_total":8.500');
    expect(cuerpo).toContain('"cantidad":10');
    expect(cuerpo).toContain('"numero_de_bultos":2');
    expect(cuerpo).toContain('"punto_de_partida_codigo_establecimiento_sunat":"0000"');
    expect(cuerpo).toContain('"conductor_documento_numero":"12345678"');
    expect(JSON.parse(cuerpo)).toEqual({
      ...GUIA,
      peso_bruto_total: 8.5,
      items: [{ ...GUIA.items[0], cantidad: 10 }],
    });
  });

  it("consultar_guia manda solo tipo, serie y número: nada del conductor", async () => {
    json(200, ACEPTADA);
    await proveedor().consultarGuia(CONSULTA);
    expect(JSON.parse(pedidos[0]?.cuerpo ?? "")).toEqual({
      operacion: "consultar_guia",
      tipo_de_comprobante: 7,
      serie: "T001",
      numero: 1,
    });
  });
});

describe("respuestas de la documentación, leídas por core", () => {
  it("GR-23: recibida sin respuesta de SUNAT", async () => {
    json(200, RECIBIDA);
    expect(await emitir()).toMatchObject({
      estado: "enviado",
      siguiente: { tipo: "consultar", esperaMs: 5_000 },
    });
  });

  it("GR-24: aceptada, con QR y enlaces", async () => {
    json(200, ACEPTADA);
    expect(await consultar()).toMatchObject({
      estado: "aceptado",
      datos: {
        cadenaQr: ACEPTADA.cadena_para_codigo_qr,
        enlaces: {
          pdf: ACEPTADA.enlace_del_pdf,
          xml: ACEPTADA.enlace_del_xml,
          cdr: ACEPTADA.enlace_del_cdr,
        },
      },
    });
  });

  it("GR-25 y GR-26: observada y rechazada, aunque el código llegue como número", async () => {
    json(200, { ...ACEPTADA, sunat_responsecode: 4000 });
    expect((await consultar()).estado).toBe("observado");
    json(200, { ...RECIBIDA, sunat_responsecode: 2017 });
    expect((await consultar()).estado).toBe("rechazado");
  });

  it("GR-29 y GR-30: 23 al emitir y 24 al consultar", async () => {
    json(400, { errors: "Este documento ya existe en NubeFacT", codigo: 23 });
    expect((await emitir()).siguiente).toEqual({ tipo: "detenido", motivo: "correlativo_usado" });
    json(400, { errors: "El documento no existe", codigo: 24 });
    expect(await consultar()).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "reintentar", esperaMs: 0 },
    });
  });

  it("GR-31 y GR-32: el texto del 21 distingue un dato de un problema de la cuenta", async () => {
    json(400, { errors: "La serie no está registrada", codigo: 21 });
    expect((await emitir()).siguiente).toEqual({ tipo: "detenido", motivo: "corregir" });
    json(400, { errors: "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'", codigo: 21 });
    expect((await emitir()).siguiente).toEqual({ tipo: "detenido", motivo: "pausar_cola" });
  });

  it("GR-34: la respuesta de otra guía no cambia el estado", async () => {
    json(200, { ...ACEPTADA, numero: 2 });
    expect(await consultar()).toMatchObject({
      estado: "enviado",
      fallo: { tipo: "respuesta_invalida" },
    });
  });

  it("incompleta, HTTP 500 y timeout", async () => {
    json(200, { aceptada_por_sunat: true });
    expect((await consultar()).fallo).toEqual({ tipo: "respuesta_invalida" });
    json(500, "error");
    expect((await emitir()).siguiente).toEqual({ tipo: "reintentar", esperaMs: 30_000 });
    responder = (res) => setTimeout(() => res.end(), 400);
    const r = await proveedor(100).emitirGuia(GUIA);
    expect(!r.ok && r.fallo).toEqual({ tipo: "timeout" });
  });
});

describe("GR-52: datos del conductor", () => {
  const texto = "El conductor JOSE PEREZ con DNI 12345678 y licencia Q12345678 no es válido";
  const datos = /12345678|jos[eé]|p[eé]rez/i;

  it("no salen en el mensaje ni en el detalle del fallo, al emitir ni al consultar", async () => {
    json(400, { errors: texto, codigo: 21 });
    for (const r of [
      await proveedor().emitirGuia(GUIA),
      await proveedor().consultarGuia(CONSULTA),
    ]) {
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toMatch(datos);
      expect(JSON.stringify(r)).toContain("no es válido");
    }
  });

  it("no salen en lo que responde SUNAT", async () => {
    json(200, {
      ...RECIBIDA,
      sunat_responsecode: "2560",
      sunat_description: texto,
      sunat_note: texto,
      sunat_soap_error: texto,
    });
    const r = await proveedor().consultarGuia(CONSULTA);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(datos);
  });

  it("se tapan antes de cortar el mensaje: no queda medio documento al final", async () => {
    // El corte a 500 cae en medio del documento.
    const relleno = "x".repeat(500 - "Nubefact 20: ".length - 5 - 1);
    json(400, { errors: `${relleno} 12345678 fin`, codigo: 20 });
    const r = await proveedor().emitirGuia(GUIA);
    expect(!r.ok && r.mensaje.length).toBeLessThanOrEqual(500);
    expect(!r.ok && r.mensaje).not.toMatch(/1234/);
  });

  it("tampoco salen el token ni la cuenta", async () => {
    json(400, { errors: `Token ${TOKEN} de cuenta-demo`, codigo: 10 });
    const r = await proveedor().emitirGuia(GUIA);
    expect(JSON.stringify(r)).not.toMatch(/token-de-prueba|cuenta-demo/);
  });
});

describe("proveedorGuiasDesdeEntorno", () => {
  it("usa las mismas variables y protecciones que los comprobantes", () => {
    expect(proveedorGuiasDesdeEntorno({ NUBEFACT_MODO: "falso" }).modo).toBe("falso");
    expect(() => proveedorGuiasDesdeEntorno({ NUBEFACT_MODO: "demo" })).toThrow("NUBEFACT_RUTA");
    const real = { NUBEFACT_RUTA: "https://x.pe/a", NUBEFACT_TOKEN: "t" };
    expect(proveedorGuiasDesdeEntorno({ ...real, NUBEFACT_MODO: "demo" }).modo).toBe("demo");
    expect(() =>
      proveedorGuiasDesdeEntorno({
        ...real,
        NUBEFACT_MODO: "produccion",
        NODE_ENV: "development",
      }),
    ).toThrow(/producci/i);
  });
});
