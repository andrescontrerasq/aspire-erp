// Programa de puntos: cuenta, saldo, ajustes, parámetros, código y reserva del canje, y la tarea
// diaria de vencimiento (docs/modulos/puntos.md; migración 0047, entrega 7.1c). Ganar, aplicar el
// canje en la venta y devolverlo están en `servicio-venta.ts` (7.1c-2). Nada de esto escribe en
// logs el documento, el correo ni el código (regla 28).
import { randomUUID, timingSafeEqual } from "node:crypto";
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContactoHistorial,
  correo,
  puntosCanje,
  puntosCuenta,
  puntosMovimiento,
  puntosParametro,
  usuario,
  venta,
} from "@aspire/db/schema";
import { and, desc, eq, gte, inArray, isNull, lte, max, ne, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import { aTexto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  cifrarCodigo,
  correoVerificable,
  enmascararCorreoWeb,
  generarCodigo,
  hashCodigo,
  type ClavesCodigos,
} from "../tienda/mis-compras";
import { clavesCodigosDelEntorno } from "../tienda/servicio-mis-compras";
import {
  debeAvisarVencimiento,
  exigirCorreoParaCanje,
  MAX_INTENTOS_CODIGO_PUNTOS,
  montoDePuntos,
  parametrosPuntosVigentes,
  puntosAlRetirarse,
  saldoPuntos,
  validarAjustePuntos,
  validarCanje,
  validarInscripcion,
  validarParametrosPuntos,
  vencimientoPuntos,
  venceCodigoEn,
  verificarCodigoCanje,
  type EstadoCanje,
  type ParametrosPuntos,
  type ParametrosPuntosVigencia,
  type SaldoPuntos,
  type TipoMovimientoPuntos,
} from "./reglas";
import { TERMINOS_PUNTOS } from "./terminos";

/** El lugar desde el que se actúa: la tienda de la encargada o la vendedora (permiso «L»). */
export interface ContextoPuntos {
  localId?: string;
  ip?: string | null;
}

function autorizarEn(actor: Actor, accion: Parameters<typeof autorizar>[1], ctx: ContextoPuntos) {
  autorizar(actor, accion, ctx.localId === undefined ? {} : { localId: ctx.localId });
}

// ---------------------------------------------------------------- Parámetros (regla 26)

const desdeFila = (f: typeof puntosParametro.$inferSelect): ParametrosPuntosVigencia => ({
  puntosPorSol: f.puntosPorSol,
  // numeric(14,4) llega como «0.0200»: se deja con 2 decimales como mínimo.
  valorPunto: f.valorPunto.replace(/(\.\d\d\d*?)0+$/, "$1"),
  minimoCanje: f.minimoCanje,
  multiploCanje: f.multiploCanje,
  topePorcentaje: f.topePorcentaje,
  diasDisponible: f.diasDisponible,
  diasVencer: f.diasVencer,
  diasAviso: f.diasAviso,
  vigenteDesde: f.vigenteDesde,
  vigenteHasta: f.vigenteHasta,
});

/** Los parámetros vigentes en `fecha` (sin filas, los de la spec). */
export async function parametrosPuntosEn(
  db: Ejecutor,
  fecha: Date = new Date(),
): Promise<ParametrosPuntos> {
  const filas = await db
    .select()
    .from(puntosParametro)
    .where(lte(puntosParametro.vigenteDesde, fecha))
    .orderBy(desc(puntosParametro.vigenteDesde))
    .limit(2);
  return parametrosPuntosVigentes(filas.map(desdeFila), fecha);
}

export interface ParametrosPuntosConHistorial {
  vigentes: ParametrosPuntos;
  historial: (ParametrosPuntosVigencia & { creadoPor: string })[];
}

export async function leerParametrosPuntos(actor: Actor): Promise<ParametrosPuntosConHistorial> {
  autorizar(actor, "puntos.parametros");
  const db = obtenerDb();
  const filas = await db
    .select({ p: puntosParametro, creadoPor: usuario.name })
    .from(puntosParametro)
    .innerJoin(usuario, eq(usuario.id, puntosParametro.createdBy))
    .orderBy(desc(puntosParametro.vigenteDesde))
    .limit(20);
  return {
    vigentes: await parametrosPuntosEn(db),
    historial: filas.map((f) => ({ ...desdeFila(f.p), creadoPor: f.creadoPor })),
  };
}

const entero = z.coerce.number().int();
const esquemaParametros = z.object({
  puntosPorSol: entero,
  valorPunto: z.string().trim(),
  minimoCanje: entero,
  multiploCanje: entero,
  topePorcentaje: entero,
  diasDisponible: entero,
  diasVencer: entero,
  diasAviso: entero,
});

/** Cierra el juego vigente y crea otro (solo `admin`). */
export async function guardarParametrosPuntos(
  actor: Actor,
  datos: unknown,
  ip: string | null = null,
): Promise<void> {
  autorizar(actor, "puntos.parametros");
  const p = esquemaParametros.parse(datos);
  validarParametrosPuntos(p);
  await obtenerDb().transaction(async (tx) => {
    const ahora = new Date();
    await tx
      .select({ id: puntosParametro.id })
      .from(puntosParametro)
      .where(isNull(puntosParametro.vigenteHasta))
      .for("update");
    await tx
      .update(puntosParametro)
      .set({ vigenteHasta: ahora })
      .where(isNull(puntosParametro.vigenteHasta));
    await tx.insert(puntosParametro).values({ ...p, vigenteDesde: ahora, createdBy: actor.id });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "puntos_parametro",
      despues: { ...p },
      ip,
    });
  });
}

// ---------------------------------------------------------------- Cuenta y saldo

type FilaCuenta = typeof puntosCuenta.$inferSelect;

async function cuentaDe(db: Ejecutor, clienteId: string): Promise<FilaCuenta | undefined> {
  const [c] = await db.select().from(puntosCuenta).where(eq(puntosCuenta.clienteId, clienteId));
  return c;
}

/** Bloquea la cuenta: el candado de los canjes y del saldo (regla 18). */
async function cuentaBloqueada(tx: Tx, clienteId: string): Promise<FilaCuenta | undefined> {
  const [c] = await tx
    .select()
    .from(puntosCuenta)
    .where(eq(puntosCuenta.clienteId, clienteId))
    .for("update");
  return c;
}

/** Saldo de la cuenta: movimientos y lo reservado en canjes sin cerrar (sin `excluirCanje`). */
export async function saldoDeCuenta(
  db: Ejecutor,
  cuentaId: string,
  ahora: Date,
  excluirCanje?: string,
): Promise<SaldoPuntos> {
  const movimientos = await db
    .select({ puntos: puntosMovimiento.puntos, disponibleDesde: puntosMovimiento.disponibleDesde })
    .from(puntosMovimiento)
    .where(eq(puntosMovimiento.cuentaId, cuentaId));
  const [r] = await db
    .select({ total: sum(puntosCanje.puntos) })
    .from(puntosCanje)
    .where(
      and(
        eq(puntosCanje.cuentaId, cuentaId),
        eq(puntosCanje.estado, "reservado"),
        excluirCanje === undefined ? undefined : ne(puntosCanje.id, excluirCanje),
      ),
    );
  return saldoPuntos(movimientos, ahora, Number(r?.total ?? 0));
}

/**
 * De qué depende cuándo vence el saldo (reglas 23 y 25-A): la última venta no anulada del titular,
 * de cualquier canal, o la inscripción si es posterior; y el último regalo de campaña.
 */
export async function plazoDeCuenta(
  db: Ejecutor,
  cuenta: { id: string; clienteId: string; inscritoEn: Date },
): Promise<{ ultimaCompra: Date; ultimoRegalo: Date | null }> {
  const [compra] = await db
    .select({ ultima: max(venta.fecha) })
    .from(venta)
    .where(and(eq(venta.clienteId, cuenta.clienteId), ne(venta.estado, "anulada")));
  const [regalo] = await db
    .select({ ultimo: max(puntosMovimiento.createdAt) })
    .from(puntosMovimiento)
    .where(and(eq(puntosMovimiento.cuentaId, cuenta.id), eq(puntosMovimiento.tipo, "regalo")));
  const ultima = compra?.ultima ?? null;
  return {
    ultimaCompra:
      ultima && ultima.getTime() > cuenta.inscritoEn.getTime() ? ultima : cuenta.inscritoEn,
    ultimoRegalo: regalo?.ultimo ?? null,
  };
}

export interface MovimientoPuntosVista {
  id: string;
  tipo: TipoMovimientoPuntos;
  puntos: number;
  disponibleDesde: Date;
  ventaId: string | null;
  motivo: string | null;
  fecha: Date;
}

export interface PuntosCliente {
  estado: "no_inscrito" | "inscrito" | "retirado";
  inscritoEn: Date | null;
  saldo: SaldoPuntos;
  /** Lo que vale el disponible hoy, en soles. */
  valorDisponible: string;
  movimientos: MovimientoPuntosVista[];
}

const SALDO_CERO: SaldoPuntos = { saldo: 0, porLiberar: 0, reservado: 0, disponible: 0 };

/** Saldo y últimos 50 movimientos de un cliente (`puntos.ver`). */
export async function leerPuntosCliente(
  actor: Actor,
  clienteId: string,
  ctx: ContextoPuntos = {},
  ahora: Date = new Date(),
): Promise<PuntosCliente> {
  autorizarEn(actor, "puntos.ver", ctx);
  const db = obtenerDb();
  const cuenta = await cuentaDe(db, z.uuid().parse(clienteId));
  if (!cuenta) {
    return {
      estado: "no_inscrito",
      inscritoEn: null,
      saldo: SALDO_CERO,
      valorDisponible: "0.00",
      movimientos: [],
    };
  }
  const saldo = await saldoDeCuenta(db, cuenta.id, ahora);
  const p = await parametrosPuntosEn(db, ahora);
  const movimientos = await db
    .select({
      id: puntosMovimiento.id,
      tipo: puntosMovimiento.tipo,
      puntos: puntosMovimiento.puntos,
      disponibleDesde: puntosMovimiento.disponibleDesde,
      ventaId: puntosMovimiento.ventaId,
      motivo: puntosMovimiento.motivo,
      fecha: puntosMovimiento.createdAt,
    })
    .from(puntosMovimiento)
    .where(eq(puntosMovimiento.cuentaId, cuenta.id))
    .orderBy(desc(puntosMovimiento.createdAt), desc(puntosMovimiento.id))
    .limit(50);
  return {
    estado: cuenta.retiradoEn === null ? "inscrito" : "retirado",
    inscritoEn: cuenta.inscritoEn,
    saldo,
    valorDisponible: aTexto(montoDePuntos(Math.max(0, saldo.disponible), p)),
    movimientos,
  };
}

// ---------------------------------------------------------------- Inscribir y retirar

const esquemaInscripcion = z.object({
  clienteId: z.uuid(),
  aceptaTerminos: z.boolean(),
  canal: z.enum(["tienda", "chat"]),
});

/**
 * Inscribe al cliente (reglas 1 y 2) o reabre su cuenta retirada (PP-2). Envía los términos al
 * correo de la ficha si tiene (P4). Lanza `PUNTOS_YA_INSCRITO` si ya está.
 */
export async function inscribirEnPuntos(
  actor: Actor,
  datos: z.input<typeof esquemaInscripcion>,
  ctx: ContextoPuntos = {},
): Promise<{ cuentaId: string; terminosEnviados: boolean }> {
  autorizarEn(actor, "puntos.inscribir", ctx);
  const d = esquemaInscripcion.parse(datos);
  return obtenerDb().transaction(async (tx) => {
    const [ficha] = await tx
      .select({
        tipoDocumento: cliente.tipoDocumento,
        activo: cliente.activo,
        email: cliente.email,
      })
      .from(cliente)
      .where(eq(cliente.id, d.clienteId))
      .for("update");
    if (!ficha?.activo) {
      throw new ErrorDeNegocio("CLIENTE_NO_ENCONTRADO", "El cliente no existe o está desactivado.");
    }
    validarInscripcion({ tipoDocumento: ficha.tipoDocumento, aceptaTerminos: d.aceptaTerminos });
    const ahora = new Date();
    const existente = await cuentaBloqueada(tx, d.clienteId);
    if (existente && existente.retiradoEn === null) {
      throw new ErrorDeNegocio("PUNTOS_YA_INSCRITO", "El cliente ya está en el programa.");
    }
    const valores = {
      terminosVersion: TERMINOS_PUNTOS.version,
      inscritoEn: ahora,
      inscritoPor: actor.id,
      canal: d.canal,
      retiradoEn: null,
      updatedAt: ahora,
    };
    let cuentaId: string;
    if (existente) {
      await tx.update(puntosCuenta).set(valores).where(eq(puntosCuenta.id, existente.id));
      cuentaId = existente.id;
    } else {
      const [nueva] = await tx
        .insert(puntosCuenta)
        .values({ clienteId: d.clienteId, ...valores })
        .returning({ id: puntosCuenta.id });
      if (!nueva) throw new Error("No se creó la cuenta de puntos.");
      cuentaId = nueva.id;
    }
    const para = ficha.email?.trim() ?? "";
    if (para !== "") {
      await tx.insert(correo).values({
        tipo: "terminos_puntos",
        entidad: "puntos_cuenta",
        entidadId: cuentaId,
        para,
      });
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: existente ? "reactivar" : "crear",
      entidad: "puntos_cuenta",
      entidadId: cuentaId,
      despues: { terminos: TERMINOS_PUNTOS.version, canal: d.canal },
      ip: ctx.ip ?? null,
    });
    return { cuentaId, terminosEnviados: para !== "" };
  });
}

/** Retira al cliente (PP-2): pierde el saldo positivo y se liberan sus canjes abiertos. */
export async function retirarDePuntos(
  actor: Actor,
  clienteId: string,
  ctx: ContextoPuntos = {},
): Promise<{ puntosPerdidos: number }> {
  autorizarEn(actor, "puntos.inscribir", ctx);
  const id = z.uuid().parse(clienteId);
  return obtenerDb().transaction(async (tx) => {
    const cuenta = await cuentaBloqueada(tx, id);
    if (!cuenta || cuenta.retiradoEn !== null) {
      throw new ErrorDeNegocio("PUNTOS_NO_INSCRITO", "El cliente no está en el programa.");
    }
    const ahora = new Date();
    await liberarCanjesAbiertos(tx, eq(puntosCanje.cuentaId, cuenta.id), ahora);
    const { saldo } = await saldoDeCuenta(tx, cuenta.id, ahora);
    const perdidos = puntosAlRetirarse(saldo);
    if (perdidos !== 0) {
      await tx.insert(puntosMovimiento).values({
        cuentaId: cuenta.id,
        tipo: "retiro",
        puntos: perdidos,
        disponibleDesde: ahora,
        createdBy: actor.id,
      });
    }
    await tx
      .update(puntosCuenta)
      .set({ retiradoEn: ahora, updatedAt: ahora })
      .where(eq(puntosCuenta.id, cuenta.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "desactivar",
      entidad: "puntos_cuenta",
      entidadId: cuenta.id,
      despues: { puntosPerdidos: -perdidos },
      ip: ctx.ip ?? null,
    });
    return { puntosPerdidos: -perdidos };
  });
}

// ---------------------------------------------------------------- Ajuste (regla 27)

export async function ajustarPuntos(
  actor: Actor,
  clienteId: string,
  datos: { puntos: number; motivo: string },
  ip: string | null = null,
): Promise<void> {
  autorizar(actor, "puntos.ajustar");
  const ajuste = validarAjustePuntos(datos);
  const id = z.uuid().parse(clienteId);
  await obtenerDb().transaction(async (tx) => {
    const cuenta = await cuentaBloqueada(tx, id);
    if (!cuenta)
      throw new ErrorDeNegocio("PUNTOS_NO_INSCRITO", "El cliente no está en el programa.");
    const ahora = new Date();
    const [mov] = await tx
      .insert(puntosMovimiento)
      .values({
        cuentaId: cuenta.id,
        tipo: "ajuste",
        puntos: ajuste.puntos,
        disponibleDesde: ahora,
        motivo: ajuste.motivo,
        createdBy: actor.id,
      })
      .returning({ id: puntosMovimiento.id });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "puntos_cuenta",
      entidadId: cuenta.id,
      despues: { ajuste: ajuste.puntos, motivo: ajuste.motivo, movimientoId: mov?.id ?? null },
      ip,
    });
  });
}

// ---------------------------------------------------------------- Código y reserva (17 y 18)

/** Para qué se pide el canje: un pedido por chat, un pedido web o una venta de caja. */
export type DestinoCanje =
  { tipo: "pedido_mensaje"; id: string } | { tipo: "pedido_web"; id: string } | { tipo: "caja" };

const esquemaPedirCodigo = z.object({
  clienteId: z.uuid(),
  puntos: z.number().int(),
  /** Totales con IGV de las líneas de producto después del cupón (regla 13). */
  productos: z.array(z.string().regex(/^\d+(\.\d{1,2})?$/)).min(1),
  destino: z.discriminatedUnion("tipo", [
    z.object({ tipo: z.literal("pedido_mensaje"), id: z.uuid() }),
    z.object({ tipo: z.literal("pedido_web"), id: z.uuid() }),
    z.object({ tipo: z.literal("caja") }),
  ]),
});

/** El correo verificable de la ficha (la regla 3 de `mis-compras.md`), o `null`. */
export async function correoParaCanje(db: Ejecutor, clienteId: string): Promise<string | null> {
  const [ficha] = await db
    .select({ canalOrigen: cliente.canalOrigen, email: cliente.email })
    .from(cliente)
    // Una ficha absorbida por otra no recibe códigos (clientes.md, F12; migración 0050).
    .where(and(eq(cliente.id, clienteId), isNull(cliente.fusionadaEnId)));
  if (!ficha) return null;
  const cambios = await db
    .select({
      origen: clienteContactoHistorial.origen,
      valorAnterior: clienteContactoHistorial.valorAnterior,
      valorNuevo: clienteContactoHistorial.valorNuevo,
      cambiadoEn: clienteContactoHistorial.cambiadoEn,
    })
    .from(clienteContactoHistorial)
    .where(
      and(
        eq(clienteContactoHistorial.clienteId, clienteId),
        eq(clienteContactoHistorial.campo, "email"),
      ),
    );
  return correoVerificable(ficha, cambios);
}

/** Hash del código atado al canje (no a una cuenta web): un hash de 6 dígitos solo se rompe. */
export function hashCanje(claves: ClavesCodigos, canjeId: string, codigo: string): string {
  return hashCodigo(claves, `puntos:${canjeId}`, codigo);
}

/**
 * Pide el código del canje (regla 17): valida el canje contra el saldo disponible y el tope, y
 * envía el código al correo verificable de la ficha. Un código pedido antes para la misma cuenta
 * queda liberado (uno a la vez).
 */
export async function pedirCodigoCanje(
  actor: Actor,
  datos: z.input<typeof esquemaPedirCodigo>,
  ctx: ContextoPuntos = {},
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<{ canjeId: string; correo: string; monto: string; puntos: number }> {
  autorizarEn(actor, "puntos.canjear", ctx);
  const d = esquemaPedirCodigo.parse(datos);
  const claves = opciones.claves ?? clavesCodigosDelEntorno();
  return obtenerDb().transaction(async (tx) => {
    const ahora = opciones.ahora ?? new Date();
    const cuenta = await cuentaBloqueada(tx, d.clienteId);
    if (!cuenta || cuenta.retiradoEn !== null) {
      throw new ErrorDeNegocio("PUNTOS_NO_INSCRITO", "El cliente no está en el programa.");
    }
    const para = await correoParaCanje(tx, d.clienteId);
    exigirCorreoParaCanje(para);
    await liberarCanjesAbiertos(
      tx,
      and(eq(puntosCanje.cuentaId, cuenta.id), eq(puntosCanje.estado, "pedido")),
      ahora,
    );
    const p = await parametrosPuntosEn(tx, ahora);
    const { disponible } = await saldoDeCuenta(tx, cuenta.id, ahora);
    const canje = validarCanje({ puntos: d.puntos, disponible, productos: d.productos }, p);
    const canjeId = randomUUID();
    const codigo = generarCodigo();
    await tx.insert(puntosCanje).values({
      id: canjeId,
      cuentaId: cuenta.id,
      puntos: canje.puntos,
      monto: canje.monto,
      codigoHash: hashCanje(claves, canjeId, codigo),
      venceCodigoEn: venceCodigoEn(ahora),
      pedidoMensajeId: d.destino.tipo === "pedido_mensaje" ? d.destino.id : null,
      pedidoWebId: d.destino.tipo === "pedido_web" ? d.destino.id : null,
      createdBy: actor.id,
      createdAt: ahora,
      updatedAt: ahora,
    });
    await tx.insert(correo).values({
      tipo: "codigo_puntos",
      entidad: "puntos_canje",
      entidadId: canjeId,
      para: para ?? "",
      codigoCifrado: cifrarCodigo(claves, codigo),
    });
    return {
      canjeId,
      correo: enmascararCorreoWeb(para ?? ""),
      monto: canje.monto,
      puntos: canje.puntos,
    };
  });
}

type ResultadoCodigo =
  { ok: true; puntos: number; monto: string } | { ok: false; error: ErrorDeNegocio };

/**
 * Confirma el código y reserva los puntos (regla 18). El intento fallido queda guardado aunque se
 * rechace; con el candado de la cuenta, dos reservas del mismo saldo nunca pasan juntas (PT-20).
 */
export async function confirmarCodigoCanje(
  actor: Actor,
  datos: { canjeId: string; codigo: string },
  ctx: ContextoPuntos = {},
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<{ puntos: number; monto: string }> {
  autorizarEn(actor, "puntos.canjear", ctx);
  const canjeId = z.uuid().parse(datos.canjeId);
  const codigo = z
    .string()
    .trim()
    .regex(/^\d{6}$/, "El código tiene 6 dígitos.")
    .parse(datos.codigo);
  const claves = opciones.claves ?? clavesCodigosDelEntorno();
  const r = await obtenerDb().transaction(async (tx): Promise<ResultadoCodigo> => {
    const ahora = opciones.ahora ?? new Date();
    const [previo] = await tx
      .select({ cuentaId: puntosCanje.cuentaId })
      .from(puntosCanje)
      .where(eq(puntosCanje.id, canjeId));
    if (!previo) throw new ErrorDeNegocio("PUNTOS_CANJE_NO_ENCONTRADO", "No existe ese canje.");
    // Primero la cuenta (el mismo orden que al pedir el código), luego el canje.
    await tx
      .select({ id: puntosCuenta.id })
      .from(puntosCuenta)
      .where(eq(puntosCuenta.id, previo.cuentaId))
      .for("update");
    const [canje] = await tx
      .select()
      .from(puntosCanje)
      .where(eq(puntosCanje.id, canjeId))
      .for("update");
    if (!canje) throw new ErrorDeNegocio("PUNTOS_CANJE_NO_ENCONTRADO", "No existe ese canje.");
    const esperado = Buffer.from(canje.codigoHash, "hex");
    const recibido = Buffer.from(hashCanje(claves, canjeId, codigo), "hex");
    const coincide = esperado.length === recibido.length && timingSafeEqual(esperado, recibido);
    try {
      verificarCodigoCanje(
        { estado: canje.estado, intentos: canje.intentos, venceCodigoEn: canje.venceCodigoEn },
        coincide,
        ahora,
      );
    } catch (error) {
      if (!(error instanceof ErrorDeNegocio)) throw error;
      if (error.codigo === "PUNTOS_CODIGO_INCORRECTO") {
        await tx
          .update(puntosCanje)
          .set({
            intentos: Math.min(MAX_INTENTOS_CODIGO_PUNTOS, canje.intentos + 1),
            updatedAt: ahora,
          })
          .where(eq(puntosCanje.id, canjeId));
      }
      return { ok: false, error };
    }
    const { disponible } = await saldoDeCuenta(tx, canje.cuentaId, ahora, canjeId);
    if (canje.puntos > disponible) {
      await tx
        .update(puntosCanje)
        .set({ estado: "liberado", updatedAt: ahora })
        .where(eq(puntosCanje.id, canjeId));
      return {
        ok: false,
        error: new ErrorDeNegocio(
          "PUNTOS_SALDO_INSUFICIENTE",
          `Solo hay ${String(Math.max(0, disponible))} puntos disponibles.`,
        ),
      };
    }
    await tx
      .update(puntosCanje)
      .set({ estado: "reservado", reservadoEn: ahora, updatedAt: ahora })
      .where(eq(puntosCanje.id, canjeId));
    return { ok: true, puntos: canje.puntos, monto: canje.monto };
  });
  if (!r.ok) throw r.error;
  return { puntos: r.puntos, monto: r.monto };
}

const ABIERTOS: EstadoCanje[] = ["pedido", "reservado"];

async function liberarCanjesAbiertos(
  tx: Tx,
  condicion: ReturnType<typeof and>,
  ahora: Date,
): Promise<number> {
  const liberados = await tx
    .update(puntosCanje)
    .set({ estado: "liberado", updatedAt: ahora })
    .where(and(condicion, inArray(puntosCanje.estado, ABIERTOS)))
    .returning({ id: puntosCanje.id });
  return liberados.length;
}

/**
 * Libera la reserva de un pedido que vence o se cancela (regla 18, PT-22). Se llama dentro de la
 * transacción que vence o cancela el pedido.
 */
export async function liberarCanjesDelPedido(
  tx: Tx,
  pedido: { pedidoMensajeId: string } | { pedidoWebId: string },
  ahora: Date = new Date(),
): Promise<number> {
  const condicion =
    "pedidoMensajeId" in pedido
      ? eq(puntosCanje.pedidoMensajeId, pedido.pedidoMensajeId)
      : eq(puntosCanje.pedidoWebId, pedido.pedidoWebId);
  return liberarCanjesAbiertos(tx, and(condicion), ahora);
}

/**
 * Libera un canje de caja a pedido de quien atiende (el cliente ya no quiere usar sus puntos). El
 * de un pedido se suelta con el pedido (`liberarCanjeDelPedido`), que revisa que siga nuevo.
 */
export async function liberarCanje(
  actor: Actor,
  canjeId: string,
  ctx: ContextoPuntos = {},
): Promise<void> {
  autorizarEn(actor, "puntos.canjear", ctx);
  const id = z.uuid().parse(canjeId);
  await obtenerDb().transaction(async (tx) => {
    await liberarCanjesAbiertos(
      tx,
      and(
        eq(puntosCanje.id, id),
        isNull(puntosCanje.pedidoMensajeId),
        isNull(puntosCanje.pedidoWebId),
      ),
      new Date(),
    );
  });
}

// ---------------------------------------------------------------- Vencer y avisar (23 a 25)

export interface ResultadoVencimientoPuntos {
  vencidas: number;
  puntosVencidos: number;
  avisos: number;
}

/**
 * Tarea diaria del worker: vence el saldo positivo de las cuentas con más de `diasVencer` días sin
 * comprar (con la fecha que correspondía) y encola un aviso a las que entran en los últimos
 * `diasAviso` días. La última compra es la venta no anulada más reciente del cliente, de cualquier
 * canal; sin compras, cuenta desde la inscripción. Nada vence hasta pasados 30 días de un regalo de
 * campaña (regla 25-A).
 */
export async function vencerPuntos(
  ahora: Date = new Date(),
  opciones: {
    /** Limita la tarea a estas cuentas (pruebas). */
    soloCuentas?: readonly string[];
  } = {},
): Promise<ResultadoVencimientoPuntos> {
  const db = obtenerDb();
  const p = await parametrosPuntosEn(db, ahora);
  const candidatas = await db
    .select({ cuentaId: puntosCuenta.id })
    .from(puntosCuenta)
    .where(
      and(
        sql`(select coalesce(sum(${puntosMovimiento.puntos}), 0) from ${puntosMovimiento}
        where ${puntosMovimiento.cuentaId} = ${puntosCuenta.id}) > 0`,
        opciones.soloCuentas ? inArray(puntosCuenta.id, [...opciones.soloCuentas]) : undefined,
      ),
    );
  const resultado: ResultadoVencimientoPuntos = { vencidas: 0, puntosVencidos: 0, avisos: 0 };
  for (const c of candidatas) {
    await db.transaction(async (tx) => {
      const [cuenta] = await tx
        .select({
          id: puntosCuenta.id,
          clienteId: puntosCuenta.clienteId,
          inscritoEn: puntosCuenta.inscritoEn,
          avisoEn: puntosCuenta.avisoVencimientoEn,
        })
        .from(puntosCuenta)
        .where(eq(puntosCuenta.id, c.cuentaId))
        .for("update");
      if (!cuenta) return;
      // Con la cuenta ya bloqueada: una compra o un regalo hechos mientras tanto cuentan (PT-57).
      const plazo = await plazoDeCuenta(tx, cuenta);
      const { saldo } = await saldoDeCuenta(tx, cuenta.id, ahora);
      const vence = vencimientoPuntos({ ...plazo, saldo, hoy: ahora }, p);
      if (vence) {
        await liberarCanjesAbiertos(tx, eq(puntosCanje.cuentaId, c.cuentaId), ahora);
        await tx.insert(puntosMovimiento).values({
          cuentaId: c.cuentaId,
          tipo: "vence",
          puntos: vence.puntos,
          disponibleDesde: vence.fecha,
          createdAt: vence.fecha,
        });
        resultado.vencidas++;
        resultado.puntosVencidos += -vence.puntos;
        return;
      }
      const [ficha] = await tx
        .select({ email: cliente.email })
        .from(cliente)
        .where(eq(cliente.id, cuenta.clienteId));
      const para = ficha?.email?.trim() ?? "";
      if (
        debeAvisarVencimiento(
          {
            ...plazo,
            saldo,
            hoy: ahora,
            tieneCorreo: para !== "",
            avisoEnviadoEn: cuenta.avisoEn,
          },
          p,
        )
      ) {
        await tx.insert(correo).values({
          tipo: "aviso_vencimiento_puntos",
          entidad: "puntos_cuenta",
          entidadId: c.cuentaId,
          para,
        });
        await tx
          .update(puntosCuenta)
          .set({ avisoVencimientoEn: ahora, updatedAt: ahora })
          .where(eq(puntosCuenta.id, c.cuentaId));
        resultado.avisos++;
      }
    });
  }
  return resultado;
}

/** Para los reportes y la caja: los clientes con cuenta viva, por id. */
export async function cuentasActivas(db: Ejecutor, clienteIds: readonly string[]) {
  if (clienteIds.length === 0) return new Map<string, string>();
  const filas = await db
    .select({ clienteId: puntosCuenta.clienteId, id: puntosCuenta.id })
    .from(puntosCuenta)
    .where(and(inArray(puntosCuenta.clienteId, [...clienteIds]), isNull(puntosCuenta.retiradoEn)));
  return new Map(filas.map((f) => [f.clienteId, f.id]));
}

// ---------------------------------------------------------- Regalo de campaña (crm.md, S19)

/**
 * S19: abona `puntos` a cada cliente con cuenta viva, como movimiento `regalo` de la campaña,
 * disponible al instante. El índice único (cuenta, campaña) frena un segundo abono. Devuelve los
 * clientes que lo recibieron. Lo llama el CRM dentro de la transacción del lanzamiento.
 */
export async function abonarRegaloDeCampana(
  tx: Ejecutor,
  datos: {
    campanaId: string;
    clienteIds: readonly string[];
    puntos: number;
    usuarioId: string;
    ahora: Date;
  },
): Promise<string[]> {
  const cuentas = await cuentasActivas(tx, datos.clienteIds);
  if (cuentas.size === 0) return [];
  const porCuenta = new Map([...cuentas].map(([clienteId, cuentaId]) => [cuentaId, clienteId]));
  const hechas: string[] = [];
  const filas = [...cuentas.values()].map((cuentaId) => ({
    cuentaId,
    tipo: "regalo" as const,
    puntos: datos.puntos,
    disponibleDesde: datos.ahora,
    campanaId: datos.campanaId,
    createdBy: datos.usuarioId,
    createdAt: datos.ahora,
  }));
  for (let i = 0; i < filas.length; i += 500) {
    const insertadas = await tx
      .insert(puntosMovimiento)
      .values(filas.slice(i, i + 500))
      .onConflictDoNothing()
      .returning({ cuentaId: puntosMovimiento.cuentaId });
    for (const f of insertadas) hechas.push(porCuenta.get(f.cuentaId)!);
  }
  return hechas;
}

/** S24: puntos de regalo abonados por la campaña, por cliente. */
export async function regalosDeCampana(
  db: Ejecutor,
  campanaId: string,
): Promise<Map<string, number>> {
  const filas = await db
    .select({ clienteId: puntosCuenta.clienteId, puntos: puntosMovimiento.puntos })
    .from(puntosMovimiento)
    .innerJoin(puntosCuenta, eq(puntosCuenta.id, puntosMovimiento.cuentaId))
    .where(and(eq(puntosMovimiento.campanaId, campanaId), eq(puntosMovimiento.tipo, "regalo")));
  return new Map(filas.map((f) => [f.clienteId, f.puntos]));
}

/** S24: puntos canjeados (netos de canjes devueltos) por cliente entre dos instantes. */
export async function puntosCanjeadosEntre(
  db: Ejecutor,
  clienteIds: readonly string[],
  desde: Date,
  hasta: Date,
): Promise<Map<string, number>> {
  if (clienteIds.length === 0) return new Map();
  const filas = await db
    .select({
      clienteId: puntosCuenta.clienteId,
      puntos: sql<number>`(-sum(${puntosMovimiento.puntos}))::int`,
    })
    .from(puntosMovimiento)
    .innerJoin(puntosCuenta, eq(puntosCuenta.id, puntosMovimiento.cuentaId))
    .where(
      and(
        inArray(puntosCuenta.clienteId, [...clienteIds]),
        inArray(puntosMovimiento.tipo, ["canjea", "devuelve_canje"]),
        gte(puntosMovimiento.createdAt, desde),
        lte(puntosMovimiento.createdAt, hasta),
      ),
    )
    .groupBy(puntosCuenta.clienteId);
  return new Map(filas.map((f) => [f.clienteId, Math.max(0, f.puntos)]));
}

/**
 * Cierra las cuentas de puntos de fichas que se anonimizan (clientes.md, sección 14, C10 y CA-07):
 * los códigos sin confirmar se anulan, el saldo positivo se pierde con un «retiro» (como PP-2) y
 * la cuenta queda retirada. Lo llama `core/clientes` dentro de su transacción, con las fichas ya
 * bloqueadas y sin canjes reservados (C4). Devuelve cuántas cuentas cerró y cuántos puntos se
 * perdieron.
 */
export async function cerrarCuentasPorCancelacion(
  tx: Tx,
  datos: { clienteIds: readonly string[]; actorId: string; ahora: Date },
): Promise<{ cuentas: number; puntosPerdidos: number }> {
  if (datos.clienteIds.length === 0) return { cuentas: 0, puntosPerdidos: 0 };
  const cuentas = await tx
    .select({ id: puntosCuenta.id, retiradoEn: puntosCuenta.retiradoEn })
    .from(puntosCuenta)
    .where(inArray(puntosCuenta.clienteId, [...datos.clienteIds]))
    .orderBy(puntosCuenta.id)
    .for("update");
  let cerradas = 0;
  let perdidos = 0;
  for (const cuenta of cuentas) {
    await liberarCanjesAbiertos(tx, eq(puntosCanje.cuentaId, cuenta.id), datos.ahora);
    const { saldo } = await saldoDeCuenta(tx, cuenta.id, datos.ahora);
    const retiro = puntosAlRetirarse(saldo);
    if (retiro !== 0) {
      await tx.insert(puntosMovimiento).values({
        cuentaId: cuenta.id,
        tipo: "retiro",
        puntos: retiro,
        disponibleDesde: datos.ahora,
        createdBy: datos.actorId,
      });
      perdidos -= retiro;
    }
    if (cuenta.retiradoEn === null) {
      await tx
        .update(puntosCuenta)
        .set({ retiradoEn: datos.ahora, updatedAt: datos.ahora })
        .where(eq(puntosCuenta.id, cuenta.id));
      cerradas++;
    }
  }
  return { cuentas: cerradas, puntosPerdidos: perdidos };
}
