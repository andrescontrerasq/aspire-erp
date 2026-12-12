import { describe, expect, it } from "vitest";
import { firmar } from "./firma";
import { crearSimulador, LLAVES_SIMULADOR } from "./simulador";
import { AvisoIlegible, ErrorPasarela, type AvisoVerificado } from "./tipos";

// docs/modulos/pago-web.md, secciones 3, 4 y 5.1. El simulador firma como Izipay: la IPN con la
// contraseña y la respuesta del navegador con la clave HMAC.

const PEDIDO = {
  orden: "PW-000001",
  montoCentimos: 28980,
  moneda: "PEN" as const,
  correo: "clienta@ejemplo.pe",
};

async function simuladorConFormulario() {
  const sim = crearSimulador();
  await sim.pasarela.crearFormulario(PEDIDO);
  return sim;
}

function cambiarUnByte(texto: string): string {
  const i = texto.indexOf("28980");
  return `${texto.slice(0, i)}28981${texto.slice(i + 5)}`;
}

describe("firma (esquema Izipay)", () => {
  it("es HMAC-SHA-256 en hex de kr-answer (vector calculado con openssl)", () => {
    expect(firmar('{"orderStatus":"PAID"}', "testpassword_DEMO")).toBe(
      "ffca7e884b0401aadedd65e327481bfcae1fed736f15778c7479e2ed10ddb1a8",
    );
  });
});

describe("simulador: formulario", () => {
  it("PG-01: registra 28980 céntimos, PEN y la orden, y devuelve formToken y llave pública", async () => {
    const sim = crearSimulador();
    const formulario = await sim.pasarela.crearFormulario(PEDIDO);
    expect(formulario).toEqual({
      formToken: "sim-PW-000001-1",
      llavePublica: LLAVES_SIMULADOR.llavePublica,
    });
    expect(sim.formularios).toEqual([{ ...PEDIDO, formToken: "sim-PW-000001-1" }]);
  });

  it.each([
    ["céntimos con decimales", { montoCentimos: 289.8 }],
    ["cero", { montoCentimos: 0 }],
    ["negativo", { montoCentimos: -28980 }],
    ["otra moneda", { moneda: "USD" }],
    ["correo inválido", { correo: "no-es-correo" }],
    ["orden vacía", { orden: "" }],
  ])("rechaza %s sin registrar nada", async (_caso, cambio) => {
    const sim = crearSimulador();
    const pedido = { ...PEDIDO, ...cambio } as typeof PEDIDO;
    await expect(sim.pasarela.crearFormulario(pedido)).rejects.toMatchObject({
      codigo: "pedido_invalido",
    });
    expect(sim.formularios).toHaveLength(0);
  });

  it("el mensaje de error no trae el correo", async () => {
    const sim = crearSimulador();
    const error = await sim.pasarela
      .crearFormulario({ ...PEDIDO, correo: "dato-personal@" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorPasarela);
    expect((error as Error).message).not.toContain("dato-personal");
  });

  it("modo error_5xx: falla reintentable y no registra", async () => {
    const sim = crearSimulador("error_5xx");
    const error = await sim.pasarela.crearFormulario(PEDIDO).catch((e: unknown) => e);
    expect(error).toMatchObject({ codigo: "http", estadoHttp: 503, reintentable: true });
    expect(sim.formularios).toHaveLength(0);
  });
});

describe("simulador: avisos firmados", () => {
  it.each(["ipn", "navegador"] as const)(
    "aviso aprobado por %s: verificado con orden, transacción, monto, moneda, marca y 4 dígitos",
    async (origen) => {
      const sim = await simuladorConFormulario();
      const aviso = sim.avisoDe("PW-000001", { origen, transaccionId: "tx-1" });
      expect(sim.pasarela.verificarAviso(aviso, origen)).toEqual({
        tipo: "verificado",
        orden: "PW-000001",
        estado: "aprobado",
        transaccionId: "tx-1",
        montoCentimos: 28980,
        moneda: "PEN",
        marcaTarjeta: "VISA",
        ultimosDigitos: "0055",
      });
    },
  );

  it("PG-06: en modo rechazar el aviso es UNPAID → rechazado", async () => {
    const sim = await simuladorConFormulario();
    sim.fijarModo("rechazar");
    const r = sim.pasarela.verificarAviso(sim.avisoDe("PW-000001", { origen: "ipn" }), "ipn");
    expect(r).toMatchObject({ tipo: "verificado", estado: "rechazado" });
  });

  it("PG-07: un aviso con otro monto o moneda se verifica tal cual (la regla decide en core)", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28970, moneda: "USD" });
    expect(sim.pasarela.verificarAviso(aviso, "ipn")).toMatchObject({
      montoCentimos: 28970,
      moneda: "USD",
    });
  });

  it("PG-05: un byte cambiado en kr-answer es firma inválida", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn" });
    const alterado = { ...aviso, "kr-answer": cambiarUnByte(aviso["kr-answer"]) };
    expect(sim.pasarela.verificarAviso(alterado, "ipn")).toEqual({ tipo: "firma_invalida" });
  });

  it("PG-05: firmado con otra llave es firma inválida", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn" });
    const otraLlave = { ...aviso, "kr-hash": firmar(aviso["kr-answer"], "otra-llave") };
    expect(sim.pasarela.verificarAviso(otraLlave, "ipn")).toEqual({ tipo: "firma_invalida" });
  });

  it("la IPN firmada con la clave HMAC (la del navegador) no vale como IPN, ni al revés", async () => {
    const sim = await simuladorConFormulario();
    const navegador = sim.avisoDe("PW-000001", { origen: "navegador" });
    const ipn = sim.avisoDe("PW-000001", { origen: "ipn" });
    const sinDeclarar = (a: Record<string, string>) => ({
      "kr-answer": a["kr-answer"],
      "kr-hash": a["kr-hash"],
    });
    expect(sim.pasarela.verificarAviso(sinDeclarar({ ...navegador }), "ipn")).toEqual({
      tipo: "firma_invalida",
    });
    expect(sim.pasarela.verificarAviso(sinDeclarar({ ...ipn }), "navegador")).toEqual({
      tipo: "firma_invalida",
    });
    // Sin kr-hash-key, la firma correcta para el origen sí vale.
    expect(sim.pasarela.verificarAviso(sinDeclarar({ ...ipn }), "ipn")).toMatchObject({
      tipo: "verificado",
    });
  });

  it("kr-hash-key o kr-hash-algorithm que no corresponden al origen: firma inválida", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn" });
    expect(sim.pasarela.verificarAviso({ ...aviso, "kr-hash-key": "sha256_hmac" }, "ipn")).toEqual({
      tipo: "firma_invalida",
    });
    expect(sim.pasarela.verificarAviso({ ...aviso, "kr-hash-algorithm": "md5" }, "ipn")).toEqual({
      tipo: "firma_invalida",
    });
  });

  it("acepta el hash en mayúsculas", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn" });
    expect(
      sim.pasarela.verificarAviso({ ...aviso, "kr-hash": aviso["kr-hash"].toUpperCase() }, "ipn"),
    ).toMatchObject({ tipo: "verificado" });
  });

  it.each([
    ["sin kr-answer", { "kr-hash": "a".repeat(64) }],
    ["sin kr-hash", { "kr-answer": "{}" }],
    ["hash corto", { "kr-answer": "{}", "kr-hash": "abc" }],
    ["hash no hex", { "kr-answer": "{}", "kr-hash": "z".repeat(64) }],
    ["kr-answer no es texto", { "kr-answer": { orderStatus: "PAID" }, "kr-hash": "a".repeat(64) }],
    ["vacío", {}],
  ])("%s: firma inválida", (_caso, campos) => {
    const sim = crearSimulador();
    expect(sim.pasarela.verificarAviso(campos, "ipn")).toEqual({ tipo: "firma_invalida" });
  });

  it("PG-14: el aviso trae correo, nombre del titular y número enmascarado, y el resultado no", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn" });
    expect(aviso["kr-answer"]).toContain("clienta@ejemplo.pe");
    expect(aviso["kr-answer"]).toContain("TITULAR DE PRUEBA");
    const texto = JSON.stringify(sim.pasarela.verificarAviso(aviso, "ipn"));
    expect(texto).not.toContain("clienta@ejemplo.pe");
    expect(texto).not.toContain("TITULAR");
    expect(texto).not.toContain("Titular");
    expect(texto).not.toContain("497010");
  });

  it("PG-04: el mismo aviso verificado dos veces da la misma transacción (la idempotencia es de core)", async () => {
    const sim = await simuladorConFormulario();
    const aviso = sim.avisoDe("PW-000001", { origen: "ipn" });
    const a = sim.pasarela.verificarAviso(aviso, "ipn") as AvisoVerificado;
    const b = sim.pasarela.verificarAviso(aviso, "ipn") as AvisoVerificado;
    expect(a.transaccionId).toBe(b.transaccionId);
    expect(a.transaccionId).toMatch(/^[0-9a-f]{32}$/);
  });

  it("sin formulario y sin monto, el simulador no inventa un monto", () => {
    const sim = crearSimulador();
    expect(() => sim.avisoDe("PW-000009", { origen: "ipn" })).toThrow("PW-000009");
  });
});

describe("leer el kr-answer con firma válida", () => {
  const firmado = (answer: string) => ({
    "kr-answer": answer,
    "kr-hash": firmar(answer, LLAVES_SIMULADOR.contrasena),
  });
  const base = {
    orderStatus: "PAID",
    orderDetails: { orderId: "PW-000001" },
    transactions: [{ uuid: "tx-1", amount: 28980, currency: "PEN" }],
  };

  it("sin datos de tarjeta: marca y dígitos nulos", () => {
    const sim = crearSimulador();
    expect(sim.pasarela.verificarAviso(firmado(JSON.stringify(base)), "ipn")).toMatchObject({
      marcaTarjeta: null,
      ultimosDigitos: null,
    });
  });

  it.each([
    ["no es JSON", "no-json {"],
    ["sin transacciones", JSON.stringify({ ...base, transactions: [] })],
    [
      "monto con decimales",
      JSON.stringify({ ...base, transactions: [{ ...base.transactions[0], amount: 289.8 }] }),
    ],
    ["estado RUNNING", JSON.stringify({ ...base, orderStatus: "RUNNING" })],
    ["sin orden", JSON.stringify({ ...base, orderDetails: {} })],
  ])("%s: AvisoIlegible sin citar el contenido", (_caso, answer) => {
    const sim = crearSimulador();
    let error: unknown;
    try {
      sim.pasarela.verificarAviso(firmado(answer), "ipn");
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AvisoIlegible);
    expect((error as Error).message).not.toContain("PW-000001");
    expect((error as Error).message).not.toContain("no-json");
  });
});

describe("simulador: devoluciones", () => {
  it("registra la devolución pedida", async () => {
    const sim = crearSimulador();
    const r = await sim.pasarela.devolver({ transaccionId: "tx-2", montoCentimos: 28980 });
    expect(r.devolucionId).toBe("sim-dev-1");
    expect(sim.devoluciones).toEqual([{ transaccionId: "tx-2", montoCentimos: 28980 }]);
  });

  it("modo error_5xx: falla reintentable y no registra (DW-09 cuenta los intentos en core)", async () => {
    const sim = crearSimulador();
    sim.fijarModo("error_5xx");
    await expect(
      sim.pasarela.devolver({ transaccionId: "tx-2", montoCentimos: 8990 }),
    ).rejects.toMatchObject({ codigo: "http", reintentable: true });
    expect(sim.devoluciones).toHaveLength(0);
  });

  it("rechaza céntimos inválidos o una transacción vacía", async () => {
    const sim = crearSimulador();
    await expect(
      sim.pasarela.devolver({ transaccionId: "tx-2", montoCentimos: 89.9 }),
    ).rejects.toMatchObject({ codigo: "pedido_invalido" });
    await expect(
      sim.pasarela.devolver({ transaccionId: "", montoCentimos: 8990 }),
    ).rejects.toMatchObject({ codigo: "pedido_invalido" });
  });
});
