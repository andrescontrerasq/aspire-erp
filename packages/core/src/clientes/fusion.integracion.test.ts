// Fusión de fichas duplicadas contra el PostgreSQL local (docs/modulos/clientes.md, sección 13;
// aprobada el 2026-12-16): casos FC de base de datos y la protección de la migración 0050.
// Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContactoHistorial,
  clienteFusion,
  clienteVinculoWeb,
  comprobante,
  puntosCuenta,
  puntosMovimiento,
  registroAuditoria,
  venta,
} from "@aspire/db/schema";
import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import {
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock as skuEnCentral,
} from "../pruebas/pedidos";
import { codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import {
  ajustarPuntos,
  inscribirEnPuntos,
  leerPuntosCliente,
  retirarDePuntos,
} from "../puntos/servicio";
import { clavesCodigos, descifrarCodigo } from "../tienda/mis-compras";
import { confirmarCodigoWeb, pedirCodigoWeb } from "../tienda/servicio-mis-compras";
import { leerClienteParaVenta } from "../ventas/servicio-lineas";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  cambiarEstadoCliente,
  crearCliente,
  documentosUnidosA,
  editarCliente,
  fichaQueRecibio,
  fusionarClientes,
  leerFusionDeFicha,
  previaFusion,
} from ".";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0050");
const urlApp = process.env.DATABASE_URL;
const db = () => obtenerDb();
const dni = () => String(randomInt(10_000_000, 99_999_999));
const MOTIVO = "DNI mal digitado en caja";

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda: string;

beforeAll(async () => {
  const ctx = await prepararPos("it.fus");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  tienda = ctx.tienda2;
});

afterAll(async () => {
  await cerrarDb();
});

async function conRol<T>(url: string, fn: () => Promise<T>): Promise<T> {
  await cerrarDb();
  process.env.DATABASE_URL = url;
  try {
    return await fn();
  } finally {
    await cerrarDb();
    process.env.DATABASE_URL = urlApp;
  }
}

async function dueno<T>(consulta: SQL): Promise<T[]> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Falta MIGRATION_DATABASE_URL (ADR 0017).");
  return conRol(url, async () => [...(await db().execute(consulta))] as T[]);
}

async function ficha(
  datos: { telefono?: string | null; email?: string | null; documento?: string } = {},
) {
  const numero = datos.documento ?? dni();
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: numero,
    nombre: `IT FUSION ${numero}`,
    telefono: datos.telefono ?? null,
    email:
      datos.email === undefined ? `fus.${randomBytes(4).toString("hex")}@example.com` : datos.email,
    direccion: null,
    aceptaMarketing: false,
  });
  return { id: c.id, dni: numero };
}

async function vender(clienteId: string, precio = "50.00") {
  const { token } = await cajaLista();
  const sku = await skuConStock({ precio, stock: 5, costo: "10.000000" });
  return registrarVenta(vendedora, token, ventaSimple(sku, 1, precio, { clienteId }), null);
}

const enTienda = () => ({ localId: tienda });

async function inscribir(clienteId: string) {
  await inscribirEnPuntos(
    vendedora,
    { clienteId, aceptaTerminos: true, canal: "tienda" },
    enTienda(),
  );
}

const puntos = (clienteId: string) => leerPuntosCliente(admin, clienteId);

describe("fusionar (F1 a F19)", () => {
  it("FC-01: B se une a A: ventas a A, B inactiva y unida, el comprobante de B no cambia", async () => {
    const a = await ficha();
    const b = await ficha();
    await vender(a.id);
    const vb = await vender(b.id);
    const r = await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    expect(r.movidos.venta).toBe(1);

    const [fb] = await db().select().from(cliente).where(eq(cliente.id, b.id));
    expect(fb?.activo).toBe(false);
    expect(fb?.fusionadaEnId).toBe(a.id);
    const ventasA = await db()
      .select({ id: venta.id })
      .from(venta)
      .where(eq(venta.clienteId, a.id));
    expect(ventasA).toHaveLength(2);
    const [comp] = await db()
      .select({ numero: comprobante.clienteNumeroDocumento })
      .from(comprobante)
      .where(eq(comprobante.ventaId, vb.ventaId));
    expect(comp?.numero).toBe(b.dni);

    const [registro] = await db()
      .select()
      .from(clienteFusion)
      .where(eq(clienteFusion.origenId, b.id));
    expect(registro?.destinoId).toBe(a.id);
    expect((registro?.movidos as Record<string, string[]>).venta).toEqual([vb.ventaId]);

    const [aud] = await db()
      .select()
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.accion, "fusionar"), eq(registroAuditoria.entidadId, a.id)))
      .orderBy(desc(registroAuditoria.fecha));
    expect(aud?.despues).toMatchObject({ origen_id: b.id, destino_id: a.id });
    expect(JSON.stringify(aud?.despues)).not.toContain("@example.com");
  });

  it("FC-02: la encargada no fusiona", async () => {
    const a = await ficha();
    const b = await ficha();
    expect(
      await codigoDe(
        fusionarClientes(encargada, { origenId: b.id, destinoId: a.id, motivo: MOTIVO }),
      ),
    ).toBe("NO_AUTORIZADO");
  });

  it("FC-05: una ficha ya absorbida no vuelve a usarse", async () => {
    const a = await ficha();
    const b = await ficha();
    const c = await ficha();
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    expect(
      await codigoDe(fusionarClientes(admin, { origenId: b.id, destinoId: c.id, motivo: MOTIVO })),
    ).toBe("CLIENTE_YA_FUSIONADO");
  });

  it("FC-06: B con un pedido por chat esperando pago no se une", async () => {
    const ped = await prepararPedidos();
    const a = await ficha();
    const b = await ficha();
    const sku = await skuEnCentral(ped, { centro: 3, precio: "40.00", costo: "10.000000" });
    await pedidoEsperandoPago(ped, [[sku, 1]], { clienteId: b.id });
    const error = fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    await expect(error).rejects.toMatchObject({ codigo: "CLIENTE_CON_PENDIENTES" });
    await expect(error).rejects.toThrow(/esperando_pago/);
  });

  it("FC-17 y FC-18: contacto vacío se llena con la absorbida; los consentimientos no pasan", async () => {
    const a = await ficha({ telefono: null });
    const b = await ficha({ telefono: "987 654 321" });
    await db()
      .update(cliente)
      .set({ aceptaMarketing: true, consentimientoEn: new Date() })
      .where(eq(cliente.id, b.id));
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    const [fa] = await db().select().from(cliente).where(eq(cliente.id, a.id));
    expect(fa?.telefono).toBe("987 654 321");
    expect(fa?.telefonoNormalizado).toBe("987654321");
    expect(fa?.aceptaMarketing).toBe(false);
    const historial = await db()
      .select()
      .from(clienteContactoHistorial)
      .where(
        and(
          eq(clienteContactoHistorial.clienteId, a.id),
          eq(clienteContactoHistorial.campo, "telefono"),
        ),
      );
    expect(historial).toHaveLength(1);
    expect(historial[0]?.valorNuevo).toBe("987 654 321");
  });

  it("FC-19: B en A y A en B a la vez: una gana, la otra falla", async () => {
    const a = await ficha();
    const b = await ficha();
    const resultados = await Promise.allSettled([
      fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO }),
      fusionarClientes(admin, { origenId: a.id, destinoId: b.id, motivo: MOTIVO }),
    ]);
    const bien = resultados.filter((r) => r.status === "fulfilled");
    const mal = resultados.filter((r) => r.status === "rejected");
    expect(bien).toHaveLength(1);
    expect(mal).toHaveLength(1);
    expect((mal[0] as PromiseRejectedResult).reason).toMatchObject({
      codigo: "CLIENTE_YA_FUSIONADO",
    });
  });

  it("FC-20: la ficha absorbida no vende y dice a quién se unió", async () => {
    const a = await ficha();
    const b = await ficha();
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    expect(await codigoDe(leerClienteParaVenta(db(), b.id))).toBe("CLIENTE_INACTIVO");
    expect(await fichaQueRecibio(db(), b.id)).toMatchObject({ id: a.id, numeroDocumento: a.dni });
    expect(await fichaQueRecibio(db(), a.id)).toBeNull();
  });

  it("F16: el documento de la ficha absorbida lleva a la que lo recibió y la absorbida no se reactiva", async () => {
    const a = await ficha();
    const b = await ficha();
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    const alta = crearCliente(admin, {
      tipoDocumento: "1",
      numeroDocumento: b.dni,
      nombre: "IT FUSION OTRA VEZ",
      telefono: null,
      email: null,
      direccion: null,
      aceptaMarketing: false,
    });
    await expect(alta).rejects.toThrow(`IT FUSION ${a.dni} (${a.dni})`);
    expect(await codigoDe(cambiarEstadoCliente(admin, b.id, true))).toBe("CLIENTE_YA_FUSIONADO");
    expect(await codigoDe(editarCliente(admin, b.id, { telefono: "999888777" }))).toBe(
      "CLIENTE_YA_FUSIONADO",
    );
    expect(await leerFusionDeFicha(admin, b.id)).toMatchObject({ destinoId: a.id });
    expect(await leerFusionDeFicha(admin, a.id)).toBeNull();
  });

  it("la vista previa propone la ficha con más compras y dice por qué no se unen", async () => {
    const a = await ficha();
    const b = await ficha();
    await vender(b.id);
    const previa = await previaFusion(admin, a.id, b.id);
    expect(previa.propuestaDestinoId).toBe(b.id);
    expect(previa.b.compras).toBe(1);
    expect(previa.bloqueo).toBeNull();
    const varios = await previaFusion(admin, a.id, a.id);
    expect(varios.bloqueo?.codigo).toBe("MISMA_FICHA");
    expect(await codigoDe(previaFusion(encargada, a.id, b.id))).toBe("NO_AUTORIZADO");
  });
});

describe("puntos (F11)", () => {
  it("FC-10: solo B tiene cuenta: la cuenta pasa a A", async () => {
    const a = await ficha();
    const b = await ficha();
    await inscribir(b.id);
    await ajustarPuntos(admin, b.id, { puntos: 300, motivo: "Saldo de prueba" });
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    expect((await puntos(a.id)).saldo).toMatchObject({ disponible: 300 });
  });

  it("FC-11: A 500 y B 300 + lo ganado hace poco: A suma todo y lo por liberar sigue igual", async () => {
    const a = await ficha();
    const b = await ficha();
    await inscribir(a.id);
    await inscribir(b.id);
    await ajustarPuntos(admin, a.id, { puntos: 500, motivo: "Saldo de prueba" });
    await ajustarPuntos(admin, b.id, { puntos: 300, motivo: "Saldo de prueba" });
    await vender(b.id, "100.00"); // gana 100, disponibles en 7 días
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    expect((await puntos(a.id)).saldo).toMatchObject({ disponible: 800, porLiberar: 100 });
    const [cb] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, b.id));
    const movimientosB = await db()
      .select()
      .from(puntosMovimiento)
      .where(eq(puntosMovimiento.cuentaId, cb!.id));
    expect(movimientosB).toHaveLength(0);
  });

  it("FC-13: A retirada y B con 300: A sigue retirada y los 300 se pierden con «retiro»", async () => {
    const a = await ficha();
    const b = await ficha();
    await inscribir(a.id);
    await retirarDePuntos(admin, a.id);
    await inscribir(b.id);
    await ajustarPuntos(admin, b.id, { puntos: 300, motivo: "Saldo de prueba" });
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    const p = await puntos(a.id);
    expect(p.estado).toBe("retirado");
    expect(p.saldo.saldo).toBe(0);
  });
});

describe("cupones (F17)", () => {
  it("FC-14: los documentos unidos se cuentan juntos, también en cadena", async () => {
    const a = await ficha();
    const b = await ficha();
    const c = await ficha();
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    await fusionarClientes(admin, { origenId: a.id, destinoId: c.id, motivo: MOTIVO });
    const deB = await documentosUnidosA(db(), { tipo: "1", numero: b.dni });
    expect(deB.map((d) => d.numero).sort()).toEqual([a.dni, c.dni].sort());
    const deC = await documentosUnidosA(db(), { tipo: "1", numero: c.dni });
    expect(deC.map((d) => d.numero).sort()).toEqual([a.dni, b.dni].sort());
    expect(await documentosUnidosA(db(), { tipo: "1", numero: dni() })).toEqual([]);
    // La API también puede leerlos (valida cupones en el pedido web).
    const comoApi = await conRol(leerUrlApi(), () =>
      documentosUnidosA(db(), { tipo: "1", numero: c.dni }),
    );
    expect(comoApi).toHaveLength(2);
  });
});

describe("vínculo web (F12)", () => {
  async function vincular(cuenta: string, documento: string) {
    const r = await conRol(leerUrlApi(), () =>
      pedirCodigoWeb(
        { clienteWebId: cuenta, tipoDocumento: "1", numeroDocumento: documento },
        { claves },
      ),
    );
    expect(r.tipo).toBe("enviado");
    const [fila] = await dueno<{ codigo_cifrado: string }>(sql`
      select c.codigo_cifrado from erp.correo c
      join erp.cliente_codigo_web k on k.id = c.entidad_id
      where c.tipo = 'codigo_verificacion' and k.cliente_web_id = ${cuenta}
      order by c.created_at desc, c.id desc limit 1`);
    const codigo = descifrarCodigo(claves, fila!.codigo_cifrado);
    expect(
      await conRol(leerUrlApi(), () =>
        confirmarCodigoWeb({ clienteWebId: cuenta, codigo }, { claves }),
      ),
    ).toBe("vinculado");
  }

  it("FC-15: solo B tiene vínculo: pasa a A; B ya no recibe códigos", async () => {
    const a = await ficha();
    const b = await ficha();
    const cuenta = randomUUID();
    await vincular(cuenta, b.dni);
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    const vivos = await db()
      .select({ clienteId: clienteVinculoWeb.clienteId })
      .from(clienteVinculoWeb)
      .where(
        and(eq(clienteVinculoWeb.clienteWebId, cuenta), isNull(clienteVinculoWeb.desvinculadoEn)),
      );
    expect(vivos).toEqual([{ clienteId: a.id }]);
    const otra = randomUUID();
    const r = await conRol(leerUrlApi(), () =>
      pedirCodigoWeb(
        { clienteWebId: otra, tipoDocumento: "1", numeroDocumento: b.dni },
        { claves },
      ),
    );
    expect(r.tipo).not.toBe("enviado");
  });

  it("FC-16: vínculos a cuentas distintas no se unen", async () => {
    const a = await ficha();
    const b = await ficha();
    await vincular(randomUUID(), a.dni);
    await vincular(randomUUID(), b.dni);
    expect(
      await codigoDe(fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO })),
    ).toBe("VINCULOS_WEB_DISTINTOS");
  });
});

describe("protección de la base (0050)", () => {
  it("la app no mueve una venta por su cuenta, ni con la marca de la fusión", async () => {
    const a = await ficha();
    const b = await ficha();
    const v = await vender(b.id);
    const intento = db().transaction(async (tx) => {
      await tx.execute(sql`select set_config('erp.fusion_cliente', 'on', true)`);
      await tx.update(venta).set({ clienteId: a.id }).where(eq(venta.id, v.ventaId));
    });
    await expect(intento).rejects.toThrow();
  });

  it("la marca de una ficha unida no se quita", async () => {
    const a = await ficha();
    const b = await ficha();
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: MOTIVO });
    await expect(
      db().update(cliente).set({ fusionadaEnId: null }).where(eq(cliente.id, b.id)),
    ).rejects.toThrow();
  });

  it("la función no une VARIOS ni una ficha consigo misma", async () => {
    const a = await ficha();
    const [varios] = await db()
      .select({ id: cliente.id })
      .from(cliente)
      .where(eq(cliente.tipoDocumento, "0"));
    await expect(
      db().execute(
        sql`select erp.fusionar_cliente_mover(${varios!.id}::uuid, ${a.id}::uuid, null, null)`,
      ),
    ).rejects.toThrow();
    await expect(
      db().execute(
        sql`select erp.fusionar_cliente_mover(${a.id}::uuid, ${a.id}::uuid, null, null)`,
      ),
    ).rejects.toThrow();
  });
});
