// Programa de puntos contra el PostgreSQL local (docs/modulos/puntos.md, migración 0047): PT-20 a
// PT-24, PT-31, PT-33, PT-34, PT-36 a PT-38 y PP-2. Ganar y canjear dentro de la venta van con la
// entrega 7.1c-2. Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import {
  correo,
  crmCampana,
  puntosCanje,
  puntosCuenta,
  puntosMovimiento,
  puntosParametro,
  registroAuditoria,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { crearCliente } from "../clientes/servicio-ficha";
import { codigoDe, dniLibre } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { clavesCodigos, hashCodigo } from "../tienda/mis-compras";
import { enviarCorreosPendientes } from "../tienda/servicio-correo";
import { registrarVenta } from "../ventas/servicio-venta";
import { armarCorreoPuntos } from "./correo";
import { PARAMETROS_PUNTOS_POR_DEFECTO } from "./reglas";
import {
  abonarRegaloDeCampana,
  ajustarPuntos,
  confirmarCodigoCanje,
  guardarParametrosPuntos,
  inscribirEnPuntos,
  leerParametrosPuntos,
  leerPuntosCliente,
  liberarCanje,
  parametrosPuntosEn,
  pedirCodigoCanje,
  retirarDePuntos,
  vencerPuntos,
} from "./servicio";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0047");
const DIA_MS = 24 * 60 * 60 * 1000;
const db = () => obtenerDb();

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda: string;

beforeAll(async () => {
  const ctx = await prepararPos("it.puntos");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  tienda = ctx.tienda2;
});

/** Cliente con DNI (y correo, si se pide) inscrito en la tienda, con `saldo` puntos de ajuste. */
async function clienteConPuntos(saldo: number, conCorreo = true) {
  const email = conCorreo ? `puntos.${randomBytes(4).toString("hex")}@example.com` : null;
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: await dniLibre(),
    nombre: "ROSA PRUEBA PUNTOS",
    telefono: null,
    email,
    direccion: null,
    aceptaMarketing: false,
  });
  await inscribirEnPuntos(
    vendedora,
    { clienteId: c.id, aceptaTerminos: true, canal: "tienda" },
    { localId: tienda },
  );
  if (saldo !== 0) await ajustarPuntos(admin, c.id, { puntos: saldo, motivo: "Saldo de prueba" });
  return { id: c.id, email };
}

/** Manda los correos pendientes de `para` y devuelve el código que llegó. */
async function codigoQueLlego(para: string): Promise<string> {
  const enviados: { para: string; texto: string }[] = [];
  // Solo los suyos: la cola es de toda la base, y al enviar un código se borra su texto cifrado, que
  // otras pruebas que corren a la vez todavía tienen que leer.
  const suyos = await db()
    .select({ id: correo.id })
    .from(correo)
    .where(and(eq(correo.para, para), eq(correo.estado, "pendiente")));
  await enviarCorreosPendientes(
    {
      enviar: (c) => {
        enviados.push({ para: c.para, texto: c.texto });
        return Promise.resolve({ proveedorId: `prov-${randomBytes(3).toString("hex")}` });
      },
    },
    { clavesCodigos: claves, soloCorreos: suyos.map((c) => c.id) },
  );
  const mio = enviados.filter((e) => e.para === para).at(-1);
  const codigo = /\b(\d{6})\b/.exec(mio?.texto ?? "")?.[1];
  if (!codigo) throw new Error("No llegó el código.");
  return codigo;
}

const caja = { tipo: "caja" } as const;
const enTienda = () => ({ localId: tienda });

describe("inscribir (reglas 1 a 3; PT-37, PT-38 y PP-2)", () => {
  it("inscribe con DNI y términos, encola los términos y deja la auditoría", async () => {
    const c = await clienteConPuntos(0);
    const p = await leerPuntosCliente(vendedora, c.id, enTienda());
    expect(p.estado).toBe("inscrito");
    expect(p.saldo.saldo).toBe(0);
    const [cuenta] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, c.id));
    const [terminos] = await db()
      .select({ tipo: correo.tipo })
      .from(correo)
      .where(and(eq(correo.entidad, "puntos_cuenta"), eq(correo.entidadId, cuenta?.id ?? "")));
    expect(terminos?.tipo).toBe("terminos_puntos");
    expect(
      await codigoDe(
        inscribirEnPuntos(
          vendedora,
          { clienteId: c.id, aceptaTerminos: true, canal: "tienda" },
          enTienda(),
        ),
      ),
    ).toBe("PUNTOS_YA_INSCRITO");
  });

  it("PT-37: con pasaporte se rechaza; PT-38: sin términos se rechaza", async () => {
    const pasaporte = await crearCliente(admin, {
      tipoDocumento: "7",
      numeroDocumento: `P${await dniLibre()}`,
      nombre: "TURISTA PRUEBA PUNTOS",
      telefono: null,
      email: null,
      direccion: null,
      aceptaMarketing: false,
    });
    expect(
      await codigoDe(
        inscribirEnPuntos(
          vendedora,
          { clienteId: pasaporte.id, aceptaTerminos: true, canal: "tienda" },
          enTienda(),
        ),
      ),
    ).toBe("PUNTOS_DOCUMENTO");
    const conDni = await crearCliente(admin, {
      tipoDocumento: "1",
      numeroDocumento: await dniLibre(),
      nombre: "SIN TERMINOS PRUEBA",
      telefono: null,
      email: null,
      direccion: null,
      aceptaMarketing: false,
    });
    expect(
      await codigoDe(
        inscribirEnPuntos(
          vendedora,
          { clienteId: conDni.id, aceptaTerminos: false, canal: "tienda" },
          enTienda(),
        ),
      ),
    ).toBe("PUNTOS_TERMINOS");
  });

  it("PP-2: al retirarse pierde el saldo positivo; al volver sigue la misma cuenta en cero", async () => {
    const c = await clienteConPuntos(300);
    expect(await retirarDePuntos(encargada, c.id, enTienda())).toEqual({ puntosPerdidos: 300 });
    const retirado = await leerPuntosCliente(admin, c.id);
    expect(retirado.estado).toBe("retirado");
    expect(retirado.saldo.saldo).toBe(0);
    const { cuentaId } = await inscribirEnPuntos(
      vendedora,
      { clienteId: c.id, aceptaTerminos: true, canal: "tienda" },
      enTienda(),
    );
    const [cuenta] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, c.id));
    expect(cuenta?.id).toBe(cuentaId);
    expect((await leerPuntosCliente(admin, c.id)).estado).toBe("inscrito");
  });

  it("la vendedora no inscribe en una tienda que no es suya", async () => {
    const c = await crearCliente(admin, {
      tipoDocumento: "1",
      numeroDocumento: await dniLibre(),
      nombre: "OTRA TIENDA PRUEBA",
      telefono: null,
      email: null,
      direccion: null,
      aceptaMarketing: false,
    });
    expect(
      await codigoDe(
        inscribirEnPuntos(vendedora, { clienteId: c.id, aceptaTerminos: true, canal: "tienda" }),
      ),
    ).toBe("NO_AUTORIZADO");
  });
});

describe("ajuste (regla 27; PT-36)", () => {
  it("admin con motivo sí y queda en la auditoría; sin motivo no; la encargada no", async () => {
    const c = await clienteConPuntos(0);
    await ajustarPuntos(admin, c.id, { puntos: 500, motivo: "Reclamo atendido" });
    expect((await leerPuntosCliente(admin, c.id)).saldo.disponible).toBe(500);
    const [cuenta] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, c.id));
    const [aud] = await db()
      .select({ despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "puntos_cuenta"),
          eq(registroAuditoria.entidadId, cuenta?.id ?? ""),
        ),
      )
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    expect(aud?.despues).toMatchObject({ ajuste: 500, motivo: "Reclamo atendido" });
    expect(await codigoDe(ajustarPuntos(admin, c.id, { puntos: 500, motivo: " " }))).toBe(
      "PUNTOS_AJUSTE_MOTIVO",
    );
    expect(await codigoDe(ajustarPuntos(encargada, c.id, { puntos: 500, motivo: "x" }))).toBe(
      "NO_AUTORIZADO",
    );
  });

  it("los movimientos no se editan ni se borran", async () => {
    const c = await clienteConPuntos(100);
    const [cuenta] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, c.id));
    await expect(
      db()
        .update(puntosMovimiento)
        .set({ puntos: 999 })
        .where(eq(puntosMovimiento.cuentaId, cuenta?.id ?? "")),
    ).rejects.toThrow();
    await expect(
      db()
        .delete(puntosMovimiento)
        .where(eq(puntosMovimiento.cuentaId, cuenta?.id ?? "")),
    ).rejects.toThrow();
  });
});

describe("código y reserva (reglas 17 y 18)", () => {
  it("pide el código, llega al correo enmascarado y al confirmarlo reserva", async () => {
    const c = await clienteConPuntos(500);
    const pedido = await pedirCodigoCanje(
      vendedora,
      { clienteId: c.id, puntos: 250, productos: ["100.00"], destino: caja },
      enTienda(),
      { claves },
    );
    expect(pedido.monto).toBe("5.00");
    expect(pedido.correo).toMatch(/^p\*+@example\.com$/);
    const [fila] = await db()
      .select({ hash: puntosCanje.codigoHash })
      .from(puntosCanje)
      .where(eq(puntosCanje.id, pedido.canjeId));
    const codigo = await codigoQueLlego(c.email ?? "");
    expect(fila?.hash).not.toContain(codigo);
    expect(
      await confirmarCodigoCanje(vendedora, { canjeId: pedido.canjeId, codigo }, enTienda(), {
        claves,
      }),
    ).toEqual({ puntos: 250, monto: "5.00" });
    const s = (await leerPuntosCliente(vendedora, c.id, enTienda())).saldo;
    expect(s).toMatchObject({ saldo: 500, reservado: 250, disponible: 250 });
  });

  it("PT-21: con 400 reservados, un canje de 200 en caja se rechaza; al liberar la reserva vuelve a estar", async () => {
    const c = await clienteConPuntos(500);
    // 400 puntos reservados (en la 7.1c-2, para un pedido web).
    const reservado = await pedirCodigoCanje(
      vendedora,
      { clienteId: c.id, puntos: 400, productos: ["2000.00"], destino: caja },
      enTienda(),
      { claves },
    );
    const codigo = await codigoQueLlego(c.email ?? "");
    await confirmarCodigoCanje(vendedora, { canjeId: reservado.canjeId, codigo }, enTienda(), {
      claves,
    });
    expect(
      await codigoDe(
        pedirCodigoCanje(
          vendedora,
          { clienteId: c.id, puntos: 200, productos: ["2000.00"], destino: caja },
          enTienda(),
          { claves },
        ),
      ),
    ).toBe("PUNTOS_SALDO_INSUFICIENTE");
    // Liberar la reserva (lo que hará el vencimiento del pedido en la 7.1c-2) la devuelve.
    await liberarCanje(vendedora, reservado.canjeId, enTienda());
    expect((await leerPuntosCliente(admin, c.id)).saldo.disponible).toBe(500);
  });

  it("PT-23: 5 códigos incorrectos bloquean el canje; uno vencido o ya usado se rechaza", async () => {
    const c = await clienteConPuntos(500);
    const t0 = new Date();
    const pedido = await pedirCodigoCanje(
      vendedora,
      { clienteId: c.id, puntos: 100, productos: ["100.00"], destino: caja },
      enTienda(),
      { claves, ahora: t0 },
    );
    const codigo = await codigoQueLlego(c.email ?? "");
    const otro = codigo === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect(
        await codigoDe(
          confirmarCodigoCanje(vendedora, { canjeId: pedido.canjeId, codigo: otro }, enTienda(), {
            claves,
          }),
        ),
      ).toBe("PUNTOS_CODIGO_INCORRECTO");
    }
    expect(
      await codigoDe(
        confirmarCodigoCanje(vendedora, { canjeId: pedido.canjeId, codigo }, enTienda(), {
          claves,
        }),
      ),
    ).toBe("PUNTOS_CODIGO_BLOQUEADO");

    const vencido = await pedirCodigoCanje(
      vendedora,
      { clienteId: c.id, puntos: 100, productos: ["100.00"], destino: caja },
      enTienda(),
      { claves },
    );
    const codigoVencido = await codigoQueLlego(c.email ?? "");
    expect(
      await codigoDe(
        confirmarCodigoCanje(
          vendedora,
          { canjeId: vencido.canjeId, codigo: codigoVencido },
          enTienda(),
          { claves, ahora: new Date(Date.now() + 11 * 60 * 1000) },
        ),
      ),
    ).toBe("PUNTOS_CODIGO_VENCIDO");
    await confirmarCodigoCanje(
      vendedora,
      { canjeId: vencido.canjeId, codigo: codigoVencido },
      enTienda(),
      { claves },
    );
    expect(
      await codigoDe(
        confirmarCodigoCanje(
          vendedora,
          { canjeId: vencido.canjeId, codigo: codigoVencido },
          enTienda(),
          { claves },
        ),
      ),
    ).toBe("PUNTOS_CODIGO_USADO");
  });

  it("PT-24: sin correo verificable no se pide código", async () => {
    const c = await clienteConPuntos(500, false);
    expect(
      await codigoDe(
        pedirCodigoCanje(
          vendedora,
          { clienteId: c.id, puntos: 100, productos: ["100.00"], destino: caja },
          enTienda(),
          { claves },
        ),
      ),
    ).toBe("PUNTOS_SIN_CORREO");
  });

  it("PT-20: dos canjes de 400 sobre 500 confirmados a la vez: uno se reserva y el otro no", async () => {
    const c = await clienteConPuntos(500);
    const primero = await pedirCodigoCanje(
      vendedora,
      { clienteId: c.id, puntos: 400, productos: ["2000.00"], destino: caja },
      enTienda(),
      { claves },
    );
    const codigo = await codigoQueLlego(c.email ?? "");
    // Otro canje de 400 con su código (como si lo hubiera pedido otra caja), sin liberar el primero.
    const [cuenta] = await db()
      .select({ id: puntosCuenta.id })
      .from(puntosCuenta)
      .where(eq(puntosCuenta.clienteId, c.id));
    const segundoId = randomUUID();
    await db()
      .insert(puntosCanje)
      .values({
        id: segundoId,
        cuentaId: cuenta?.id ?? "",
        puntos: 400,
        monto: "8.00",
        codigoHash: hashCodigo(claves, `puntos:${segundoId}`, "123456"),
        venceCodigoEn: new Date(Date.now() + 600_000),
      });
    const resultados = await Promise.allSettled([
      confirmarCodigoCanje(vendedora, { canjeId: primero.canjeId, codigo }, enTienda(), { claves }),
      confirmarCodigoCanje(vendedora, { canjeId: segundoId, codigo: "123456" }, enTienda(), {
        claves,
      }),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === "rejected");
    expect((rechazo?.reason as { codigo?: string } | undefined)?.codigo).toBe(
      "PUNTOS_SALDO_INSUFICIENTE",
    );
    expect((await leerPuntosCliente(admin, c.id)).saldo).toMatchObject({
      reservado: 400,
      disponible: 100,
    });
  });
});

describe("parámetros (regla 26; PT-35 y PP-5)", () => {
  it("guardar cierra el vigente y deja historial; uno inválido se rechaza", async () => {
    const antes = await leerParametrosPuntos(admin);
    await guardarParametrosPuntos(admin, { ...PARAMETROS_PUNTOS_POR_DEFECTO });
    const despues = await leerParametrosPuntos(admin);
    expect(despues.historial.length).toBe(Math.min(20, antes.historial.length + 1));
    expect(despues.vigentes).toEqual(PARAMETROS_PUNTOS_POR_DEFECTO);
    expect(
      await codigoDe(
        guardarParametrosPuntos(admin, { ...PARAMETROS_PUNTOS_POR_DEFECTO, valorPunto: "0.03" }),
      ),
    ).toBe("PUNTOS_PARAMETROS_INVALIDOS");
    expect(
      await codigoDe(guardarParametrosPuntos(encargada, { ...PARAMETROS_PUNTOS_POR_DEFECTO })),
    ).toBe("NO_AUTORIZADO");
    // Un parámetro cerrado no se toca.
    await expect(
      db()
        .update(puntosParametro)
        .set({ topePorcentaje: 50 })
        .where(sql`${puntosParametro.vigenteHasta} is not null`),
    ).rejects.toThrow();
    expect((await parametrosPuntosEn(db())).valorPunto).toBe("0.02");
  });
});

describe("vencer y avisar (reglas 23 a 25; PT-31, PT-33 y PT-34)", () => {
  it("a los 335 días avisa una vez; pasado el día 365 vence todo con la fecha que tocaba", async () => {
    const c = await clienteConPuntos(800);
    const testigo = await clienteConPuntos(500);
    const [cuenta] = await db().select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, c.id));
    if (!cuenta) throw new Error("Sin cuenta.");
    const desde = cuenta.inscritoEn.getTime();
    // Con fecha futura la tarea vencería también las cuentas de los archivos que corren a la vez.
    const vencer = (ahora: Date) => vencerPuntos(ahora, { soloCuentas: [cuenta.id] });

    await vencer(new Date(desde + 335 * DIA_MS + 3 * 60 * 60 * 1000));
    const avisos = () =>
      db()
        .select({ id: correo.id })
        .from(correo)
        .where(and(eq(correo.entidadId, cuenta.id), eq(correo.tipo, "aviso_vencimiento_puntos")));
    expect(await avisos()).toHaveLength(1);
    await vencer(new Date(desde + 336 * DIA_MS + 3 * 60 * 60 * 1000));
    expect(await avisos()).toHaveLength(1);

    // La tarea no corrió el día que tocaba y corre al siguiente (PT-34).
    await vencer(new Date(desde + 368 * DIA_MS));
    const [vence] = await db()
      .select()
      .from(puntosMovimiento)
      .where(and(eq(puntosMovimiento.cuentaId, cuenta.id), eq(puntosMovimiento.tipo, "vence")));
    expect(vence?.puntos).toBe(-800);
    expect(vence?.createdAt.getTime()).toBeLessThan(desde + 368 * DIA_MS);
    expect(vence?.createdAt.getTime()).toBeGreaterThan(desde + 365 * DIA_MS);
    // Correr otra vez no vence de nuevo.
    await vencer(new Date(desde + 369 * DIA_MS));
    const todos = await db()
      .select()
      .from(puntosMovimiento)
      .where(and(eq(puntosMovimiento.cuentaId, cuenta.id), eq(puntosMovimiento.tipo, "vence")));
    expect(todos).toHaveLength(1);
    // El testigo, inscrito el mismo día, hace de cuenta de otro archivo: nadie la tocó.
    expect((await leerPuntosCliente(vendedora, testigo.id, enTienda())).saldo.saldo).toBe(500);
  });

  /** Cuenta inscrita hace `dias` días, con 800 puntos y sin compras. */
  async function cuentaInscritaHace(dias: number) {
    const c = await clienteConPuntos(800);
    const [cuenta] = await db()
      .update(puntosCuenta)
      .set({ inscritoEn: new Date(Date.now() - dias * DIA_MS) })
      .where(eq(puntosCuenta.clienteId, c.id))
      .returning({ id: puntosCuenta.id });
    if (!cuenta) throw new Error("Sin cuenta.");
    return { clienteId: c.id, cuentaId: cuenta.id };
  }

  /** Una venta de caja de hoy a nombre del cliente. */
  async function comprarHoy(clienteId: string) {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "20.00", stock: 1, costo: "5.000000" });
    await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "20.00", { clienteId }), null);
  }

  it("cuenta solo la compra del titular: la de otro cliente no frena el vencimiento ni el aviso", async () => {
    const vencida = await cuentaInscritaHace(400);
    const porAvisar = await cuentaInscritaHace(335);
    const compradora = await cuentaInscritaHace(400);
    await comprarHoy(compradora.clienteId);
    const cuentas = [vencida.cuentaId, porAvisar.cuentaId, compradora.cuentaId];

    const r = await vencerPuntos(new Date(), { soloCuentas: cuentas });
    expect(r).toEqual({ vencidas: 1, puntosVencidos: 800, avisos: 1 });

    const vencimientos = await db()
      .select({ cuentaId: puntosMovimiento.cuentaId, puntos: puntosMovimiento.puntos })
      .from(puntosMovimiento)
      .where(and(eq(puntosMovimiento.tipo, "vence"), inArray(puntosMovimiento.cuentaId, cuentas)));
    expect(vencimientos).toEqual([{ cuentaId: vencida.cuentaId, puntos: -800 }]);
    // Su propia compra de hoy reinicia el plazo de la compradora: ni vence ni se le avisa.
    const avisadas = await db()
      .select({ cuentaId: correo.entidadId })
      .from(correo)
      .where(and(eq(correo.tipo, "aviso_vencimiento_puntos"), inArray(correo.entidadId, cuentas)));
    expect(avisadas).toEqual([{ cuentaId: porAvisar.cuentaId }]);
  });

  /** Un regalo de campaña de ahora mismo para el cliente. */
  async function regalar(clienteId: string, puntos: number) {
    const ahora = new Date();
    const [campana] = await db()
      .insert(crmCampana)
      .values({
        nombre: "IT PUNTOS REGALO",
        filtros: {},
        plantilla: "Hola",
        roles: ["vendedora"],
        venceEl: "2030-12-31",
        puntosRegalo: puntos,
        createdBy: admin.id,
      })
      .returning({ id: crmCampana.id });
    if (!campana) throw new Error("Sin campaña.");
    await abonarRegaloDeCampana(db(), {
      campanaId: campana.id,
      clienteIds: [clienteId],
      puntos,
      usuarioId: admin.id,
      ahora,
    });
    return ahora;
  }

  it("PT-50, PT-51 y PT-55: el regalo a quien lleva 400 días sin comprar dura 30 días y se avisa una vez", async () => {
    const rosa = await cuentaInscritaHace(400);
    const regalo = await regalar(rosa.clienteId, 200);
    const el = (dias: number) => new Date(regalo.getTime() + dias * DIA_MS);
    const vencer = (ahora: Date) => vencerPuntos(ahora, { soloCuentas: [rosa.cuentaId] });

    expect(await vencer(el(1))).toEqual({ vencidas: 0, puntosVencidos: 0, avisos: 1 });
    expect(await vencer(el(2))).toEqual({ vencidas: 0, puntosVencidos: 0, avisos: 0 });
    // El correo dice la fecha real, no la del plazo normal, que ya pasó.
    const r = await armarCorreoPuntos(
      db(),
      { tipo: "aviso_vencimiento_puntos", entidadId: rosa.cuentaId, codigoCifrado: null },
      el(1),
      () => claves,
    );
    const fecha = new Intl.DateTimeFormat("es-PE", {
      dateStyle: "medium",
      timeZone: "America/Lima",
    }).format(el(31));
    expect("armado" in r ? r.armado.texto : r.fallo).toContain(`vencen el ${fecha}`);

    expect(await vencer(el(30))).toEqual({ vencidas: 0, puntosVencidos: 0, avisos: 0 });
    expect(await vencer(el(31))).toEqual({ vencidas: 1, puntosVencidos: 1000, avisos: 0 });
  });

  it("PT-57: una compra hecha mientras la tarea espera la cuenta sí cuenta", async () => {
    const c = await cuentaInscritaHace(400);
    let soltar = () => {};
    const suelta = new Promise<void>((ok) => (soltar = ok));
    let tomada = () => {};
    const lista = new Promise<void>((ok) => (tomada = ok));
    // Frena la tarea (pide FOR UPDATE) sin frenar la venta (que solo referencia la cuenta).
    const candado = db().transaction(async (tx) => {
      await tx
        .select({ id: puntosCuenta.id })
        .from(puntosCuenta)
        .where(eq(puntosCuenta.id, c.cuentaId))
        .for("key share");
      tomada();
      await suelta;
    });
    await lista;
    const tarea = vencerPuntos(new Date(), { soloCuentas: [c.cuentaId] });
    try {
      await expect
        .poll(
          async () => {
            const [f] = await db().execute<{ n: number }>(sql`
              select count(*)::int as n from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'
                and query like '%puntos_cuenta%for update%'`);
            return f?.n ?? 0;
          },
          { timeout: 4000 },
        )
        .toBeGreaterThan(0);
      await comprarHoy(c.clienteId);
    } finally {
      soltar();
      await candado;
    }
    expect(await tarea).toEqual({ vencidas: 0, puntosVencidos: 0, avisos: 0 });
  });
});
