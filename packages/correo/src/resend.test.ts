import { describe, expect, it, vi } from "vitest";
import { crearProveedorResend } from "./resend";
import { ErrorPermanente, ErrorTemporal } from "./tipos";

const correo = { id: "c-1", para: "ana@example.com", asunto: "Hola", html: "<p>x</p>", texto: "x" };
const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status });
const base = {
  apiKey: "re_prueba",
  remitente: "Aspire <pedidos@notificaciones.example.com>",
  responderA: "atencion@example.com",
};

describe("adaptador Resend", () => {
  it("envía con la llave, la clave de idempotencia, remitente y responder a", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { id: "re-1" }));
    const r = await crearProveedorResend({ ...base, fetch: f }).enviar(correo);
    expect(r).toEqual({ proveedorId: "re-1" });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer re_prueba");
    expect(h["Idempotency-Key"]).toBe("c-1");
    expect(JSON.parse(init.body as string)).toEqual({
      from: base.remitente,
      to: ["ana@example.com"],
      subject: "Hola",
      html: "<p>x</p>",
      text: "x",
      reply_to: "atencion@example.com",
    });
  });

  it("CO-04: 500, 500 y 200 son tres llamadas con la misma clave", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(500, {}))
      .mockResolvedValueOnce(json(500, {}))
      .mockResolvedValueOnce(json(200, { id: "re-9" }));
    const p = crearProveedorResend({ ...base, fetch: f });
    // Así reintenta el worker: mismo correo, mismo id.
    let resultado;
    for (let i = 0; i < 3; i++) {
      try {
        resultado = await p.enviar(correo);
      } catch (e) {
        expect(e).toBeInstanceOf(ErrorTemporal);
      }
    }
    expect(resultado).toEqual({ proveedorId: "re-9" });
    expect(f).toHaveBeenCalledTimes(3);
    const llamadas = f.mock.calls as Array<[string, RequestInit]>;
    const claves = llamadas.map(
      ([, init]) => (init.headers as Record<string, string>)["Idempotency-Key"],
    );
    expect(claves).toEqual(["c-1", "c-1", "c-1"]);
  });

  it("CO-05: 422 es permanente", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        json(422, { name: "validation_error", message: "ana@example.com inválido" }),
      );
    const intento = crearProveedorResend({ ...base, fetch: f }).enviar(correo);
    await expect(intento).rejects.toBeInstanceOf(ErrorPermanente);
    // El error no arrastra el destinatario.
    await expect(intento).rejects.toThrow(/422 \(validation_error\)$/);
  });

  it("una caída de red es temporal y no menciona el destinatario", async () => {
    const f = vi.fn().mockRejectedValue(new Error("fallo con ana@example.com"));
    const intento = crearProveedorResend({ ...base, fetch: f }).enviar(correo);
    await expect(intento).rejects.toBeInstanceOf(ErrorTemporal);
    await expect(intento).rejects.not.toThrow(/ana@/);
  });

  it("429 se reintenta; 401 no", async () => {
    const f429 = vi.fn().mockResolvedValue(json(429, {}));
    await expect(
      crearProveedorResend({ ...base, fetch: f429 }).enviar(correo),
    ).rejects.toBeInstanceOf(ErrorTemporal);
    const f401 = vi.fn().mockResolvedValue(json(401, {}));
    await expect(
      crearProveedorResend({ ...base, fetch: f401 }).enviar(correo),
    ).rejects.toBeInstanceOf(ErrorPermanente);
  });

  it("un 200 sin id es temporal", async () => {
    const f = vi.fn().mockResolvedValue(json(200, {}));
    await expect(crearProveedorResend({ ...base, fetch: f }).enviar(correo)).rejects.toBeInstanceOf(
      ErrorTemporal,
    );
  });
});
