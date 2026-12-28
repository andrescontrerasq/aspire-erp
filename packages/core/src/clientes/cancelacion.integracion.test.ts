// Derecho de cancelación contra el PostgreSQL local (docs/modulos/clientes.md, sección 14;
// aprobada el 2026-12-16): casos CA de base de datos, C15 y la protección de la migración 0053.
// Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContactoHistorial,
  clienteSolicitudCancelacion,
  clienteVinculoWeb,
  comprobante,
  crmTarea,
  outbox,
  pedidoMensaje,
  puntosCuenta,
  puntosMovimiento,
  registroAuditoria,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { crearTareaManual } from "../crm/servicio-tareas";
import { despacharPedido } from "../pedidos/servicio-despacho";
import { cerrarEventosDePrueba, codigoDe } from "../pruebas/integracion";
import {
  pedidoEsperandoPago,
  pedidoPagado,
  prepararPedidos,
  skuConStock as skuEnCentral,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { ajustarPuntos, inscribirEnPuntos } from "../puntos/servicio";
import { clavesCodigos, descifrarCodigo } from "../tienda/mis-compras";
import { confirmarCodigoWeb, pedirCodigoWeb } from "../tienda/servicio-mis-compras";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  anonimizarCliente,
  avisoSolicitudesCancelacion,
  buscarClientesParaPedidoPorTexto,
  cambiarEstadoCliente,
  crearCliente,
  editarCliente,
  fusionarClientes,
  listarClientes,
  previaCancelacion,
  registrarSolicitudCancelacion,
  solicitudesCancelacionDeCliente,
} from ".";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0053");
const urlApp = process.env.DATABASE_URL;
const db = () => obtenerDb();
const dni = () => String(randomInt(10_000_000, 99_999_999));
const telefono = () => `9${String(randomInt(10_000_000, 99_999_999))}`;
const hoyLima = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
const OK = { confirmacion: "ANONIMIZAR", saldoInformado: false };

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda: string;
let ped: ContextoPedidos;
const cuentasWeb: string[] = [];

beforeAll(async () => {
  const ctx = await prepararPos("it.can");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  tienda = ctx.tienda2;
  ped = await prepararPedidos();
});

afterAll(async () => {
  // Los avisos a la tienda de estas pruebas no salen a ninguna tienda real.
  await cerrarEventosDePrueba(cuentasWeb);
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

async function rosa(datos: { telefono?: string; documento?: string } = {}) {
  const numero = datos.documento ?? dni();
  const tel = datos.telefono ?? telefono();
  const email = `rosa.${randomBytes(4).toString("hex")}@example.com`;
  const nombre = `ROSA CANCELA ${numero}`;
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: numero,
    nombre,
    telefono: tel,
    email,
    direccion: "Jr. Las Flores 123",
    aceptaMarketing: true,
  });
  return { id: c.id, dni: numero, telefono: tel, email, nombre };
}

async function vender(clienteId: string, precio = "50.00") {
  const { token } = await cajaLista();
  const sku = await skuConStock({ precio, stock: 5, costo: "10.000000" });
  return {
    ...(await registrarVenta(vendedora, token, ventaSimple(sku, 1, precio, { clienteId }), null)),
    token,
  };
}

const fila = async (id: string) =>
  (await db().select().from(cliente).where(eq(cliente.id, id)))[0]!;

describe("solicitud (C1 a C3)", () => {
  it("CA-01: el admin registra la solicitud por correo y la ficha cuenta los días", async () => {
    const r = await rosa();
    const hoy = hoyLima();
    const s = await registrarSolicitudCancelacion(admin, {
      clienteId: r.id,
      canal: "correo",
      verificacion: "Respondió desde el correo de la ficha con foto del DNI",
      recibidaEl: hoy,
    });
    expect(s.venceEl > hoy).toBe(true);
    const lista = await solicitudesCancelacionDeCliente(admin, r.id);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ canal: "correo", estado: "pendiente", diasRestantes: 10 });
    const aviso = await avisoSolicitudesCancelacion(admin);
    expect(aviso?.pendientes).toBeGreaterThanOrEqual(1);
    // La auditoría no guarda el texto de verificación.
    const [a] = await db()
      .select({ despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, s.id));
    expect(JSON.stringify(a?.despues)).not.toContain("DNI");
  });

  it("CA-13: una solicitud que pasó el plazo sale vencida y en el aviso en rojo", async () => {
    const r = await rosa();
    await registrarSolicitudCancelacion(admin, {
      clienteId: r.id,
      canal: "tienda",
      verificacion: "Vino a la tienda con su DNI",
      recibidaEl: "2026-11-02",
    });
    const [s] = await solicitudesCancelacionDeCliente(admin, r.id);
    expect(s).toMatchObject({ estado: "vencida", diasRestantes: 0, venceEl: "2026-11-16" });
    const aviso = await avisoSolicitudesCancelacion(admin);
    expect(aviso?.vencidas).toBeGreaterThanOrEqual(1);
    await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    const [atendida] = await solicitudesCancelacionDeCliente(admin, r.id);
    expect(atendida?.estado).toBe("atendida");
  });

  it("CA-02: la encargada no registra ni anonimiza, y no ve el aviso", async () => {
    const r = await rosa();
    expect(await codigoDe(anonimizarCliente(encargada, { clienteId: r.id, ...OK }))).toBe(
      "NO_AUTORIZADO",
    );
    expect(
      await codigoDe(
        registrarSolicitudCancelacion(encargada, {
          clienteId: r.id,
          canal: "tienda",
          verificacion: "Vino con su DNI",
          recibidaEl: hoyLima(),
        }),
      ),
    ).toBe("NO_AUTORIZADO");
    expect(await avisoSolicitudesCancelacion(encargada)).toBeNull();
  });

  it("la solicitud solo se marca atendida: la app no la cambia ni la borra", async () => {
    const r = await rosa();
    const s = await registrarSolicitudCancelacion(admin, {
      clienteId: r.id,
      canal: "chat",
      verificacion: "Mandó foto del DNI por WhatsApp",
      recibidaEl: hoyLima(),
    });
    await expect(
      db()
        .update(clienteSolicitudCancelacion)
        .set({ verificacion: "otra cosa distinta" })
        .where(eq(clienteSolicitudCancelacion.id, s.id)),
    ).rejects.toThrow();
    await expect(
      db().delete(clienteSolicitudCancelacion).where(eq(clienteSolicitudCancelacion.id, s.id)),
    ).rejects.toThrow();
  });
});

describe("bloqueos (C4 a C6)", () => {
  it("CA-03: con un pedido por chat por pagar no se anonimiza", async () => {
    const r = await rosa();
    const sku = await skuEnCentral(ped, { centro: 3, precio: "40.00", costo: "10.000000" });
    await pedidoEsperandoPago(ped, [[sku, 1]], { clienteId: r.id });
    const error = anonimizarCliente(admin, { clienteId: r.id, ...OK });
    await expect(error).rejects.toMatchObject({ codigo: "CLIENTE_CON_PENDIENTES" });
    expect((await previaCancelacion(admin, r.id)).pendientes).toHaveLength(1);
    expect((await fila(r.id)).anonimizadaEn).toBeNull();
  });

  it("CA-04: con S/ 40.00 en una nota vigente pide confirmar que se le informó", async () => {
    const r = await rosa();
    const v = await vender(r.id, "40.00");
    const [linea] = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, v.ventaId));
    await registrarDevolucion(
      encargada,
      v.token,
      {
        ventaId: v.ventaId,
        lineas: [{ ventaLineaId: linea!.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect((await previaCancelacion(admin, r.id)).saldoNotas).toBe("40.00");
    const sinConfirmar = anonimizarCliente(admin, { clienteId: r.id, ...OK });
    await expect(sinConfirmar).rejects.toMatchObject({ codigo: "SALDO_SIN_INFORMAR" });
    await expect(sinConfirmar).rejects.toThrow(/40\.00/);
    await anonimizarCliente(admin, { clienteId: r.id, ...OK, saldoInformado: true });
    expect((await fila(r.id)).anonimizadaEn).not.toBeNull();
  });

  it("CA-14: VARIOS no se anonimiza; la confirmación mal escrita tampoco pasa", async () => {
    expect(
      await codigoDe(anonimizarCliente(admin, { clienteId: ped.clienteVariosId, ...OK })),
    ).toBe("CLIENTE_VARIOS");
    const r = await rosa();
    expect(
      await codigoDe(
        anonimizarCliente(admin, { ...OK, clienteId: r.id, confirmacion: "anonimizar" }),
      ),
    ).toBe("CONFIRMACION_INVALIDA");
  });
});

describe("anonimizar (C7 a C12, C15)", () => {
  it("CA-05 y CA-11: la ficha queda sin datos; ventas, comprobantes y montos no cambian", async () => {
    const r = await rosa();
    const ventas = [];
    for (let i = 0; i < 5; i++) ventas.push(await vender(r.id, `${String(20 + i)}.00`));
    const ids = ventas.map((v) => v.ventaId);
    const montos = async () =>
      db()
        .select({
          total: sql<string>`sum(${ventaLinea.total})::text`,
          costo: sql<string>`sum(${ventaLinea.costoUnitario} * ${ventaLinea.cantidad})::text`,
        })
        .from(ventaLinea)
        .where(inArray(ventaLinea.ventaId, ids));
    const antes = await montos();

    const res = await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    expect(res.fichas).toBe(1);

    const f = await fila(r.id);
    expect(f).toMatchObject({
      nombre: "Cliente anonimizado",
      numeroDocumento: `ANON-${r.id}`,
      telefono: null,
      email: null,
      direccion: null,
      fechaNacimiento: null,
      aceptaMarketing: false,
      consentimientoEn: null,
      activo: false,
      nombreBusqueda: null,
      telefonoNormalizado: null,
      anonimizadaPor: admin.id,
    });
    const deRosa = await db().select({ id: venta.id }).from(venta).where(eq(venta.clienteId, r.id));
    expect(deRosa).toHaveLength(5);
    const comps = await db()
      .select({ numero: comprobante.clienteNumeroDocumento, nombre: comprobante.clienteNombre })
      .from(comprobante)
      .where(inArray(comprobante.ventaId, ids));
    expect(comps).toHaveLength(5);
    for (const c of comps) expect(c).toEqual({ numero: r.dni, nombre: r.nombre });
    expect(await montos()).toEqual(antes);
  });

  it("CA-06: los cambios de teléfono quedan con fecha y quién, sin valores", async () => {
    const r = await rosa();
    for (let i = 0; i < 3; i++) await editarCliente(admin, r.id, { telefono: telefono() });
    await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    const historial = await db()
      .select()
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, r.id));
    const telefonos = historial.filter((h) => h.campo === "telefono");
    expect(telefonos.length).toBeGreaterThanOrEqual(3);
    for (const h of historial) {
      expect(h.valorAnterior).toBeNull();
      expect(h.valorNuevo).toBeNull();
      expect(h.cambiadoEn).toBeInstanceOf(Date);
    }
  });

  it("CA-07: 300 puntos se pierden con un «retiro» y la cuenta queda cerrada", async () => {
    const r = await rosa();
    await inscribirEnPuntos(
      vendedora,
      { clienteId: r.id, aceptaTerminos: true, canal: "tienda" },
      { localId: tienda },
    );
    await ajustarPuntos(admin, r.id, { puntos: 300, motivo: "Saldo de prueba" });
    const res = await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    expect(res.puntosPerdidos).toBe(300);
    const [cuenta] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, r.id));
    expect(cuenta?.retiradoEn).not.toBeNull();
    const [retiro] = await db()
      .select({ puntos: puntosMovimiento.puntos })
      .from(puntosMovimiento)
      .where(and(eq(puntosMovimiento.cuentaId, cuenta!.id), eq(puntosMovimiento.tipo, "retiro")));
    expect(retiro?.puntos).toBe(-300);
  });

  it("CA-08: el vínculo web se cierra y la tienda recibe un aviso sin datos personales", async () => {
    const r = await rosa();
    const cuenta = randomUUID();
    cuentasWeb.push(cuenta);
    const pedido = await conRol(leerUrlApi(), () =>
      pedirCodigoWeb(
        { clienteWebId: cuenta, tipoDocumento: "1", numeroDocumento: r.dni },
        { claves },
      ),
    );
    expect(pedido.tipo).toBe("enviado");
    const [c] = await dueno<{ codigo_cifrado: string }>(sql`
      select c.codigo_cifrado from erp.correo c
      join erp.cliente_codigo_web k on k.id = c.entidad_id
      where c.tipo = 'codigo_verificacion' and k.cliente_web_id = ${cuenta}
      order by c.created_at desc, c.id desc limit 1`);
    expect(
      await conRol(leerUrlApi(), () =>
        confirmarCodigoWeb(
          { clienteWebId: cuenta, codigo: descifrarCodigo(claves, c!.codigo_cifrado) },
          { claves },
        ),
      ),
    ).toBe("vinculado");

    const res = await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    expect(res.eventosTienda).toBe(1);
    const vinculos = await db()
      .select({ hasta: clienteVinculoWeb.desvinculadoEn })
      .from(clienteVinculoWeb)
      .where(eq(clienteVinculoWeb.clienteId, r.id));
    expect(vinculos.every((v) => v.hasta !== null)).toBe(true);
    const [evento] = await db()
      .select({ tipo: outbox.tipo, datos: outbox.datos })
      .from(outbox)
      .where(eq(outbox.entidadId, cuenta))
      .orderBy(desc(outbox.id));
    expect(evento?.tipo).toBe("cliente_anonimizado");
    expect(Object.keys(evento?.datos as object)).toEqual(["anonimizado_en"]);
    // El correo con el código ya no guarda a quién se mandó.
    const correos = await dueno<{ para: string | null }>(sql`
      select para from erp.correo where lower(para) = ${r.email.toLowerCase()}`);
    expect(correos).toHaveLength(0);
  });

  it("CA-09: el pedido por chat entregado queda sin nombre, teléfono ni dirección", async () => {
    const r = await rosa();
    const sku = await skuEnCentral(ped, { centro: 3, precio: "40.00", costo: "10.000000" });
    const { pedidoId } = await pedidoPagado(ped, [[sku, 1]], {
      clienteId: r.id,
      nombre: r.nombre,
      telefono: r.telefono,
    });
    await despacharPedido(ped.operaciones, pedidoId, { courier: "Olva", guia: "OLV-1" }, null);
    const [antes] = await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, pedidoId));
    await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    const [despues] = await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, pedidoId));
    expect(despues).toMatchObject({ nombre: "Cliente anonimizado", telefono: "—", direccion: "—" });
    expect(despues).toMatchObject({
      estado: antes!.estado,
      costoEnvio: antes!.costoEnvio,
      ventaId: antes!.ventaId,
      clienteId: r.id,
    });
  });

  it("CA-10: ya no se encuentra por nombre, documento ni teléfono, y no se edita ni reactiva", async () => {
    const r = await rosa();
    await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    const porNombre = await listarClientes(admin, { nombre: r.nombre });
    expect(porNombre.filas.map((f) => f.id)).not.toContain(r.id);
    const porDocumento = await listarClientes(admin, { documento: r.dni });
    expect(porDocumento.filas.map((f) => f.id)).not.toContain(r.id);
    const porTelefono = await listarClientes(admin, { telefono: r.telefono });
    expect(porTelefono.filas.map((f) => f.id)).not.toContain(r.id);
    const enPedidos = await buscarClientesParaPedidoPorTexto(ped.online, { nombre: r.nombre });
    expect(enPedidos.map((c) => c.id)).not.toContain(r.id);
    expect(await codigoDe(cambiarEstadoCliente(admin, r.id, true))).toBe("CLIENTE_YA_ANONIMIZADO");
    expect(await codigoDe(editarCliente(admin, r.id, { nombre: "Rosa" }))).toBe(
      "CLIENTE_YA_ANONIMIZADO",
    );
    expect(await codigoDe(anonimizarCliente(admin, { clienteId: r.id, ...OK }))).toBe(
      "CLIENTE_YA_ANONIMIZADO",
    );
    // CA-P3: con su DNI se puede crear una ficha nueva.
    const nueva = await rosa({ documento: r.dni });
    expect(nueva.id).not.toBe(r.id);
  });

  it("CA-12 y S29: la auditoría no guarda datos personales; las tareas del CRM quedan sin textos", async () => {
    const r = await rosa();
    await crearTareaManual(admin, {
      clienteId: r.id,
      motivo: `Llamar a Rosa al ${r.telefono}`,
      venceEl: hoyLima(),
    });
    await anonimizarCliente(admin, { clienteId: r.id, ...OK });
    const tareas = await db().select().from(crmTarea).where(eq(crmTarea.clienteId, r.id));
    expect(tareas.length).toBeGreaterThanOrEqual(1);
    for (const t of tareas) {
      expect(t.estado).not.toBe("pendiente");
      expect(JSON.stringify(t)).not.toContain(r.telefono);
    }
    const auditoria = await db()
      .select({ antes: registroAuditoria.antes, despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(
        and(eq(registroAuditoria.entidadId, r.id), eq(registroAuditoria.accion, "anonimizar")),
      );
    expect(auditoria).toHaveLength(1);
    const texto = JSON.stringify(auditoria);
    for (const dato of [r.nombre, r.telefono, r.email, r.dni, "Las Flores"]) {
      expect(texto).not.toContain(dato);
    }
  });

  it("C15: anonimizar la ficha que quedó anonimiza también las fichas que se le unieron", async () => {
    const a = await rosa();
    const b = await rosa();
    const c = await rosa();
    await fusionarClientes(admin, { origenId: b.id, destinoId: a.id, motivo: "Duplicada en caja" });
    await fusionarClientes(admin, { origenId: a.id, destinoId: c.id, motivo: "Duplicada en caja" });
    expect((await previaCancelacion(admin, c.id)).fichasUnidas).toBe(2);
    const res = await anonimizarCliente(admin, { clienteId: c.id, ...OK });
    expect(res.fichas).toBe(3);
    for (const id of [a.id, b.id, c.id]) {
      const f = await fila(id);
      expect(f.nombre).toBe("Cliente anonimizado");
      expect(f.anonimizadaEn).not.toBeNull();
    }
  });
});

describe("protección de la base (0053)", () => {
  it("la app no vacía el historial de contacto ni el pedido por su cuenta", async () => {
    const r = await rosa();
    await editarCliente(admin, r.id, { telefono: telefono() });
    await expect(
      db()
        .update(clienteContactoHistorial)
        .set({ valorAnterior: null, valorNuevo: null })
        .where(eq(clienteContactoHistorial.clienteId, r.id)),
    ).rejects.toThrow();
    await expect(
      db()
        .execute(sql`select set_config('erp.anonimizar_cliente', 'on', true)`)
        .then(() =>
          db()
            .update(clienteContactoHistorial)
            .set({ valorAnterior: null })
            .where(eq(clienteContactoHistorial.clienteId, r.id)),
        ),
    ).rejects.toThrow();
  });

  it("la función no anonimiza VARIOS ni una ficha con pedidos abiertos", async () => {
    await expect(
      db().execute(
        sql`select erp.anonimizar_cliente(${`{${ped.clienteVariosId}}`}::uuid[], ${admin.id}::uuid, now())`,
      ),
    ).rejects.toThrow();
    const r = await rosa();
    const sku = await skuEnCentral(ped, { centro: 3, precio: "40.00", costo: "10.000000" });
    await pedidoEsperandoPago(ped, [[sku, 1]], { clienteId: r.id });
    await expect(
      db().execute(
        sql`select erp.anonimizar_cliente(${`{${r.id}}`}::uuid[], ${admin.id}::uuid, now())`,
      ),
    ).rejects.toThrow();
  });

  it("la API no puede llamar a la función", async () => {
    const r = await rosa();
    await expect(
      conRol(leerUrlApi(), () =>
        db().execute(
          sql`select erp.anonimizar_cliente(${`{${r.id}}`}::uuid[], ${admin.id}::uuid, now())`,
        ),
      ),
    ).rejects.toThrow();
  });
});
