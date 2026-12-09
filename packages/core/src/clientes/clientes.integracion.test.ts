// El cliente en la caja (docs/modulos/pos.md, sección 5; entrega C2c): buscar por documento,
// registro rápido y venta con factura o boleta identificada.
// Usa la tienda TDA2 con usuarios propios (it.poscl.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { cliente, comprobante } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe, rucAlAzar } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  buscarClientesPorDocumento,
  leerClienteEnCaja,
  registrarClienteRapido,
} from "./servicio-clientes";

let admin: ActorConDatos;
let vendedora: ActorConDatos;
let vendedoraTda1: ActorConDatos;
let contador: ActorConDatos;
let token: string;

/** DNI ficticio al azar (los datos de prueba se acumulan). */
const dniAlAzar = () => String(randomInt(10_000_000, 99_999_999));

beforeAll(async () => {
  ({ admin, vendedora } = await prepararPos("it.poscl"));
  vendedoraTda1 = await actorDemo("demo.vendedora");
  contador = await actorDemo("demo.contador");
  ({ token } = await cajaLista());
});

afterAll(async () => {
  await cerrarDb();
});

describe("registro rápido", () => {
  it("la vendedora registra con DNI y lo encuentra por el número exacto", async () => {
    const dni = dniAlAzar();
    const creado = await registrarClienteRapido(vendedora, token, {
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: "Rosa Quispe",
    });
    expect(creado).toEqual({
      id: creado.id,
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: "Rosa Quispe",
      direccion: null,
      listaNombre: null,
    });
    const [fila] = await obtenerDb().select().from(cliente).where(eq(cliente.id, creado.id));
    expect(fila).toMatchObject({
      createdBy: vendedora.id,
      aceptaMarketing: false,
      consentimientoEn: null,
    });

    expect(await buscarClientesPorDocumento(vendedora, token, ` ${dni} `)).toEqual([creado]);
    expect(await buscarClientesPorDocumento(vendedora, token, dni.slice(0, 7))).toEqual([]);
    expect(await leerClienteEnCaja(vendedora, token, creado.id)).toEqual(creado);
  });

  it("la caja no recibe el teléfono ni el correo; el consentimiento guarda su fecha", async () => {
    const dni = dniAlAzar();
    const creado = await registrarClienteRapido(vendedora, token, {
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: "Luis Ramos",
      telefono: "987654321",
      email: "luis@example.com",
      aceptaMarketing: true,
    });
    const visto = JSON.stringify(await buscarClientesPorDocumento(vendedora, token, dni));
    expect(visto).not.toContain("987654321");
    expect(visto).not.toContain("luis@example.com");
    const [fila] = await obtenerDb().select().from(cliente).where(eq(cliente.id, creado.id));
    expect(fila?.aceptaMarketing).toBe(true);
    expect(fila?.consentimientoEn).toBeInstanceOf(Date);
  });

  it("el mismo documento no se registra dos veces", async () => {
    const dni = dniAlAzar();
    const datos = { tipoDocumento: "1" as const, numeroDocumento: dni, nombre: "Ana Díaz" };
    await registrarClienteRapido(vendedora, token, datos);
    expect(await codigoDe(registrarClienteRapido(vendedora, token, datos))).toBe(
      "CLIENTE_YA_EXISTE",
    );
  });

  it("con RUC pide la dirección y un RUC válido", async () => {
    const sinDireccion = registrarClienteRapido(vendedora, token, {
      tipoDocumento: "6",
      numeroDocumento: rucAlAzar(),
      nombre: "Club Los Andes S.A.C.",
    });
    await expect(sinDireccion).rejects.toThrow(/dirección fiscal/);
    const rucMalo = registrarClienteRapido(vendedora, token, {
      tipoDocumento: "6",
      numeroDocumento: "20601234566",
      nombre: "Club Los Andes S.A.C.",
      direccion: "Av. Arequipa 1234",
    });
    await expect(rucMalo).rejects.toThrow(/RUC no es válido/);
  });

  it("no busca ni registra sin equipo, desde otra tienda ni sin permiso", async () => {
    const datos = { tipoDocumento: "1" as const, numeroDocumento: dniAlAzar(), nombre: "Eva" };
    expect(await codigoDe(registrarClienteRapido(vendedora, "token-falso", datos))).toBe(
      "EQUIPO_NO_VINCULADO",
    );
    expect(await codigoDe(registrarClienteRapido(vendedoraTda1, token, datos))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(registrarClienteRapido(contador, token, datos))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(buscarClientesPorDocumento(vendedoraTda1, token, "12345678"))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(buscarClientesPorDocumento(contador, token, "12345678"))).toBe(
      "NO_AUTORIZADO",
    );
  });

  it("VARIOS y los clientes desactivados no salen en la caja", async () => {
    expect(await buscarClientesPorDocumento(vendedora, token, "00000000")).toEqual([]);
    const dni = dniAlAzar();
    const creado = await registrarClienteRapido(admin, token, {
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: "Inactivo",
    });
    await obtenerDb().update(cliente).set({ activo: false }).where(eq(cliente.id, creado.id));
    expect(await buscarClientesPorDocumento(vendedora, token, dni)).toEqual([]);
    expect(await codigoDe(leerClienteEnCaja(vendedora, token, creado.id))).toBe("CLIENTE_INACTIVO");
  });
});

describe("venta con el cliente registrado", () => {
  it("factura al cliente con RUC: el comprobante copia su documento, nombre y dirección", async () => {
    const ruc = rucAlAzar();
    const empresa = await registrarClienteRapido(vendedora, token, {
      tipoDocumento: "6",
      numeroDocumento: ruc,
      nombre: "Club Los Andes S.A.C.",
      direccion: "Av. Arequipa 1234, Lince",
    });
    const skuId = await skuConStock({ precio: "59.90", stock: 2, costo: "20" });
    const vendida = await registrarVenta(
      vendedora,
      token,
      ventaSimple(skuId, 1, "59.90", { clienteId: empresa.id, tipoComprobante: "01" }),
      null,
    );
    expect(vendida.tipoComprobante).toBe("01");
    expect(vendida.serie).toMatch(/^F/);
    const [c] = await obtenerDb()
      .select()
      .from(comprobante)
      .where(eq(comprobante.id, vendida.comprobanteId));
    expect(c).toMatchObject({
      tipoDocumento: "01",
      clienteTipoDocumento: "6",
      clienteNumeroDocumento: ruc,
      clienteNombre: "Club Los Andes S.A.C.",
      clienteDireccion: "Av. Arequipa 1234, Lince",
    });
  });

  it("boleta de S/ 750: a VARIOS no se cobra; con el DNI registrado, sí", async () => {
    const skuId = await skuConStock({ precio: "250.00", stock: 6, costo: "100" });
    const aVarios = ventaSimple(skuId, 3, "750.00");
    expect(await codigoDe(registrarVenta(vendedora, token, aVarios, null))).toBe(
      "CLIENTE_REQUERIDO",
    );
    const persona = await registrarClienteRapido(vendedora, token, {
      tipoDocumento: "1",
      numeroDocumento: dniAlAzar(),
      nombre: "Rosa Quispe",
    });
    const vendida = await registrarVenta(
      vendedora,
      token,
      { ...aVarios, clienteId: persona.id },
      null,
    );
    expect(vendida.tipoComprobante).toBe("03");
    expect(vendida.total).toBe("750.00");
  });
});
