// «Mis compras» contra PostgreSQL (docs/modulos/mis-compras.md, MC-01 a MC-17; migración 0044).
// Los datos se preparan con el rol de la app (fichas, ventas, devolución y anulación con las
// funciones de core) y las llamadas de la tienda corren con el rol `aspire_api`, como `apps/api`:
// solo por las funciones SECURITY DEFINER. El reloj de los códigos (MC-07) se mueve con el dueño
// de la base (`MIGRATION_DATABASE_URL`), porque nadie más puede tocar esa tabla.
// Se corre con `pnpm test:integracion`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContactoHistorial,
  clienteVinculoWeb,
  correo,
  registroAuditoria,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { leerFichaCliente, quitarVinculoWeb } from "../clientes/servicio-ficha";
import { codigoDe } from "../pruebas/integracion";
import { cajaLista, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { anularVenta } from "../ventas/servicio-anulacion";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  clavesCodigos,
  confirmarIntento,
  correoVerificable,
  descifrarCodigo,
  enmascararCorreoWeb,
  type CambioCorreo,
  type CanalOrigenFicha,
} from "./mis-compras";
import { enviarCorreosPendientes } from "./servicio-correo";
import {
  comprasWeb,
  confirmarCodigoWeb,
  desvincularWeb,
  pedirCodigoWeb,
} from "./servicio-mis-compras";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0044");
const urlApp = process.env.DATABASE_URL;

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;

/** El SQLSTATE con que la base rechazó la consulta (undefined si se ejecutó). */
async function sqlstate(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    const causa = (error as { cause?: { code?: string } }).cause ?? (error as { code?: string });
    return causa.code;
  }
}

const dniAlAzar = () => String(randomInt(10_000_000, 99_999_999));

/** Corre `fn` con otra conexión (otro rol) y vuelve a la de la app. */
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

/** Con el dueño de la base (`aspire_migrator`): lo que ningún otro rol puede leer o mover. */
async function dueno<T>(consulta: SQL): Promise<T[]> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Falta MIGRATION_DATABASE_URL (ADR 0017).");
  return conRol(url, async () => [...(await obtenerDb().execute(consulta))] as T[]);
}

async function ficha(datos: {
  canalOrigen: CanalOrigenFicha;
  email: string | null;
  documento?: string;
}): Promise<{ id: string; dni: string }> {
  const dni = datos.documento ?? dniAlAzar();
  const [fila] = await obtenerDb()
    .insert(cliente)
    .values({
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: `IT Mis compras ${dni}`,
      email: datos.email,
      canalOrigen: datos.canalOrigen,
      createdBy: admin.id,
    })
    .returning({ id: cliente.id });
  if (!fila) throw new Error("No se creó la ficha.");
  return { id: fila.id, dni };
}

async function cambioCorreo(clienteId: string, c: Omit<CambioCorreo, "cambiadoEn">) {
  await obtenerDb().update(cliente).set({ email: c.valorNuevo }).where(eq(cliente.id, clienteId));
  await obtenerDb()
    .insert(clienteContactoHistorial)
    .values({
      clienteId,
      campo: "email",
      valorAnterior: c.valorAnterior,
      valorNuevo: c.valorNuevo,
      origen: c.origen,
      cambiadoPor: c.origen === "erp" ? admin.id : null,
    });
}

/** El código del último correo encolado para esa cuenta (lo que leería la clienta). */
async function codigoEnviado(cuenta: string): Promise<{ para: string | null; codigo: string }> {
  const [fila] = await dueno<{ para: string | null; codigo_cifrado: string }>(sql`
    select c.para, c.codigo_cifrado from erp.correo c
    join erp.cliente_codigo_web k on k.id = c.entidad_id
    where c.tipo = 'codigo_verificacion' and k.cliente_web_id = ${cuenta}
    order by c.created_at desc, c.id desc limit 1`);
  if (!fila) throw new Error("No hay correo.");
  return { para: fila.para, codigo: descifrarCodigo(claves, fila.codigo_cifrado) };
}

async function pedir(cuenta: string, dni: string) {
  return comoApi(() =>
    pedirCodigoWeb({ clienteWebId: cuenta, tipoDocumento: "1", numeroDocumento: dni }, { claves }),
  );
}

async function confirmar(cuenta: string, codigo: string) {
  return comoApi(() => confirmarCodigoWeb({ clienteWebId: cuenta, codigo }, { claves }));
}

/** Pide y confirma: la cuenta queda vinculada a la ficha del documento. */
async function vincular(cuenta: string, dni: string) {
  expect((await pedir(cuenta, dni)).tipo).toBe("enviado");
  const { codigo } = await codigoEnviado(cuenta);
  expect(await confirmar(cuenta, codigo)).toBe("vinculado");
}

async function ventaDe(clienteId: string, sku: string, cantidad = 1) {
  const { token } = await cajaLista();
  return {
    token,
    venta: await registrarVenta(
      vendedora,
      token,
      ventaSimple(sku, cantidad, "500.00", { clienteId }),
      null,
    ),
  };
}

beforeAll(async () => {
  ({ admin, encargada1, vendedora } = await prepararPos("it.mc"));
});

afterAll(async () => {
  await cerrarDb();
});

describe("pedir el código (reglas 2 a 5)", () => {
  it("MC-01: ficha creada en caja con ana@x.pe → correo encolado a ella; responde a**@x.pe", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    expect(await pedir(cuenta, f.dni)).toEqual({ tipo: "enviado", correo: "a**@x.pe" });
    const enviado = await codigoEnviado(cuenta);
    expect(enviado.para).toBe("ana@x.pe");
    expect(enviado.codigo).toMatch(/^\d{6}$/);
    // Solo el hash: el código no está en ninguna columna en claro.
    const [guardado] = await dueno<{ codigo_hash: string; correo_enmascarado: string }>(sql`
      select codigo_hash, correo_enmascarado from erp.cliente_codigo_web
      where cliente_web_id = ${cuenta}`);
    expect(guardado?.codigo_hash).not.toContain(enviado.codigo);
    expect(guardado?.correo_enmascarado).toBe("a**@x.pe");
  });

  it("MC-02: el correo se cambió desde la web: el código va al anterior, de origen erp", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    await cambioCorreo(f.id, { origen: "web", valorAnterior: "ana@x.pe", valorNuevo: "otro@y.pe" });
    const cuenta = randomUUID();
    expect(await pedir(cuenta, f.dni)).toEqual({ tipo: "enviado", correo: "a**@x.pe" });
    expect((await codigoEnviado(cuenta)).para).toBe("ana@x.pe");
  });

  it("MC-03 y MC-04: ficha de la web sin cambios del ERP, o documento que no es cliente → sin_correo", async () => {
    // Un correo propio: la tabla es de toda la base y otros archivos encolan a la vez.
    const email = `ana-${randomUUID()}@x.pe`;
    const web = await ficha({ canalOrigen: "web", email });
    const cuentas = [randomUUID(), randomUUID()] as const;
    expect(await pedir(cuentas[0], web.dni)).toEqual({ tipo: "sin_correo" });
    expect(await pedir(cuentas[1], dniAlAzar())).toEqual({ tipo: "sin_correo" });
    const [encolados] = await dueno<{ correos: number; codigos: number }>(sql`
      select
        (select count(*)::int from erp.correo where para = ${email}) as correos,
        (select count(*)::int from erp.cliente_codigo_web
          where cliente_web_id in (${cuentas[0]}, ${cuentas[1]})) as codigos`);
    expect(encolados).toEqual({ correos: 0, codigos: 0 });
  });

  it("MC-09: el 4.º código del mismo documento en una hora es `limite` (también en la base)", async () => {
    const f = await ficha({ canalOrigen: "erp", email: "luz@x.pe" });
    for (let i = 0; i < 3; i++) expect((await pedir(randomUUID(), f.dni)).tipo).toBe("enviado");
    expect(await pedir(randomUUID(), f.dni)).toEqual({ tipo: "limite" });
  });

  it("10 códigos por cuenta por día (regla 5)", async () => {
    const cuenta = randomUUID();
    for (let i = 0; i < 10; i++) {
      const f = await ficha({ canalOrigen: "caja", email: `c${i}@x.pe` });
      expect((await pedir(cuenta, f.dni)).tipo, `código ${i + 1}`).toBe("enviado");
    }
    const otra = await ficha({ canalOrigen: "caja", email: "z@x.pe" });
    expect(await pedir(cuenta, otra.dni)).toEqual({ tipo: "limite" });
  });
});

describe("confirmar el código (reglas 2 y 6)", () => {
  it("MC-05: código correcto → vínculo creado y …/compras responde", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    await vincular(cuenta, f.dni);
    expect(await comoApi(() => comprasWeb(cuenta, null))).toEqual({ compras: [], siguiente: null });
    const [auditado] = await obtenerDb()
      .select({ accion: registroAuditoria.accion, usuarioId: registroAuditoria.usuarioId })
      .from(registroAuditoria)
      .innerJoin(clienteVinculoWeb, eq(clienteVinculoWeb.id, registroAuditoria.entidadId))
      .where(
        and(
          eq(registroAuditoria.entidad, "cliente_vinculo_web"),
          eq(clienteVinculoWeb.clienteId, f.id),
        ),
      );
    expect(auditado).toEqual({ accion: "crear", usuarioId: null });
  });

  it("MC-06: 5 códigos incorrectos anulan el código; el correcto ya no sirve", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    await pedir(cuenta, f.dni);
    const { codigo } = await codigoEnviado(cuenta);
    const malo = codigo === "000000" ? "000001" : "000000";
    const resultados = [];
    for (let i = 0; i < 5; i++) resultados.push(await confirmar(cuenta, malo));
    expect(resultados).toEqual(["incorrecto", "incorrecto", "incorrecto", "incorrecto", "agotado"]);
    expect(await confirmar(cuenta, codigo)).toBe("agotado");
  });

  it("MC-07: un código de hace 11 minutos → vencido", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    await pedir(cuenta, f.dni);
    const { codigo } = await codigoEnviado(cuenta);
    await dueno(sql`update erp.cliente_codigo_web
      set created_at = created_at - interval '11 minutes', vence_en = vence_en - interval '11 minutes'
      where cliente_web_id = ${cuenta}`);
    expect(await confirmar(cuenta, codigo)).toBe("vencido");
  });

  it("MC-08: un código ya usado → usado", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    await vincular(cuenta, f.dni);
    const { codigo } = await codigoEnviado(cuenta);
    expect(await confirmar(cuenta, codigo)).toBe("usado");
  });

  it("un código nuevo anula el anterior de la cuenta; sin código, sin_codigo", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    expect(await confirmar(cuenta, "123456")).toBe("sin_codigo");
    await pedir(cuenta, f.dni);
    const primero = (await codigoEnviado(cuenta)).codigo;
    await pedir(cuenta, f.dni);
    const segundo = (await codigoEnviado(cuenta)).codigo;
    if (primero !== segundo) expect(await confirmar(cuenta, primero)).toBe("incorrecto");
    expect(await confirmar(cuenta, segundo)).toBe("vinculado");
  });

  it("MC-10: la cuenta B verifica la ficha de A → el vínculo pasa a B; A recibe 404", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "mama@x.pe" });
    const a = randomUUID();
    const b = randomUUID();
    await vincular(a, f.dni);
    await vincular(b, f.dni);
    expect(await comoApi(() => comprasWeb(a, null))).toBeNull();
    expect(await comoApi(() => comprasWeb(b, null))).not.toBeNull();
    const vivos = await obtenerDb()
      .select({ cuenta: clienteVinculoWeb.clienteWebId })
      .from(clienteVinculoWeb)
      .where(and(eq(clienteVinculoWeb.clienteId, f.id), isNull(clienteVinculoWeb.desvinculadoEn)));
    expect(vivos).toEqual([{ cuenta: b }]);
  });

  it("una cuenta, una ficha: si verifica otra ficha, deja de ver la primera", async () => {
    const f1 = await ficha({ canalOrigen: "caja", email: "uno@x.pe" });
    const f2 = await ficha({ canalOrigen: "caja", email: "dos@x.pe" });
    const cuenta = randomUUID();
    await vincular(cuenta, f1.dni);
    await vincular(cuenta, f2.dni);
    const vivos = await obtenerDb()
      .select({ clienteId: clienteVinculoWeb.clienteId })
      .from(clienteVinculoWeb)
      .where(
        and(eq(clienteVinculoWeb.clienteWebId, cuenta), isNull(clienteVinculoWeb.desvinculadoEn)),
      );
    expect(vivos).toEqual([{ clienteId: f2.id }]);
  });
});

describe("las compras (regla 7)", () => {
  it("MC-11: una cuenta sin vínculo → nulo (404)", async () => {
    expect(await comoApi(() => comprasWeb(randomUUID(), null))).toBeNull();
  });

  it("MC-12, MC-13 y MC-15: solo las ventas de su ficha, con sus líneas, la nota parcial y la anulada", async () => {
    const f1 = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const f2 = await ficha({ canalOrigen: "caja", email: "otra@x.pe" });
    const zapatilla = await skuConStock({ precio: "289.90", stock: 10, costo: "120.000000" });
    const medias = await skuConStock({ precio: "24.90", stock: 10, costo: "8.000000" });

    // MC-13: 2 líneas y una nota de crédito parcial.
    const { token } = await cajaLista();
    const venta = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(zapatilla, 1, "500.00", { clienteId: f1.id }),
        lineas: [
          { skuId: zapatilla, cantidad: 1 },
          { skuId: medias, cantidad: 2 },
        ],
      },
      null,
    );
    const lineas = await obtenerDb()
      .select({ id: ventaLinea.id, skuId: ventaLinea.skuId })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, venta.ventaId));
    const lineaMedias = lineas.find((l) => l.skuId === medias);
    if (!lineaMedias) throw new Error("Sin la línea de medias.");
    await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: lineaMedias.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    // MC-15: otra venta de la misma ficha, anulada.
    const otra = await ventaDe(f1.id, zapatilla);
    await anularVenta(
      vendedora,
      otra.token,
      {
        ventaId: otra.venta.ventaId,
        aprobadorId: encargada1.id,
        motivo: "Se cobró otro modelo",
        pin: PIN,
      },
      null,
    );
    // MC-12: la ficha 2 también compra.
    await ventaDe(f2.id, zapatilla);

    const cuenta = randomUUID();
    await vincular(cuenta, f1.dni);
    const pagina = await comoApi(() => comprasWeb(cuenta, null));
    expect(pagina?.siguiente).toBeNull();
    expect(pagina?.compras).toHaveLength(2);
    const [anulada, conNota] = pagina?.compras ?? [];
    expect(anulada?.estado).toBe("anulado");
    expect(conNota).toMatchObject({
      canal: "tienda",
      estado: "emitido",
      total: "339.70",
      pedido: null,
      comprobante: { tipo: "boleta" },
    });
    // El orden de las líneas es el de su registro (puede no ser el del carrito).
    expect(conNota?.lineas.map((l) => [l.cantidad, l.precio_unitario, l.total]).sort()).toEqual([
      [1, "289.90", "289.90"],
      [2, "24.90", "49.80"],
    ]);
    expect(conNota?.notas_credito).toHaveLength(1);
    expect(conNota?.notas_credito[0]).toMatchObject({ monto: "24.90" });
    expect(conNota?.notas_credito[0]?.numero).toMatch(/^B[A-Z0-9]{3}-\d{8}$/);
    expect(conNota?.notas_credito[0]?.lineas).toEqual([
      expect.objectContaining({ cantidad: 1, total: "24.90" }),
    ]);
    // MC-14 en la respuesta real: sin claves de costo, almacén ni vendedora.
    expect(JSON.stringify(pagina)).not.toMatch(/costo|margen|almacen|proveedor|vendedor/i);
  });

  it("de 20 en 20, de la más reciente a la más antigua, con cursor", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "muchas@x.pe" });
    const sku = await skuConStock({ precio: "10.00", stock: 30, costo: "2.000000" });
    const { token } = await cajaLista();
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const v = await registrarVenta(
        vendedora,
        token,
        ventaSimple(sku, 1, "10.00", { clienteId: f.id }),
        null,
      );
      ids.push(v.ventaId);
    }
    const cuenta = randomUUID();
    await vincular(cuenta, f.dni);
    const p1 = await comoApi(() => comprasWeb(cuenta, null));
    expect(p1?.compras).toHaveLength(20);
    expect(p1?.siguiente).not.toBeNull();
    const { leerCursorCompras } = await import("./mis-compras");
    const p2 = await comoApi(() => comprasWeb(cuenta, leerCursorCompras(p1?.siguiente ?? "")));
    expect(p2?.compras).toHaveLength(1);
    expect(p2?.siguiente).toBeNull();
    const fechas = [...(p1?.compras ?? []), ...(p2?.compras ?? [])].map((c) => c.fecha);
    expect(fechas).toEqual([...fechas].sort().reverse());
  });
});

describe("desvincular (regla 9)", () => {
  it("la cuenta se desvincula y deja de ver; queda en la auditoría", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    await vincular(cuenta, f.dni);
    expect(await comoApi(() => desvincularWeb(cuenta))).toBe(true);
    expect(await comoApi(() => desvincularWeb(cuenta))).toBe(false);
    expect(await comoApi(() => comprasWeb(cuenta, null))).toBeNull();
  });

  it("en el ERP: la ficha muestra el vínculo a quien ve el contacto y solo admin lo quita", async () => {
    const f = await ficha({ canalOrigen: "caja", email: "ana@x.pe" });
    const cuenta = randomUUID();
    await vincular(cuenta, f.dni);
    const vista = await leerFichaCliente(admin, f.id);
    expect(vista.contacto?.vinculoWeb?.desde).toBeInstanceOf(Date);
    expect(await codigoDe(quitarVinculoWeb(encargada1, f.id))).toBe("NO_AUTORIZADO");
    expect(await quitarVinculoWeb(admin, f.id, null)).toBe(true);
    expect((await leerFichaCliente(admin, f.id)).contacto?.vinculoWeb).toBeNull();
    expect(await comoApi(() => comprasWeb(cuenta, null))).toBeNull();
    const auditoria = await obtenerDb()
      .select({ usuarioId: registroAuditoria.usuarioId, accion: registroAuditoria.accion })
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "cliente_vinculo_web"),
          eq(registroAuditoria.usuarioId, admin.id),
        ),
      );
    expect(auditoria).toContainEqual({ usuarioId: admin.id, accion: "desactivar" });
  });
});

describe("el correo del código (sección 4)", () => {
  it("el worker lo manda con el código descifrado y borra el cifrado; uno vencido no sale", async () => {
    const marca = randomUUID().slice(0, 8);
    const para = `envio.${marca}@x.pe`;
    const paraVencido = `vence.${marca}@x.pe`;
    const f = await ficha({ canalOrigen: "caja", email: para });
    const vence = await ficha({ canalOrigen: "caja", email: paraVencido });
    // El worker corre con un reloj del 2001 y estos dos correos se mueven a esa hora: así toma solo
    // estos dos y no los de otras pruebas que corren a la vez (pago-web también vacía la cola).
    const t = new Date("2001-01-01T00:00:00Z");
    await pedir(randomUUID(), vence.dni);
    const [delVencido] = await dueno<{ id: string; codigo: string }>(sql`
      select c.id, c.entidad_id as codigo from erp.correo c
      join erp.cliente_codigo_web k on k.id = c.entidad_id
      where c.tipo = 'codigo_verificacion' and k.cliente_id = ${vence.id}`);
    // Vencido a la hora del worker: pedido 11 minutos antes, venció hace 1.
    await dueno(sql`update erp.cliente_codigo_web
      set created_at = ${t.toISOString()}::timestamptz - interval '11 minutes',
        vence_en = ${t.toISOString()}::timestamptz - interval '1 minute'
      where id = ${delVencido?.codigo ?? ""}`);
    const cuenta = randomUUID();
    await pedir(cuenta, f.dni);
    const { codigo } = await codigoEnviado(cuenta);
    const [delVigente] = await dueno<{ id: string }>(sql`
      select c.id from erp.correo c
      join erp.cliente_codigo_web k on k.id = c.entidad_id
      where c.tipo = 'codigo_verificacion' and k.cliente_id = ${f.id}`);
    const ids = [delVencido?.id ?? "", delVigente?.id ?? ""];
    await dueno(sql`update erp.correo set proximo_intento_en = ${t.toISOString()}::timestamptz - interval '1 minute'
      where id in (${ids[0]}::uuid, ${ids[1]}::uuid)`);

    const enviados: { para: string; texto: string }[] = [];
    const registro: string[] = [];
    await enviarCorreosPendientes(
      {
        enviar: (c) => {
          enviados.push({ para: c.para, texto: c.texto });
          return Promise.resolve({ proveedorId: "prov-1" });
        },
      },
      { ahora: t, clavesCodigos: claves, registro: (l) => registro.push(l), limite: 20 },
    );
    expect(enviados.map((e) => e.para)).toEqual([para]);
    expect(enviados[0]?.texto).toContain(codigo);
    const filas = await obtenerDb()
      .select({ id: correo.id, estado: correo.estado, cifrado: correo.codigoCifrado })
      .from(correo)
      .where(inArray(correo.id, ids));
    expect(filas.find((x) => x.id === delVigente?.id)).toEqual({
      id: delVigente?.id,
      estado: "enviado",
      cifrado: null,
    });
    expect(filas.find((x) => x.id === delVencido?.id)).toMatchObject({
      estado: "fallido",
      cifrado: null,
    });
    // MC-16 en el worker: el registro no lleva el correo ni el código.
    expect(registro.join("\n")).not.toMatch(new RegExp(`${marca}|${codigo}`));
  });
});

describe("la base y core dicen lo mismo (espejos de la 0044)", () => {
  it("correo verificable y enmascarado: los casos MC-01 a MC-03 y sus variantes", async () => {
    const casos: {
      canal: CanalOrigenFicha;
      email: string | null;
      cambios: Omit<CambioCorreo, "cambiadoEn">[];
    }[] = [
      { canal: "caja", email: "ana@x.pe", cambios: [] },
      {
        canal: "caja",
        email: "ana@x.pe",
        cambios: [{ origen: "web", valorAnterior: "ana@x.pe", valorNuevo: "otro@y.pe" }],
      },
      { canal: "web", email: "ana@x.pe", cambios: [] },
      {
        canal: "web",
        email: "a@x.pe",
        cambios: [{ origen: "erp", valorAnterior: "a@x.pe", valorNuevo: "real@x.pe" }],
      },
      {
        canal: "caja",
        email: null,
        cambios: [{ origen: "web", valorAnterior: null, valorNuevo: "w@x.pe" }],
      },
      { canal: "sin_dato", email: "viejo@x.pe", cambios: [] },
      {
        canal: "erp",
        email: "b@x.pe",
        cambios: [{ origen: "erp", valorAnterior: "b@x.pe", valorNuevo: null }],
      },
    ];
    for (const caso of casos) {
      const f = await ficha({ canalOrigen: caso.canal, email: caso.email });
      const conFecha: CambioCorreo[] = [];
      for (const c of caso.cambios) {
        await cambioCorreo(f.id, c);
        conFecha.push({ ...c, cambiadoEn: new Date(Date.now() + conFecha.length) });
      }
      const [actual] = await obtenerDb()
        .select({ email: cliente.email })
        .from(cliente)
        .where(eq(cliente.id, f.id));
      const esperado = correoVerificable(
        { canalOrigen: caso.canal, email: actual?.email ?? null },
        conFecha,
      );
      const [base] = await dueno<{ correo: string | null; mascara: string | null }>(sql`
        select erp.cliente_correo_verificable(${f.id}) as correo,
          erp.enmascarar_correo(erp.cliente_correo_verificable(${f.id})) as mascara`);
      expect(base?.correo, JSON.stringify(caso)).toBe(esperado);
      expect(base?.mascara).toBe(esperado === null ? null : enmascararCorreoWeb(esperado));
    }
  });

  it("confirmar: el orden de los rechazos de la base es el de confirmarIntento", () => {
    // Usado, agotado y vencido a la vez: gana `usado`, como en la función de la 0044.
    const ahora = new Date();
    expect(
      confirmarIntento(
        { venceEn: new Date(ahora.getTime() - 1), intentos: 5, usadoEn: ahora },
        true,
        ahora,
      ).resultado,
    ).toBe("usado");
    expect(
      confirmarIntento(
        { venceEn: new Date(ahora.getTime() - 1), intentos: 5, usadoEn: null },
        true,
        ahora,
      ).resultado,
    ).toBe("agotado");
  });
});

describe("MC-17: aspire_api no lee ventas ni clientes directo", () => {
  it("rechaza leer venta, cliente, el código y el vínculo; solo por las funciones", async () => {
    await comoApi(async () => {
      for (const tabla of [
        "erp.venta",
        "erp.venta_linea",
        "erp.cliente",
        "erp.cliente_codigo_web",
        "erp.cliente_vinculo_web",
        "erp.correo",
      ]) {
        expect(await sqlstate(obtenerDb().execute(`select 1 from ${tabla} limit 1`)), tabla).toBe(
          "42501",
        );
      }
      expect(
        await sqlstate(
          obtenerDb().execute(
            "select erp.cliente_correo_verificable('00000000-0000-0000-0000-000000000000')",
          ),
        ),
      ).toBe("42501");
    });
  });
});
