import { describe, expect, it } from "vitest";
import { firmar } from "./firma";
import { crearPasarelaIzipay, type ConfigIzipay } from "./izipay";
import { ErrorPasarela } from "./tipos";

// docs/modulos/pago-web.md, sección 3: el adaptador se prueba con un `fetch` simulado. No llama a
// Izipay; las credenciales de prueba reales se usan en el carril local (5.1d).

const CONFIG: Omit<ConfigIzipay, "fetch"> = {
  usuario: "12345678",
  contrasena: "testpassword_SECRETA123",
  llavePublica: "12345678:testpublickey_PUBLICA",
  claveHmac: "CLAVEHMACSECRETA456",
  url: "https://api.micuentaweb.pe",
};

const PEDIDO = {
  orden: "PW-000001",
  montoCentimos: 28980,
  moneda: "PEN" as const,
  correo: "clienta@ejemplo.pe",
};

interface Llamada {
  url: string;
  init: RequestInit;
}

function conFetch(responder: (llamada: Llamada) => Response | Promise<Response>) {
  const llamadas: Llamada[] = [];
  const fetchSimulado = ((url: string | URL | Request, init?: RequestInit) => {
    const texto = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    const llamada = { url: texto, init: init ?? {} };
    llamadas.push(llamada);
    return Promise.resolve(responder(llamada));
  }) as typeof fetch;
  return { pasarela: crearPasarelaIzipay({ ...CONFIG, fetch: fetchSimulado }), llamadas };
}

const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { "Content-Type": "application/json" },
  });

async function errorDe(promesa: Promise<unknown>): Promise<ErrorPasarela> {
  const error = await promesa.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ErrorPasarela);
  return error as ErrorPasarela;
}

function sinSecretos(mensaje: string): void {
  for (const secreto of ["SECRETA123", "CLAVEHMACSECRETA456", "clienta@ejemplo.pe"]) {
    expect(mensaje).not.toContain(secreto);
  }
}

describe("Izipay: crear el formulario (CreatePayment)", () => {
  it("PG-01: POST con Basic usuario:contraseña, 28980 céntimos, PEN, la orden y solo el correo", async () => {
    const { pasarela, llamadas } = conFetch(() =>
      json({ status: "SUCCESS", answer: { formToken: "TOKEN-DEL-FORMULARIO" } }),
    );
    const r = await pasarela.crearFormulario(PEDIDO);
    expect(r).toEqual({ formToken: "TOKEN-DEL-FORMULARIO", llavePublica: CONFIG.llavePublica });

    expect(llamadas).toHaveLength(1);
    const [llamada] = llamadas as [Llamada];
    expect(llamada.url).toBe("https://api.micuentaweb.pe/api-payment/V4/Charge/CreatePayment");
    expect(llamada.init.method).toBe("POST");
    const cabeceras = llamada.init.headers as Record<string, string>;
    expect(cabeceras.Authorization).toBe(
      `Basic ${Buffer.from("12345678:testpassword_SECRETA123").toString("base64")}`,
    );
    expect(cabeceras["Content-Type"]).toBe("application/json");
    // P17: el cuerpo es exactamente esto; nada de documento, teléfono ni dirección.
    expect(JSON.parse(llamada.init.body as string)).toEqual({
      amount: 28980,
      currency: "PEN",
      orderId: "PW-000001",
      customer: { email: "clienta@ejemplo.pe" },
    });
    expect(llamada.init.redirect).toBe("error");
  });

  it("respeta una IZIPAY_URL con barra final", async () => {
    const llamadas: string[] = [];
    const pasarela = crearPasarelaIzipay({
      ...CONFIG,
      url: "https://otra.izipay.local/",
      fetch: ((url: string) => {
        llamadas.push(url);
        return Promise.resolve(json({ status: "SUCCESS", answer: { formToken: "t" } }));
      }) as typeof fetch,
    });
    await pasarela.crearFormulario(PEDIDO);
    expect(llamadas).toEqual(["https://otra.izipay.local/api-payment/V4/Charge/CreatePayment"]);
  });

  it("no llama a Izipay con un monto que no es céntimos enteros", async () => {
    const { pasarela, llamadas } = conFetch(() => json({}));
    const e = await errorDe(pasarela.crearFormulario({ ...PEDIDO, montoCentimos: 289.8 }));
    expect(e.codigo).toBe("pedido_invalido");
    expect(llamadas).toHaveLength(0);
  });

  it("status ERROR: rechazada con el código, sin el mensaje de Izipay", async () => {
    const { pasarela } = conFetch(() =>
      json({
        status: "ERROR",
        answer: {
          errorCode: "INT_902",
          errorMessage: "web-service input data validation error clienta@ejemplo.pe",
        },
      }),
    );
    const e = await errorDe(pasarela.crearFormulario(PEDIDO));
    expect(e.codigo).toBe("rechazada");
    expect(e.reintentable).toBe(false);
    expect(e.message).toContain("INT_902");
    sinSecretos(e.message);
  });

  it.each([
    [500, true],
    [503, true],
    [429, true],
    [401, false],
    [400, false],
  ])("HTTP %i: error http, reintentable=%s", async (estado, reintentable) => {
    const { pasarela } = conFetch(() => json({ detalle: "testpassword_SECRETA123" }, estado));
    const e = await errorDe(pasarela.crearFormulario(PEDIDO));
    expect(e).toMatchObject({ codigo: "http", estadoHttp: estado, reintentable });
    sinSecretos(e.message);
  });

  it("respuesta sin formToken o que no es JSON: respuesta_invalida", async () => {
    const sinToken = conFetch(() => json({ status: "SUCCESS", answer: {} }));
    expect((await errorDe(sinToken.pasarela.crearFormulario(PEDIDO))).codigo).toBe(
      "respuesta_invalida",
    );
    const html = conFetch(() => new Response("<html>CLAVEHMACSECRETA456</html>"));
    const e = await errorDe(html.pasarela.crearFormulario(PEDIDO));
    expect(e.codigo).toBe("respuesta_invalida");
    sinSecretos(e.message);
  });

  it("fallo de red: reintentable, con solo el código del sistema", async () => {
    const pasarela = crearPasarelaIzipay({
      ...CONFIG,
      fetch: () =>
        Promise.reject(
          new TypeError("fetch failed https://12345678:testpassword_SECRETA123@x", {
            cause: { code: "ECONNREFUSED" },
          }),
        ),
    });
    const e = await errorDe(pasarela.crearFormulario(PEDIDO));
    expect(e).toMatchObject({ codigo: "red", reintentable: true });
    expect(e.message).toContain("ECONNREFUSED");
    sinSecretos(e.message);
  });

  it("timeout: reintentable", async () => {
    const pasarela = crearPasarelaIzipay({
      ...CONFIG,
      fetch: () => Promise.reject(new DOMException("se acabó el tiempo", "TimeoutError")),
    });
    const e = await errorDe(pasarela.crearFormulario(PEDIDO));
    expect(e).toMatchObject({ codigo: "timeout", reintentable: true });
  });
});

describe("Izipay: verificar el aviso", () => {
  const answer = JSON.stringify({
    orderStatus: "PAID",
    orderDetails: { orderId: "PW-000001" },
    customer: { email: "clienta@ejemplo.pe" },
    transactions: [
      {
        uuid: "6c3a1d8e0f7b4f6a9b1d2c3e4f5a6b7c",
        amount: 28980,
        currency: "PEN",
        transactionDetails: {
          cardDetails: { effectiveBrand: "MASTERCARD", pan: "545454XXXXXX5454" },
        },
      },
    ],
  });
  const { pasarela } = conFetch(() => json({}));

  it("la IPN se verifica con la contraseña", () => {
    const campos = { "kr-answer": answer, "kr-hash": firmar(answer, CONFIG.contrasena) };
    expect(pasarela.verificarAviso(campos, "ipn")).toEqual({
      tipo: "verificado",
      orden: "PW-000001",
      estado: "aprobado",
      transaccionId: "6c3a1d8e0f7b4f6a9b1d2c3e4f5a6b7c",
      montoCentimos: 28980,
      moneda: "PEN",
      marcaTarjeta: "MASTERCARD",
      ultimosDigitos: "5454",
    });
    expect(pasarela.verificarAviso(campos, "navegador")).toEqual({ tipo: "firma_invalida" });
  });

  it("la respuesta del navegador se verifica con la clave HMAC", () => {
    const campos = { "kr-answer": answer, "kr-hash": firmar(answer, CONFIG.claveHmac) };
    expect(pasarela.verificarAviso(campos, "navegador")).toMatchObject({ tipo: "verificado" });
    expect(pasarela.verificarAviso(campos, "ipn")).toEqual({ tipo: "firma_invalida" });
  });
});

describe("Izipay: devolver (CancelOrRefund, a confirmar en 5.1d)", () => {
  it("POST con uuid, monto en céntimos y PEN; devuelve el uuid de la operación", async () => {
    const { pasarela, llamadas } = conFetch(() =>
      json({ status: "SUCCESS", answer: { uuid: "dev-uuid-1", detailedStatus: "CANCELLED" } }),
    );
    const r = await pasarela.devolver({ transaccionId: "tx-1", montoCentimos: 8990 });
    expect(r).toEqual({ devolucionId: "dev-uuid-1" });
    const [llamada] = llamadas as [Llamada];
    expect(llamada.url).toBe(
      "https://api.micuentaweb.pe/api-payment/V4/Transaction/CancelOrRefund",
    );
    expect(JSON.parse(llamada.init.body as string)).toEqual({
      uuid: "tx-1",
      amount: 8990,
      currency: "PEN",
    });
  });

  it("5xx: reintentable (el worker cuenta los tres intentos, DW-09)", async () => {
    const { pasarela } = conFetch(() => json({}, 502));
    const e = await errorDe(pasarela.devolver({ transaccionId: "tx-1", montoCentimos: 8990 }));
    expect(e).toMatchObject({ codigo: "http", reintentable: true });
  });

  it("status ERROR: rechazada, no reintentable", async () => {
    const { pasarela } = conFetch(() =>
      json({ status: "ERROR", answer: { errorCode: "PSP_100" } }),
    );
    const e = await errorDe(pasarela.devolver({ transaccionId: "tx-1", montoCentimos: 8990 }));
    expect(e).toMatchObject({ codigo: "rechazada", reintentable: false });
  });
});
