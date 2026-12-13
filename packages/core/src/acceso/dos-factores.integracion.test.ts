// Doble factor (docs/modulos/acceso.md, sección 13; casos 2F-02 a 2F-13 del lado del servidor).
// Usa el plugin twoFactor real de Better Auth con `auth.api` y la base local: el «celular» es
// `codigoTotp` con la clave que se mostró al configurar. Usuarios propios (it.2fa.*).
// Requiere `pnpm db:migrate` (0043) y `pnpm db:seed:demo`. Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { dosFactores, registroAuditoria, usuario } from "@aspire/db/schema";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { parseSetCookieHeader } from "better-auth/cookies";
import { and, desc, eq, gte, or } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../pruebas/integracion";
import { esErrorDeNegocio } from "../errores";
import { crearAuth, type Auth } from "./auth";
import { codigoTotp } from "./dos-factores";
import { definirPin, editarUsuario } from "./gestion-usuarios";
import { ErrorNoAutorizado, type Rol } from "./permisos";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "./servicio";
import {
  confirmarConfiguracionDosFactores,
  iniciarConfiguracionDosFactores,
  quitarDosFactores,
  quitarDosFactoresPorComando,
  regenerarCodigosRespaldo,
  usuarioDelReto,
  verificarCodigoDeIngreso,
} from "./servicio-dos-factores";

// ── Un navegador de mentira: guarda las cookies que pone Better Auth ────────

const frascos: Map<string, string>[] = [];
let frascoActual: Map<string, string> | null = null;

/** Como `nextCookies`, pero guarda las cookies en el frasco de la llamada en curso. */
const capturarCookies = (): BetterAuthPlugin => ({
  id: "capturar-cookies-prueba",
  hooks: {
    after: [
      {
        matcher: () => true,
        handler: createAuthMiddleware((ctx) => {
          const cabecera = ctx.context.responseHeaders?.get("set-cookie");
          if (!cabecera || !frascoActual) return Promise.resolve();
          for (const [nombre, datos] of parseSetCookieHeader(cabecera)) {
            if (!datos.value || datos["max-age"] === 0) frascoActual.delete(nombre);
            else frascoActual.set(nombre, datos.value);
          }
          return Promise.resolve();
        }),
      },
    ],
  },
});

class Navegador {
  readonly cookies = new Map<string, string>();
  constructor() {
    frascos.push(this.cookies);
  }
  headers(): Headers {
    const valor = [...this.cookies].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join("; ");
    return new Headers(valor ? { cookie: valor } : {});
  }
  /** Corre `fn` con las cabeceras de este navegador y guarda lo que el servidor responda. */
  async con<T>(fn: (h: Headers) => Promise<T>): Promise<T> {
    frascoActual = this.cookies;
    try {
      return await fn(this.headers());
    } finally {
      frascoActual = null;
    }
  }
}

let auth: Auth;
const claves = new Map<string, string>();

async function crearUsuario(rol: Rol): Promise<ActorConDatos> {
  const nombre = `it.2fa.${rol.slice(0, 6)}.${randomBytes(3).toString("hex")}`;
  const clave = `Clave-${randomBytes(8).toString("hex")}`;
  const id = await prepararUsuarioDePrueba({
    nombre: `IT 2FA ${nombre}`,
    usuario: nombre,
    rol,
    locales: [],
    localesPorCodigo: rol === "vendedora" || rol === "encargada" ? ["TDA1"] : [],
    claveInicial: clave,
    debeCambiarClave: false,
  });
  claves.set(id, clave);
  return (await obtenerActor(id))!;
}

const actorDe = async (id: string) => (await obtenerActor(id))!;

async function entrarConClave(nav: Navegador, actor: ActorConDatos) {
  return nav.con((headers) =>
    auth.api.signInUsername({
      body: { username: actor.username, password: claves.get(actor.id)! },
      headers,
    }),
  );
}

async function sesionDe(nav: Navegador) {
  return nav.con((headers) => auth.api.getSession({ headers }));
}

/** Configura el 2FA como lo haría la persona: contraseña, QR (la clave) y un código. */
async function configurar(actor: ActorConDatos) {
  const nav = new Navegador();
  await entrarConClave(nav, actor);
  const { uri, clave } = await nav.con((headers) =>
    iniciarConfiguracionDosFactores({
      auth,
      headers,
      actor,
      clave: claves.get(actor.id)!,
      ip: null,
    }),
  );
  const { codigosRespaldo } = await nav.con((headers) =>
    confirmarConfiguracionDosFactores({
      auth,
      headers,
      actor,
      codigo: codigoTotp(clave),
      ip: null,
    }),
  );
  return { nav, uri, clave, codigosRespaldo };
}

/** Un código con la forma correcta pero de otro momento: el celular de otra persona. */
const codigoErrado = (clave: string) => codigoTotp(clave, new Date(Date.now() - 3_600_000));

async function intentos(id: string) {
  const [fila] = await obtenerDb()
    .select({ n: usuario.intentosFallidos, hasta: usuario.bloqueadoHasta })
    .from(usuario)
    .where(eq(usuario.id, id));
  return fila!;
}

async function auditoriaDe(id: string, desde: Date) {
  return obtenerDb()
    .select()
    .from(registroAuditoria)
    .where(and(eq(registroAuditoria.entidadId, id), gte(registroAuditoria.fecha, desde)))
    .orderBy(desc(registroAuditoria.fecha));
}

async function codigoDeError(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (error) {
    if (esErrorDeNegocio(error)) return error.codigo;
    if (error instanceof ErrorNoAutorizado) return "NO_AUTORIZADO";
    throw error;
  }
  throw new Error("Se esperaba un error.");
}

beforeAll(() => {
  auth = crearAuth({
    secret: randomBytes(32).toString("hex"),
    baseURL: "http://localhost:3999",
    produccion: false,
    plugins: [capturarCookies()],
  });
});

afterAll(async () => {
  await cerrarDb();
});

describe("configurar (2F-01 a 2F-03)", () => {
  it("2F-01: un admin sin 2FA debe configurarlo al entrar", async () => {
    const admin = await crearUsuario("admin");
    expect(admin.debeConfigurarDosFactores).toBe(true);
    const nav = new Navegador();
    const respuesta = await entrarConClave(nav, admin);
    // Sin 2FA aún, la contraseña basta para tener sesión; la app la manda a configurar.
    expect("twoFactorRedirect" in respuesta).toBe(false);
    expect(await sesionDe(nav)).not.toBeNull();
  });

  it("2F-02: con un código válido se activa, entrega 10 códigos y lo audita", async () => {
    const desde = new Date();
    const contador = await crearUsuario("contador");
    const { nav, uri, clave, codigosRespaldo } = await configurar(contador);

    expect(uri).toMatch(/^otpauth:\/\/totp\/Aspire%20ERP:it\.2fa\.contad/);
    expect(uri).toContain(`secret=${clave}`);
    expect(codigosRespaldo).toHaveLength(10);
    expect(new Set(codigosRespaldo).size).toBe(10);
    const despues = await actorDe(contador.id);
    expect(despues.dosFactoresActivo).toBe(true);
    expect(despues.debeConfigurarDosFactores).toBe(false);
    // El plugin cambió la sesión por una nueva, que sigue valiendo.
    expect(await sesionDe(nav)).not.toBeNull();

    const registros = await auditoriaDe(contador.id, desde);
    expect(registros.map((r) => r.despues)).toContainEqual({ dosFactores: "configurado" });
  });

  it("2F-03: un código inválido no lo activa, se puede reintentar y cuenta para el bloqueo", async () => {
    const gerente = await crearUsuario("gerente");
    const nav = new Navegador();
    await entrarConClave(nav, gerente);
    expect(
      await codigoDeError(
        nav.con((headers) =>
          iniciarConfiguracionDosFactores({
            auth,
            headers,
            actor: gerente,
            clave: "no-es-la-clave",
            ip: null,
          }),
        ),
      ),
    ).toBe("CLAVE_INCORRECTA");
    const { clave } = await nav.con((headers) =>
      iniciarConfiguracionDosFactores({
        auth,
        headers,
        actor: gerente,
        clave: claves.get(gerente.id)!,
        ip: null,
      }),
    );
    const confirmar = (codigo: string) =>
      nav.con((headers) =>
        confirmarConfiguracionDosFactores({ auth, headers, actor: gerente, codigo, ip: null }),
      );

    expect(await codigoDeError(confirmar(codigoErrado(clave)))).toBe("CODIGO_INCORRECTO");
    expect(await codigoDeError(confirmar("12345"))).toBe("CODIGO_INCORRECTO");
    expect((await actorDe(gerente.id)).dosFactoresActivo).toBe(false);
    expect((await intentos(gerente.id)).n).toBe(3);

    // Reintenta con el código bueno: se activa y la racha de fallos vuelve a cero.
    expect((await confirmar(codigoTotp(clave))).codigosRespaldo).toHaveLength(10);
    expect((await intentos(gerente.id)).n).toBe(0);
  });

  it("2F-03: al quinto fallo se bloquea 15 minutos y se cierra su sesión", async () => {
    const admin = await crearUsuario("admin");
    const nav = new Navegador();
    await entrarConClave(nav, admin);
    const { clave } = await nav.con((headers) =>
      iniciarConfiguracionDosFactores({
        auth,
        headers,
        actor: admin,
        clave: claves.get(admin.id)!,
        ip: null,
      }),
    );
    const confirmar = (codigo: string) =>
      nav.con((headers) =>
        confirmarConfiguracionDosFactores({ auth, headers, actor: admin, codigo, ip: null }),
      );
    for (let i = 0; i < 4; i++) {
      expect(await codigoDeError(confirmar(codigoErrado(clave)))).toBe("CODIGO_INCORRECTO");
    }
    expect(await codigoDeError(confirmar(codigoErrado(clave)))).toBe("USUARIO_BLOQUEADO");
    expect(await sesionDe(nav)).toBeNull();
    expect((await intentos(admin.id)).hasta).not.toBeNull();
  });
});

describe("entrar con 2FA (2F-04 a 2F-08)", () => {
  let contador: ActorConDatos;
  let clave: string;
  let codigosRespaldo: string[];

  beforeAll(async () => {
    contador = await crearUsuario("contador");
    ({ clave, codigosRespaldo } = await configurar(contador));
  });

  async function retoNuevo() {
    const nav = new Navegador();
    const respuesta = await entrarConClave(nav, contador);
    expect(respuesta).toMatchObject({ twoFactorRedirect: true });
    // Con la contraseña sola no hay sesión: solo el reto del plugin.
    expect(await sesionDe(nav)).toBeNull();
    return nav;
  }

  const verificar = (nav: Navegador, codigo: string, tipo: "app" | "respaldo" = "app") =>
    nav.con((headers) => verificarCodigoDeIngreso({ auth, headers, codigo, tipo, ip: null }));

  it("2F-04: contraseña bien y código bien: entra", async () => {
    const nav = await retoNuevo();
    expect(await nav.con((h) => usuarioDelReto(auth, h))).toBe(contador.id);
    const resultado = await verificar(nav, codigoTotp(clave));
    expect(resultado).toMatchObject({ estado: "ok", usuarioId: contador.id });
    expect((await sesionDe(nav))?.user.id).toBe(contador.id);
  });

  it("2F-05: contraseña bien y código mal 5 veces: bloqueado 15 minutos", async () => {
    const otro = await crearUsuario("contador");
    const { clave: suya } = await configurar(otro);
    const nav = new Navegador();
    await entrarConClave(nav, otro);
    for (let i = 0; i < 4; i++) {
      expect(await verificar(nav, codigoErrado(suya))).toEqual({ estado: "incorrecto" });
    }
    expect(await verificar(nav, codigoErrado(suya))).toEqual({ estado: "bloqueado" });
    // Ni con el código correcto entra mientras dure el bloqueo.
    expect(await verificar(nav, codigoTotp(suya))).toEqual({ estado: "bloqueado" });
    expect(await sesionDe(nav)).toBeNull();
    const { hasta } = await intentos(otro.id);
    expect(hasta!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
  });

  it("2F-05: la contraseña errada y el código errado suman al mismo bloqueo", async () => {
    const otro = await crearUsuario("gerente");
    const { clave: suya } = await configurar(otro);
    await obtenerDb().update(usuario).set({ intentosFallidos: 3 }).where(eq(usuario.id, otro.id));
    const nav = new Navegador();
    await entrarConClave(nav, otro);
    // La contraseña correcta no reinicia la racha: falta el código.
    expect((await intentos(otro.id)).n).toBe(3);
    expect(await verificar(nav, codigoErrado(suya))).toEqual({ estado: "incorrecto" });
    expect(await verificar(nav, codigoErrado(suya))).toEqual({ estado: "bloqueado" });
  });

  it("2F-06: un código de hace 2 minutos es rechazado", async () => {
    const nav = await retoNuevo();
    const viejo = codigoTotp(clave, new Date(Date.now() - 120_000));
    expect(await verificar(nav, viejo)).toEqual({ estado: "incorrecto" });
    expect(await sesionDe(nav)).toBeNull();
    // Limpia la racha para los demás casos de este usuario.
    expect(await verificar(nav, codigoTotp(clave))).toMatchObject({ estado: "ok" });
  });

  it("2F-07: entra con un código de respaldo, quedan 9 y ese código ya no sirve", async () => {
    const desde = new Date();
    const usado = codigosRespaldo[0]!;
    const nav = await retoNuevo();
    expect(await verificar(nav, usado.replace("-", ""), "respaldo")).toMatchObject({
      estado: "ok",
      codigosRestantes: 9,
    });
    expect((await sesionDe(nav))?.user.id).toBe(contador.id);

    const otra = await retoNuevo();
    expect(await verificar(otra, usado, "respaldo")).toEqual({ estado: "incorrecto" });
    expect(await verificar(otra, codigosRespaldo[1]!, "respaldo")).toMatchObject({
      estado: "ok",
      codigosRestantes: 8,
    });

    const ingresos = (
      await obtenerDb()
        .select()
        .from(registroAuditoria)
        .where(
          and(
            eq(registroAuditoria.usuarioId, contador.id),
            eq(registroAuditoria.accion, "ingresar"),
            gte(registroAuditoria.fecha, desde),
          ),
        )
    ).map((r) => r.despues);
    expect(ingresos).toContainEqual({ conCodigoDeRespaldo: true, codigosRestantes: 9 });
  });

  it("sin un ingreso a medias (o con la cookie alterada) no hay reto", async () => {
    const nav = new Navegador();
    expect(await verificar(nav, "123456")).toEqual({ estado: "reto_vencido" });
    const conReto = await retoNuevo();
    for (const [nombre, valor] of conReto.cookies) {
      if (nombre.endsWith("two_factor")) conReto.cookies.set(nombre, `x${valor}`);
    }
    expect(await verificar(conReto, codigoTotp(clave))).toEqual({ estado: "reto_vencido" });
  });

  it("2F-08: los roles sin 2FA entran solo con la contraseña", async () => {
    for (const rol of [
      "vendedora",
      "encargada",
      "operaciones",
      "compras",
      "ventas_online",
    ] as const) {
      const actor = await crearUsuario(rol);
      expect(actor.debeConfigurarDosFactores).toBe(false);
      const nav = new Navegador();
      const respuesta = await entrarConClave(nav, actor);
      expect("twoFactorRedirect" in respuesta).toBe(false);
      expect((await sesionDe(nav))?.user.id).toBe(actor.id);
    }
    const gerente = await crearUsuario("gerente");
    expect(gerente.debeConfigurarDosFactores).toBe(true);
  });

  it("regenerar códigos pide un código de la app; los anteriores dejan de servir", async () => {
    const nav = await retoNuevo();
    await verificar(nav, codigoTotp(clave));
    const actor = await actorDe(contador.id);
    const regenerar = (codigo: string, claveCuenta = claves.get(contador.id)!) =>
      nav.con((headers) =>
        regenerarCodigosRespaldo({ auth, headers, actor, codigo, clave: claveCuenta, ip: null }),
      );
    expect(await codigoDeError(regenerar(codigoErrado(clave)))).toBe("CODIGO_INCORRECTO");
    expect(await codigoDeError(regenerar(codigoTotp(clave), "no-es-la-clave"))).toBe(
      "CLAVE_INCORRECTA",
    );
    const { codigosRespaldo: nuevos } = await regenerar(codigoTotp(clave));
    expect(nuevos).toHaveLength(10);

    const otra = await retoNuevo();
    expect(await verificar(otra, codigosRespaldo[2]!, "respaldo")).toEqual({
      estado: "incorrecto",
    });
    expect(await verificar(otra, nuevos[0]!, "respaldo")).toMatchObject({
      estado: "ok",
      codigosRestantes: 9,
    });
  });
});

describe("quitar el 2FA (2F-09, 2F-10) y cambio de rol (2F-11)", () => {
  it("2F-09: otro admin lo quita con su PIN: sesiones cerradas, configura de nuevo, auditoría", async () => {
    const desde = new Date();
    const admin = await crearUsuario("admin");
    const pin = "482913";
    await definirPin(admin, claves.get(admin.id)!, pin, null);
    const contador = await crearUsuario("contador");
    const { nav } = await configurar(contador);
    expect(await sesionDe(nav)).not.toBeNull();

    expect(await codigoDeError(quitarDosFactores(admin, contador.id, "000000", null))).toBe(
      "PIN_INCORRECTO",
    );
    expect((await actorDe(contador.id)).dosFactoresActivo).toBe(true);

    await quitarDosFactores(admin, contador.id, pin, null);
    expect(await sesionDe(nav)).toBeNull();
    const despues = await actorDe(contador.id);
    expect(despues.dosFactoresActivo).toBe(false);
    expect(despues.debeConfigurarDosFactores).toBe(true);
    const filas = await obtenerDb()
      .select()
      .from(dosFactores)
      .where(eq(dosFactores.userId, contador.id));
    expect(filas).toHaveLength(0);

    // En su siguiente ingreso la contraseña basta y la app lo manda a configurar de nuevo.
    const otra = new Navegador();
    expect("twoFactorRedirect" in (await entrarConClave(otra, contador))).toBe(false);

    const registros = await auditoriaDe(contador.id, desde);
    const baja = registros.find(
      (r) => (r.despues as { dosFactores?: string } | null)?.dosFactores === "quitado",
    );
    expect(baja).toMatchObject({ usuarioId: admin.id, despues: { origen: "ficha" } });
  });

  it("2F-10: un admin no se quita el suyo y un operaciones no puede quitar ninguno", async () => {
    const admin = await crearUsuario("admin");
    await configurar(admin);
    const operaciones = await crearUsuario("operaciones");
    expect(await codigoDeError(quitarDosFactores(admin, admin.id, "123456", null))).toBe(
      "DOS_FACTORES_PROPIO",
    );
    expect(await codigoDeError(quitarDosFactores(operaciones, admin.id, "123456", null))).toBe(
      "NO_AUTORIZADO",
    );
    expect((await actorDe(admin.id)).dosFactoresActivo).toBe(true);
  });

  it("el comando del servidor lo quita y lo audita sin usuario", async () => {
    const desde = new Date();
    const admin = await crearUsuario("admin");
    await configurar(admin);
    await quitarDosFactoresPorComando(admin.username.toUpperCase());
    expect((await actorDe(admin.id)).dosFactoresActivo).toBe(false);
    const registros = await auditoriaDe(admin.id, desde);
    expect(
      registros.find(
        (r) => (r.despues as { origen?: string } | null)?.origen === "comando" && !r.usuarioId,
      ),
    ).toBeDefined();
    expect(await codigoDeError(quitarDosFactoresPorComando(admin.username))).toBe(
      "DOS_FACTORES_INACTIVO",
    );
  });

  it("2F-11: una vendedora que pasa a contador debe configurarlo", async () => {
    const admin = await crearUsuario("admin");
    const vendedora = await crearUsuario("vendedora");
    expect(vendedora.debeConfigurarDosFactores).toBe(false);
    await editarUsuario(
      admin,
      vendedora.id,
      { nombre: "IT 2FA ascendida", email: null, rol: "contador", locales: [], vigenteHasta: null },
      null,
    );
    expect((await actorDe(vendedora.id)).debeConfigurarDosFactores).toBe(true);
  });
});

describe("2F-13: nada secreto en logs ni en la auditoría", () => {
  const salida: string[] = [];
  afterEach(() => vi.restoreAllMocks());

  it("configurar y entrar no escriben el secreto, la URI ni los códigos", async () => {
    for (const metodo of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, metodo).mockImplementation((...args: unknown[]) => {
        salida.push(args.map(String).join(" "));
      });
    }
    const escribir = process.stdout.write.bind(process.stdout);
    vi.spyOn(process.stdout, "write").mockImplementation((trozo, ...resto) => {
      salida.push(String(trozo));
      return escribir(trozo, ...(resto as []));
    });

    const desde = new Date();
    const admin = await crearUsuario("admin");
    const { clave, uri, codigosRespaldo } = await configurar(admin);
    const nav = new Navegador();
    await entrarConClave(nav, admin);
    const codigo = codigoTotp(clave);
    await nav.con((headers) =>
      verificarCodigoDeIngreso({ auth, headers, codigo: "000000", tipo: "app", ip: null }),
    );
    await nav.con((headers) =>
      verificarCodigoDeIngreso({ auth, headers, codigo, tipo: "app", ip: null }),
    );
    const otra = new Navegador();
    await entrarConClave(otra, admin);
    await otra.con((headers) =>
      verificarCodigoDeIngreso({
        auth,
        headers,
        codigo: codigosRespaldo[0]!,
        tipo: "respaldo",
        ip: null,
      }),
    );

    const auditoria = JSON.stringify(
      await obtenerDb()
        .select()
        .from(registroAuditoria)
        .where(
          and(
            gte(registroAuditoria.fecha, desde),
            or(
              eq(registroAuditoria.usuarioId, admin.id),
              eq(registroAuditoria.entidadId, admin.id),
            ),
          ),
        ),
    );
    expect(auditoria).toContain("configurado");
    // El código de 6 dígitos no se busca: cualquier fecha o id podría contener esos dígitos.
    const prohibidos = [clave, uri, "otpauth", ...codigosRespaldo];
    const [filaSecreta] = await obtenerDb()
      .select({ secreto: dosFactores.secret, codigos: dosFactores.backupCodes })
      .from(dosFactores)
      .where(eq(dosFactores.userId, admin.id));
    // En la base van cifrados: ni la clave ni los códigos se leen tal cual.
    expect(filaSecreta!.secreto).not.toContain(clave);
    for (const c of codigosRespaldo) expect(filaSecreta!.codigos).not.toContain(c);

    const registro = salida.join("\n");
    for (const texto of prohibidos) {
      expect(auditoria).not.toContain(texto);
      expect(registro).not.toContain(texto);
    }
    expect(auditoria).not.toContain(filaSecreta!.secreto);
  });
});
