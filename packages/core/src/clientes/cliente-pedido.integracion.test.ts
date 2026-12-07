// Alta de la cliente de un pedido por chat, sin caja (entrega C1a). Se corren con
// `pnpm test:integracion`.
import { cerrarDb } from "@aspire/db";
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import { prepararPedidos, type ContextoPedidos } from "../pruebas/pedidos";
import { registrarClienteParaPedido } from ".";

let ctx: ContextoPedidos;
const dniAlAzar = () => String(randomInt(10_000_000, 99_999_999));

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

describe("registrar la cliente de un pedido", () => {
  it("la vendedora online la registra con DNI, sin marketing, y devuelve lo del comprobante", async () => {
    const dni = dniAlAzar();
    const c = await registrarClienteParaPedido(ctx.online, {
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: "Rosa Quispe",
      direccion: null,
      telefono: "999111222",
      email: null,
      aceptaMarketing: false,
    });
    expect(c).toMatchObject({ tipoDocumento: "1", numeroDocumento: dni, nombre: "Rosa Quispe" });
  });

  it("el mismo documento no se registra dos veces", async () => {
    const datos = {
      tipoDocumento: "1" as const,
      numeroDocumento: dniAlAzar(),
      nombre: "Ana Torres",
      direccion: null,
      telefono: null,
      email: null,
      aceptaMarketing: false,
    };
    await registrarClienteParaPedido(ctx.online, datos);
    await expect(registrarClienteParaPedido(ctx.online, datos)).rejects.toMatchObject({
      codigo: "CLIENTE_YA_EXISTE",
    });
  });

  it("con RUC pide la dirección; la vendedora y el contador no registran por aquí", async () => {
    await expect(
      registrarClienteParaPedido(ctx.online, {
        tipoDocumento: "6",
        numeroDocumento: "20100047218",
        nombre: "EMPRESA SAC",
        direccion: null,
        telefono: null,
        email: null,
        aceptaMarketing: false,
      }),
    ).rejects.toBeDefined();
    const datos = {
      tipoDocumento: "1" as const,
      numeroDocumento: dniAlAzar(),
      nombre: "Luis Rojas",
      direccion: null,
      telefono: null,
      email: null,
      aceptaMarketing: false,
    };
    await expect(registrarClienteParaPedido(ctx.vendedora, datos)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
    await expect(registrarClienteParaPedido(ctx.gerente, datos)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });
});
