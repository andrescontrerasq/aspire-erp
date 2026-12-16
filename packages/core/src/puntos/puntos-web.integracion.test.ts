// Puntos por la API de la tienda contra PostgreSQL (docs/modulos/puntos.md, sección 10, PT-42 a
// PT-49; migración 0049). Las llamadas de la tienda corren con el rol `aspire_api`, como
// `apps/api`: solo por las funciones SECURITY DEFINER. El pago se procesa con el rol de la app
// (como el worker), con avisos firmados por el simulador. El vínculo de «Mis compras» y el código
// del correo se leen o se crean con el dueño de la base. Se corre con `pnpm test:integracion`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  cliente,
  outbox,
  pedidoWeb,
  puntosCanje,
  puntosCuenta,
  puntosMovimiento,
  sku,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { crearSimulador } from "@aspire/pasarela/simulador";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { ErrorDeNegocio } from "../errores";
import { listarCategorias, listarColores, listarGruposTalla } from "../catalogo/maestros";
import { crearProducto } from "../catalogo/productos";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { prepararPos } from "../pruebas/pos";
import { clavesCodigos, descifrarCodigo } from "../tienda/mis-compras";
import { pedidoParaPago } from "../tienda/servicio-pago-api";
import { procesarAvisoPago, registrarAvisoPasarela } from "../tienda/servicio-pago-web";
import { cancelarPedidoWeb, crearPedidoWeb, vencerPedidosWeb } from "../tienda/servicio-pedido-web";
import { crearTokenServicio, desactivarTokenServicio } from "../tienda/servicio-tokens";
import { ajustarPuntos, inscribirEnPuntos, leerPuntosCliente } from "./servicio";
import {
  confirmarCanjeWeb,
  inscribirEnPuntosWeb,
  pedirCanjeWeb,
  puntosWeb,
  quitarCanjeWeb,
} from "./servicio-web";
import { TERMINOS_PUNTOS } from "./terminos";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0049");
const sim = crearSimulador();
const sufijo = randomBytes(3).toString("hex");
let admin: ActorConDatos;
let tokenId = "";
let P = ""; // S/ 100.00
const usadas = new Set<string>();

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

/** Con el rol de la API (`aspire_api`), como `apps/api`. */
const comoApi = <T>(fn: () => Promise<T>) => conRol(leerUrlApi(), fn);

/** Con el dueño de la base: el vínculo y el código cifrado del correo. */
async function dueno<T>(consulta: SQL): Promise<T[]> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Falta MIGRATION_DATABASE_URL (ADR 0017).");
  return conRol(url, async () => [...(await obtenerDb().execute(consulta))] as T[]);
}

async function errorDe(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    return error instanceof ErrorDeNegocio ? error.codigo : String(error);
  }
}

async function productoDePrueba(precio: string): Promise<string> {
  const grupo = (await listarGruposTalla(admin)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(admin)).find((c) => c.activo);
  const hoja = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `PW${randomBytes(5).toString("hex").toUpperCase()}`;
  const talla = grupo.tallas.find((t) => t.activo);
  const id = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Producto puntos web ${codigo}`,
      descripcion: null,
      categoriaId: hoja.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: talla ? [talla.id] : [],
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: precio,
    },
    null,
  );
  await publicarEnWeb(admin, id, true, null);
  const [fila] = await obtenerDb()
    .select({ id: sku.id, codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.productoId, id));
  if (!fila) throw new Error("Falta el SKU.");
  usadas.add(id);
  usadas.add(fila.id);
  await cargarStockDePrueba({
    codigoSku: fila.codigo,
    codigoLocal: "CEN",
    cantidad: 60,
    costo: "40.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
  return fila.id;
}

interface Clienta {
  id: string;
  dni: string;
  cuentaWeb: string;
}

/**
 * Una ficha con DNI y correo (verificable: la creó el ERP), vinculada a una cuenta web nueva como
 * si hubiera confirmado el código de «Mis compras». Con `puntos`, inscrita y con ese saldo.
 */
async function clienta(opciones: { puntos?: number; vincular?: boolean } = {}): Promise<Clienta> {
  const dni = String(randomInt(10_000_000, 99_999_999));
  const [fila] = await obtenerDb()
    .insert(cliente)
    .values({
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: `IT Puntos web ${dni}`,
      email: `pw${dni}@example.com`,
      canalOrigen: "erp",
      createdBy: admin.id,
    })
    .returning({ id: cliente.id });
  if (!fila) throw new Error("No se creó la ficha.");
  const cuentaWeb = randomUUID();
  if (opciones.vincular !== false) {
    await dueno(sql`insert into erp.cliente_vinculo_web (cliente_id, cliente_web_id)
      values (${fila.id}::uuid, ${cuentaWeb}::uuid)`);
  }
  if (opciones.puntos !== undefined) {
    await inscribirEnPuntos(admin, { clienteId: fila.id, aceptaTerminos: true, canal: "tienda" });
    if (opciones.puntos > 0) {
      await ajustarPuntos(admin, fila.id, { puntos: opciones.puntos, motivo: "Saldo de prueba" });
    }
  }
  return { id: fila.id, dni, cuentaWeb };
}

interface Pedido {
  id: string;
  numero: string;
}

/** Un pedido web de S/ 100.00 de productos y S/ 10.00 de envío, creado como la API. */
async function pedido(c: Clienta, cuentaWeb = c.cuentaWeb): Promise<Pedido> {
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: [{ sku_id: P, cantidad: 1, precio_unitario_esperado: "100.00" }],
    cliente: {
      tipo_documento: "dni",
      numero_documento: c.dni,
      nombre: "Lucía Prueba",
      correo: "lucia@example.com",
      telefono: "987654321",
      cliente_web_id: cuentaWeb,
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega: { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
    costo_envio_esperado: "10.00",
    total_esperado: "110.00",
  });
  const r = await comoApi(() => crearPedidoWeb(tokenId, randomUUID(), s));
  if (r.estado !== 201) throw new Error(`No se creó el pedido: ${JSON.stringify(r)}`);
  const [p] = await obtenerDb()
    .select({ id: pedidoWeb.id })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, r.cuerpo.pedido_id));
  if (!p) throw new Error("Falta el pedido.");
  // La tarea de vencer de otras pruebas en paralelo corre con la hora adelantada: el pedido vence
  // en una hora para que no lo toque. Cada prueba lo vence a propósito con `vencer`.
  await dueno(sql`update erp.pedido_web set vence_en = now() + interval '1 hour'
    where id = ${p.id}::uuid`);
  return { id: p.id, numero: r.cuerpo.pedido_id };
}

/** Vence ESTE pedido (su hora ya pasó) con la tarea del worker, sin tocar los de otras pruebas. */
async function vencer(p: Pedido): Promise<void> {
  await dueno(sql`update erp.pedido_web set vence_en = now() - interval '1 second'
    where id = ${p.id}::uuid`);
  await vencerPedidosWeb({ ahora: new Date() });
}

/** El código del último correo de puntos del pedido (lo que leería la clienta). */
async function codigoDelCorreo(p: Pedido): Promise<string> {
  const [fila] = await dueno<{ codigo_cifrado: string }>(sql`
    select c.codigo_cifrado from erp.correo c
    join erp.puntos_canje k on k.id = c.entidad_id
    where c.tipo = 'codigo_puntos' and c.codigo_cifrado is not null
      and k.pedido_web_id = ${p.id}::uuid
    order by c.created_at desc, c.id desc limit 1`);
  if (!fila) throw new Error("No hay correo de puntos.");
  return descifrarCodigo(claves, fila.codigo_cifrado);
}

/** Pide y confirma el canje como la tienda. */
async function canjear(c: Clienta, p: Pedido, puntos: number) {
  await comoApi(() =>
    pedirCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero, puntos }, { claves }),
  );
  const codigo = await codigoDelCorreo(p);
  return comoApi(() =>
    confirmarCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero, codigo }, { claves }),
  );
}

async function pagar(p: Pedido, montoCentimos: number, ahora: Date) {
  const campos = sim.avisoDe(p.numero, {
    origen: "ipn",
    montoCentimos,
    transaccionId: randomUUID().replaceAll("-", ""),
  });
  const verificado = sim.pasarela.verificarAviso(campos, "ipn");
  if (verificado.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  const r = await comoApi(() => registrarAvisoPasarela("simulador", verificado, { ahora }));
  if (r.tipo !== "registrado") throw new Error(`Aviso no guardado: ${r.tipo}`);
  return procesarAvisoPago(r.id, { ahora });
}

async function canjesDe(pedidoId: string) {
  return obtenerDb()
    .select({ estado: puntosCanje.estado, puntos: puntosCanje.puntos, monto: puntosCanje.monto })
    .from(puntosCanje)
    .where(eq(puntosCanje.pedidoWebId, pedidoId));
}

const disponible = async (c: Clienta) => (await leerPuntosCliente(admin, c.id)).saldo.disponible;

beforeAll(async () => {
  ({ admin } = await prepararPos("it.puntosweb"));
  tokenId = (await crearTokenServicio({ nombre: `puntos-web-${sufijo}` })).id;
  P = await productoDePrueba("100.00");
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  if (usadas.size > 0) {
    await obtenerDb()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
  }
  await desactivarTokenServicio(`puntos-web-${sufijo}`);
  await cerrarDb();
});

describe("saldo e inscripción por la web", () => {
  it("PT-42: una cuenta web sin vínculo no ve puntos (ni se inscribe)", async () => {
    const c = await clienta({ puntos: 300, vincular: false });
    expect(await comoApi(() => puntosWeb(c.cuentaWeb))).toBeNull();
    expect(
      await comoApi(() =>
        inscribirEnPuntosWeb({
          clienteWebId: c.cuentaWeb,
          aceptaTerminos: true,
          terminosVersion: TERMINOS_PUNTOS.version,
        }),
      ),
    ).toBeNull();
  });

  it("PT-44: la cuenta vinculada se inscribe con los términos, canal web y sin usuario", async () => {
    const c = await clienta();
    expect((await comoApi(() => puntosWeb(c.cuentaWeb)))?.inscrito).toBe("no");
    const inscribir = (
      aceptaTerminos: boolean,
      terminosVersion: string = TERMINOS_PUNTOS.version,
    ) =>
      comoApi(() =>
        inscribirEnPuntosWeb({ clienteWebId: c.cuentaWeb, aceptaTerminos, terminosVersion }),
      );
    expect(await errorDe(inscribir(false))).toBe("PUNTOS_TERMINOS");
    expect(await errorDe(inscribir(true, "otra-version"))).toBe("PUNTOS_TERMINOS");
    expect(await inscribir(true)).toEqual({ inscrito: true });
    const [cuenta] = await obtenerDb()
      .select({ canal: puntosCuenta.canal, inscritoPor: puntosCuenta.inscritoPor })
      .from(puntosCuenta)
      .where(eq(puntosCuenta.clienteId, c.id));
    expect(cuenta).toEqual({ canal: "web", inscritoPor: null });
    expect(await errorDe(inscribir(true))).toBe("PUNTOS_YA_INSCRITO");
    expect((await comoApi(() => puntosWeb(c.cuentaWeb)))?.inscrito).toBe("si");
  });

  it("el saldo de la web es el de la ficha (la base y core dan lo mismo)", async () => {
    const c = await clienta({ puntos: 300 });
    const web = await comoApi(() => puntosWeb(c.cuentaWeb));
    expect(web).toMatchObject({
      inscrito: "si",
      disponible: 300,
      porLiberar: 0,
      valorDisponible: "6.00",
      minimo: 100,
      multiplo: 5,
      valorPunto: "0.02",
      topePorcentaje: 30,
    });
    const [cuenta] = await obtenerDb()
      .select({ id: puntosCuenta.id })
      .from(puntosCuenta)
      .where(eq(puntosCuenta.clienteId, c.id));
    const [enBase] = await dueno<{ d: number }>(
      sql`select erp.puntos_disponible(${cuenta?.id ?? ""}::uuid, null) as d`,
    );
    expect(enBase?.d).toBe(await disponible(c));
  });
});

describe("canje en el pedido web (PP-10)", () => {
  it("PT-45 y PT-43: el canje baja el total a pagar; el pago aplica el canje y gana sobre lo pagado", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    const r = await canjear(c, p, 250);
    expect(r).toEqual({ puntos: 250, monto: "5.00", totalAPagar: "105.00" });
    expect(await disponible(c)).toBe(50);

    // El formulario de pago cobra el total con el canje (PG-01: el monto lo pone el ERP).
    const formulario = await comoApi(() => pedidoParaPago(p.numero));
    expect(formulario).toMatchObject({ tipo: "pedir", total: "105.00" });

    expect(await pagar(p, 10_500, new Date())).toBe("pagado");
    const [pw] = await obtenerDb().select().from(pedidoWeb).where(eq(pedidoWeb.id, p.id));
    const ventaId = pw?.ventaId ?? "";
    const [v] = await obtenerDb().select().from(venta).where(eq(venta.id, ventaId));
    expect(v).toMatchObject({ total: "105.00", clienteId: c.id });
    const lineas = await obtenerDb()
      .select({
        tipo: ventaLinea.tipo,
        total: ventaLinea.total,
        descuentoPuntos: ventaLinea.descuentoPuntos,
      })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, ventaId));
    expect(lineas).toEqual(
      expect.arrayContaining([
        { tipo: "producto", total: "95.00", descuentoPuntos: "5.00" },
        { tipo: "servicio", total: "10.00", descuentoPuntos: "0.00" },
      ]),
    );
    const [pago] = await obtenerDb().select().from(ventaPago).where(eq(ventaPago.ventaId, ventaId));
    expect(pago?.monto).toBe("105.00");
    const movimientos = await obtenerDb()
      .select({ tipo: puntosMovimiento.tipo, puntos: puntosMovimiento.puntos })
      .from(puntosMovimiento)
      .where(eq(puntosMovimiento.ventaId, ventaId));
    expect(movimientos).toEqual(
      expect.arrayContaining([
        { tipo: "canjea", puntos: -250 },
        { tipo: "gana", puntos: 95 },
      ]),
    );
    expect(await canjesDe(p.id)).toEqual([{ estado: "aplicado", puntos: 250, monto: "5.00" }]);

    // PT-43: 50 disponibles y 95 por liberar.
    expect(await comoApi(() => puntosWeb(c.cuentaWeb))).toMatchObject({
      disponible: 50,
      porLiberar: 95,
      valorDisponible: "1.00",
    });
  });

  it("PT-46: el pedido de otra cuenta web responde como si no existiera", async () => {
    const c = await clienta({ puntos: 300 });
    const otra = await clienta({ puntos: 300 });
    const p = await pedido(c);
    const deOtra = { clienteWebId: otra.cuentaWeb, numero: p.numero };
    expect(await comoApi(() => pedirCanjeWeb({ ...deOtra, puntos: 250 }, { claves }))).toBeNull();
    expect(
      await comoApi(() => confirmarCanjeWeb({ ...deOtra, codigo: "123456" }, { claves })),
    ).toBeNull();
    expect(await comoApi(() => quitarCanjeWeb(deOtra))).toBeNull();
  });

  it("reglas 13 a 17: tope, mínimo, saldo, otro documento y código incorrecto", async () => {
    const c = await clienta({ puntos: 2000 });
    const p = await pedido(c);
    const pedir = (puntos: number) =>
      comoApi(() =>
        pedirCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero, puntos }, { claves }),
      );
    // 30 % de S/ 100.00 = S/ 30.00 = 1500 puntos.
    expect(await errorDe(pedir(1505))).toBe("PUNTOS_TOPE");
    expect(await errorDe(pedir(95))).toBe("PUNTOS_MINIMO");
    expect(await errorDe(pedir(102))).toBe("PUNTOS_MULTIPLO");
    await pedir(1500);
    const confirmar = (codigo: string) =>
      comoApi(() =>
        confirmarCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero, codigo }, { claves }),
      );
    const bueno = await codigoDelCorreo(p);
    const malo = bueno === "000000" ? "111111" : "000000";
    expect(await errorDe(confirmar(malo))).toBe("PUNTOS_CODIGO_INCORRECTO");
    const [intento] = await canjesDe(p.id);
    expect(intento?.estado).toBe("pedido");
    expect((await confirmar(bueno))?.totalAPagar).toBe("80.00");
    expect(await errorDe(pedir(100))).toBe("PUNTOS_YA_CANJEADO");

    // El pedido a nombre de otro documento: los puntos son del cliente de la venta.
    const otroDoc = await clienta({ puntos: 500 });
    const ajeno = await pedido({ ...otroDoc, dni: c.dni });
    expect(
      await errorDe(
        comoApi(() =>
          pedirCanjeWeb(
            { clienteWebId: otroDoc.cuentaWeb, numero: ajeno.numero, puntos: 250 },
            { claves },
          ),
        ),
      ),
    ).toBe("PUNTOS_OTRO_DOCUMENTO");
  });

  it("la API no puede reservar más de lo disponible ni un monto que no corresponde (guardas de la 0049)", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    const llamar = (puntos: number, monto: string) =>
      comoApi(async () => {
        try {
          await obtenerDb().execute(sql`select * from erp.puntos_web_pedir_canje(
            ${c.cuentaWeb}::uuid, ${p.numero}, ${randomUUID()}::uuid, ${puntos}::int,
            ${monto}::numeric, 'hash', 'cifrado', 10, 5)`);
          return undefined;
        } catch (error) {
          return (error as { cause?: { code?: string } }).cause?.code;
        }
      });
    expect(await llamar(400, "8.00")).toBe("23514"); // más que el saldo
    expect(await llamar(250, "30.00")).toBe("23514"); // monto que no es 250 × 0.02
    expect(await canjesDe(p.id)).toEqual([]);
  });

  it("PT-47: la tienda cancela el pedido y la reserva se libera", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    await canjear(c, p, 250);
    expect(await disponible(c)).toBe(50);
    await comoApi(() => cancelarPedidoWeb(p.numero, "abandono"));
    expect(await canjesDe(p.id)).toEqual([{ estado: "liberado", puntos: 250, monto: "5.00" }]);
    expect(await disponible(c)).toBe(300);
  });

  it("quitar el canje devuelve el total completo; con el pedido vencido ya no se cambia", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    await canjear(c, p, 250);
    expect(
      await comoApi(() => quitarCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero })),
    ).toEqual({
      quitado: true,
    });
    expect(await comoApi(() => pedidoParaPago(p.numero))).toMatchObject({ total: "110.00" });
    expect(await disponible(c)).toBe(300);
    await vencer(p);
    expect(
      await errorDe(comoApi(() => quitarCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero }))),
    ).toBe("PEDIDO_NO_EDITABLE");
  });

  it("PT-48: dos pedidos de la misma clienta piden 400 de 500: uno reserva, el otro no alcanza", async () => {
    const c = await clienta({ puntos: 500 });
    const p1 = await pedido(c);
    const p2 = await pedido(c);
    await canjear(c, p1, 400);
    expect(
      await errorDe(
        comoApi(() =>
          pedirCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p2.numero, puntos: 400 }, { claves }),
        ),
      ),
    ).toBe("PUNTOS_SALDO_INSUFICIENTE");

    // A la vez: confirmar el de uno mientras se pide el del otro. Nunca quedan los dos reservados.
    const c2 = await clienta({ puntos: 500 });
    const q1 = await pedido(c2);
    const q2 = await pedido(c2);
    await comoApi(() =>
      pedirCanjeWeb({ clienteWebId: c2.cuentaWeb, numero: q1.numero, puntos: 400 }, { claves }),
    );
    const codigo = await codigoDelCorreo(q1);
    await cerrarDb();
    process.env.DATABASE_URL = leerUrlApi();
    try {
      await Promise.allSettled([
        confirmarCanjeWeb({ clienteWebId: c2.cuentaWeb, numero: q1.numero, codigo }, { claves }),
        pedirCanjeWeb({ clienteWebId: c2.cuentaWeb, numero: q2.numero, puntos: 400 }, { claves }),
      ]);
    } finally {
      await cerrarDb();
      process.env.DATABASE_URL = urlApp;
    }
    const reservados = await obtenerDb()
      .select({ id: puntosCanje.id })
      .from(puntosCanje)
      .where(
        and(inArray(puntosCanje.pedidoWebId, [q1.id, q2.id]), eq(puntosCanje.estado, "reservado")),
      );
    expect(reservados.length).toBeLessThanOrEqual(1);
    expect(await disponible(c2)).toBeGreaterThanOrEqual(100);
  });
});

describe("PT-49: pago aprobado de un pedido vencido con canje (PP-11)", () => {
  it("con los puntos aún disponibles se vuelven a reservar y se confirma con el canje", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    await canjear(c, p, 250);
    await vencer(p);
    expect(await canjesDe(p.id)).toEqual([{ estado: "liberado", puntos: 250, monto: "5.00" }]);
    expect(await pagar(p, 10_500, new Date())).toBe("pagado");
    expect(await canjesDe(p.id)).toEqual([{ estado: "aplicado", puntos: 250, monto: "5.00" }]);
    const [pw] = await obtenerDb().select().from(pedidoWeb).where(eq(pedidoWeb.id, p.id));
    const [v] = await obtenerDb()
      .select({ total: venta.total })
      .from(venta)
      .where(eq(venta.id, pw?.ventaId ?? ""));
    expect(v?.total).toBe("105.00");
  });

  it("sin los puntos (los usó en otra compra), el cobro queda «a revisar» sin venta", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    await canjear(c, p, 250);
    await vencer(p);
    await ajustarPuntos(admin, c.id, { puntos: -200, motivo: "Usados en otra compra" });
    expect(await pagar(p, 10_500, new Date())).toBe("a_revisar");
    const [pw] = await obtenerDb().select().from(pedidoWeb).where(eq(pedidoWeb.id, p.id));
    expect(pw?.ventaId).toBeNull();
    expect(await canjesDe(p.id)).toEqual([{ estado: "liberado", puntos: 250, monto: "5.00" }]);
  });

  it("un cobro por el total completo de un pedido vencido cuyo canje se quitó se confirma sin canje", async () => {
    const c = await clienta({ puntos: 300 });
    const p = await pedido(c);
    await canjear(c, p, 250);
    await comoApi(() => quitarCanjeWeb({ clienteWebId: c.cuentaWeb, numero: p.numero }));
    await vencer(p);
    expect(await pagar(p, 11_000, new Date())).toBe("pagado");
    expect(await canjesDe(p.id)).toEqual([{ estado: "liberado", puntos: 250, monto: "5.00" }]);
  });
});
