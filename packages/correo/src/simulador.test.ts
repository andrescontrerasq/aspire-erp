import { describe, expect, it } from "vitest";
import { crearSimuladorCorreo } from "./simulador";
import { ErrorTemporal } from "./tipos";

const c = { id: "1", para: "a@b.c", asunto: "s", html: "h", texto: "t" };

describe("simulador", () => {
  it("guarda lo enviado y puede fallar a pedido", async () => {
    const s = crearSimuladorCorreo();
    s.fallarProximos(new ErrorTemporal("x"));
    await expect(s.proveedor.enviar(c)).rejects.toBeInstanceOf(ErrorTemporal);
    expect(await s.proveedor.enviar(c)).toEqual({ proveedorId: "sim-1" });
    expect(s.enviados).toEqual([c]);
  });
});
