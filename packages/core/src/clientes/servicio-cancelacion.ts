// Derecho de cancelación del titular (docs/modulos/clientes.md, sección 14; aprobada por Andrés el
// 2026-12-16, Ley 29733 y DS 016-2024-JUS). Solo `admin` (`clientes.cancelar_datos`, C1).
// Registrar la solicitud (C2), el aviso del encabezado (C3) y anonimizar la ficha junto con las
// fichas que se le unieron (C4 a C15) en una transacción: las reglas son las de `cancelacion.ts` y
// el vaciado de las tablas protegidas lo hace la función de la 0053 (`erp.anonimizar_cliente`).
import { obtenerDb } from "@aspire/db";
import { cliente, clienteSolicitudCancelacion, usuario } from "@aspire/db/schema";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { diaEnLima } from "../acceso/vigencia";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import { ErrorDeNegocio } from "../errores";
import { pedidosAbiertosDeClientes } from "../pedidos/cliente-pedidos";
import { cerrarCuentasPorCancelacion } from "../puntos/servicio";
import { canjesReservadosDeClientes } from "../puntos/servicio-fusion";
import { pedidosWebAbiertosDeClientes } from "../tienda/cliente-pedidos-web";
import { encolarEvento } from "../tienda/servicio-outbox";
import {
  aprobacionesPendientesDeClientes,
  saldoNotasVigentesDeClientes,
} from "../ventas/cliente-ventas";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";
import {
  CANALES_SOLICITUD_CANCELACION,
  diasHabilesRestantes,
  estadoSolicitudCancelacion,
  PLAZO_CANCELACION_DIAS_HABILES,
  validarCancelacion,
  validarSolicitudCancelacion,
  venceSolicitudCancelacion,
  type PendienteDeCancelacion,
} from "./cancelacion";

// --------------------------------------------------------------------------- Solicitud (C2)

export const esquemaSolicitudCancelacion = z.object({
  clienteId: z.uuid(),
  canal: z.enum(CANALES_SOLICITUD_CANCELACION),
  verificacion: z.string().max(1000),
  /** AAAA-MM-DD, el día en que llegó (hora de Lima). */
  recibidaEl: z.string(),
});
export type EntradaSolicitudCancelacion = z.input<typeof esquemaSolicitudCancelacion>;

async function fichaParaSolicitud(tx: Tx, clienteId: string) {
  const [f] = await tx
    .select({
      tipoDocumento: cliente.tipoDocumento,
      anonimizadaEn: cliente.anonimizadaEn,
    })
    .from(cliente)
    .where(eq(cliente.id, clienteId))
    .for("update");
  if (!f) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  if (f.tipoDocumento === "0") {
    throw new ErrorDeNegocio("CLIENTE_VARIOS", "El cliente VARIOS no se anonimiza.");
  }
  if (f.anonimizadaEn) {
    throw new ErrorDeNegocio("CLIENTE_YA_ANONIMIZADO", "Esta ficha ya se anonimizó.");
  }
}

/** C2 (CA-01): registra la solicitud con su plazo. Devuelve su id y el último día para responder. */
export async function registrarSolicitudCancelacion(
  actor: Actor,
  entrada: EntradaSolicitudCancelacion,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ id: string; venceEl: string }> {
  autorizar(actor, "clientes.cancelar_datos");
  const datos = esquemaSolicitudCancelacion.parse(entrada);
  validarSolicitudCancelacion(datos, diaEnLima(ahora));
  const venceEl = venceSolicitudCancelacion(datos.recibidaEl, PLAZO_CANCELACION_DIAS_HABILES);
  return obtenerDb().transaction(async (tx) => {
    await fichaParaSolicitud(tx, datos.clienteId);
    const [fila] = await tx
      .insert(clienteSolicitudCancelacion)
      .values({
        clienteId: datos.clienteId,
        recibidaEl: datos.recibidaEl,
        canal: datos.canal,
        verificacion: datos.verificacion.trim(),
        venceEl,
        registradaPor: actor.id,
        createdAt: ahora,
      })
      .returning({ id: clienteSolicitudCancelacion.id });
    // Sin el texto de verificación: puede llevar datos personales (C12).
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "cliente_solicitud_cancelacion",
      entidadId: fila!.id,
      despues: {
        cliente_id: datos.clienteId,
        canal: datos.canal,
        recibida_el: datos.recibidaEl,
        vence_el: venceEl,
      },
      ip,
    });
    return { id: fila!.id, venceEl };
  });
}

export interface SolicitudCancelacionVista {
  id: string;
  recibidaEl: string;
  canal: (typeof CANALES_SOLICITUD_CANCELACION)[number];
  verificacion: string;
  venceEl: string;
  registradaPor: string | null;
  atendidaEn: Date | null;
  estado: "atendida" | "pendiente" | "vencida";
  /** Días hábiles que quedan (0 si venció o se atendió). */
  diasRestantes: number;
}

/** Las solicitudes de una ficha, de la más reciente a la más antigua (C2). */
export async function solicitudesCancelacionDeCliente(
  actor: Actor,
  clienteId: string,
  ahora: Date = new Date(),
): Promise<SolicitudCancelacionVista[]> {
  autorizar(actor, "clientes.cancelar_datos");
  const hoy = diaEnLima(ahora);
  const filas = await obtenerDb()
    .select({
      id: clienteSolicitudCancelacion.id,
      recibidaEl: clienteSolicitudCancelacion.recibidaEl,
      canal: clienteSolicitudCancelacion.canal,
      verificacion: clienteSolicitudCancelacion.verificacion,
      venceEl: clienteSolicitudCancelacion.venceEl,
      registradaPor: usuario.name,
      atendidaEn: clienteSolicitudCancelacion.atendidaEn,
    })
    .from(clienteSolicitudCancelacion)
    .leftJoin(usuario, eq(usuario.id, clienteSolicitudCancelacion.registradaPor))
    .where(eq(clienteSolicitudCancelacion.clienteId, z.uuid().parse(clienteId)))
    .orderBy(desc(clienteSolicitudCancelacion.recibidaEl), desc(clienteSolicitudCancelacion.id));
  return filas.map((f) => {
    const atendida = f.atendidaEn !== null;
    return {
      ...f,
      estado: estadoSolicitudCancelacion({ vence: f.venceEl, atendida }, hoy),
      diasRestantes: atendida ? 0 : diasHabilesRestantes(f.venceEl, hoy),
    };
  });
}

export interface AvisoSolicitudesCancelacion {
  pendientes: number;
  /** Ya pasó el último día (C3, CA-13: aviso en rojo). */
  vencidas: number;
  /** La que vence antes, para ir directo a su ficha. */
  primeraClienteId: string | null;
}

/**
 * C3: el aviso del encabezado para quien atiende las solicitudes. `null` si el actor no tiene el
 * permiso o no hay solicitudes sin atender.
 */
export async function avisoSolicitudesCancelacion(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<AvisoSolicitudesCancelacion | null> {
  if (!puedeEnAlgunLocal(actor, "clientes.cancelar_datos", ahora)) return null;
  const db = obtenerDb();
  const hoy = diaEnLima(ahora);
  const [totales] = await db
    .select({
      pendientes: count(),
      vencidas: sql<number>`count(*) filter (where ${clienteSolicitudCancelacion.venceEl} < ${hoy}::date)::int`,
    })
    .from(clienteSolicitudCancelacion)
    .where(isNull(clienteSolicitudCancelacion.atendidaEn));
  if (!totales || totales.pendientes === 0) return null;
  const [primera] = await db
    .select({ clienteId: clienteSolicitudCancelacion.clienteId })
    .from(clienteSolicitudCancelacion)
    .where(isNull(clienteSolicitudCancelacion.atendidaEn))
    .orderBy(asc(clienteSolicitudCancelacion.venceEl), asc(clienteSolicitudCancelacion.id))
    .limit(1);
  return {
    pendientes: totales.pendientes,
    vencidas: totales.vencidas,
    primeraClienteId: primera?.clienteId ?? null,
  };
}

// --------------------------------------------------------------------------- Anonimizar

/** La ficha y todas las que se le unieron (C15), siguiendo la cadena de fusiones. */
async function fichasDeLaPersona(tx: Tx, clienteId: string): Promise<string[]> {
  const filas = await tx.execute<{ id: string }>(sql`
    with recursive unidas(id) as (
      select ${clienteId}::uuid
      union
      select c.id from "erp"."cliente" c join unidas u on c.fusionada_en_id = u.id
    )
    select id from unidas`);
  return filas.map((f) => f.id);
}

async function pendientesDe(tx: Tx, ids: string[], ahora: Date): Promise<PendienteDeCancelacion[]> {
  const pendientes: PendienteDeCancelacion[] = [];
  for (const p of await pedidosAbiertosDeClientes(tx, ids)) {
    pendientes.push({ tipo: "pedido_mensaje", referencia: `pedido ${p.numero} (${p.estado})` });
  }
  for (const p of await pedidosWebAbiertosDeClientes(tx, ids)) {
    pendientes.push({ tipo: "pedido_web", referencia: `pedido web ${p.numero} (${p.estado})` });
  }
  const canjes = await canjesReservadosDeClientes(tx, ids);
  if (canjes > 0) {
    pendientes.push({ tipo: "canje", referencia: `${canjes} canje(s) de puntos reservado(s)` });
  }
  const aprobaciones = await aprobacionesPendientesDeClientes(tx, ids, ahora);
  if (aprobaciones > 0) {
    pendientes.push({
      tipo: "aprobacion",
      referencia: `${aprobaciones} aprobación(es) pendiente(s)`,
    });
  }
  return pendientes;
}

interface Revision {
  /** La ficha pedida primero; luego sus fichas unidas aún sin anonimizar. */
  ids: string[];
  ficha: {
    tipoDocumento: TipoDocumentoIdentidad;
    anonimizadaEn: Date | null;
    fusionadaEnId: string | null;
  };
  pendientes: PendienteDeCancelacion[];
  saldoNotas: string;
}

async function revisar(tx: Tx, clienteId: string, ahora: Date): Promise<Revision> {
  const todas = await fichasDeLaPersona(tx, clienteId);
  // Se bloquean en orden de id, como la fusión, para no trabarse con otra operación.
  const filas = await tx
    .select({
      id: cliente.id,
      tipoDocumento: cliente.tipoDocumento,
      anonimizadaEn: cliente.anonimizadaEn,
      fusionadaEnId: cliente.fusionadaEnId,
    })
    .from(cliente)
    .where(inArray(cliente.id, todas))
    .orderBy(cliente.id)
    .for("update");
  const ficha = filas.find((f) => f.id === clienteId);
  if (!ficha) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
  const ids = [
    clienteId,
    ...filas.filter((f) => f.id !== clienteId && f.anonimizadaEn === null).map((f) => f.id),
  ];
  return {
    ids,
    ficha: {
      tipoDocumento: ficha.tipoDocumento,
      anonimizadaEn: ficha.anonimizadaEn,
      fusionadaEnId: ficha.fusionadaEnId,
    },
    pendientes: await pendientesDe(tx, ids, ahora),
    saldoNotas: await saldoNotasVigentesDeClientes(tx, ids, ahora),
  };
}

export interface PreviaCancelacion {
  /** Fichas unidas que se anonimizan con esta (C15). */
  fichasUnidas: number;
  pendientes: PendienteDeCancelacion[];
  /** C5: saldo vivo de sus notas de crédito, en soles. */
  saldoNotas: string;
  anonimizada: boolean;
}

/** Lo que la pantalla muestra antes de confirmar (C4, C5, C15), sin cambiar nada. */
export async function previaCancelacion(
  actor: Actor,
  clienteId: string,
  ahora: Date = new Date(),
): Promise<PreviaCancelacion> {
  autorizar(actor, "clientes.cancelar_datos");
  const id = z.uuid().parse(clienteId);
  return obtenerDb().transaction(async (tx) => {
    const r = await revisar(tx, id, ahora);
    return {
      fichasUnidas: r.ids.length - 1,
      pendientes: r.pendientes,
      saldoNotas: r.saldoNotas,
      anonimizada: r.ficha.anonimizadaEn !== null,
    };
  });
}

export const esquemaAnonimizar = z.object({
  clienteId: z.uuid(),
  confirmacion: z.string().max(50),
  /** C5: la pantalla confirma que se le informó del saldo de sus notas de crédito. */
  saldoInformado: z.boolean(),
});
export type EntradaAnonimizar = z.input<typeof esquemaAnonimizar>;

export interface ResultadoAnonimizar {
  /** Las fichas anonimizadas: la pedida y sus unidas (C15). */
  fichas: number;
  /** Cuántas filas se vaciaron por tabla (sin datos personales, C12). */
  filas: Record<string, number>;
  puntosPerdidos: number;
  /** Avisos a la tienda web (CA-P5). */
  eventosTienda: number;
}

/**
 * Anonimiza la ficha y las fichas unidas a ella (C4 a C15, CA-03 a CA-12). No se deshace.
 * Lanza `CLIENTE_NO_EXISTE`, `CLIENTE_VARIOS`, `CLIENTE_YA_ANONIMIZADO`,
 * `CLIENTE_CON_PENDIENTES`, `SALDO_SIN_INFORMAR` y `CONFIRMACION_INVALIDA`.
 */
export async function anonimizarCliente(
  actor: Actor,
  entrada: EntradaAnonimizar,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<ResultadoAnonimizar> {
  autorizar(actor, "clientes.cancelar_datos");
  const datos = esquemaAnonimizar.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const r = await revisar(tx, datos.clienteId, ahora);
    validarCancelacion({
      ficha: {
        tipoDocumento: r.ficha.tipoDocumento,
        anonimizada: r.ficha.anonimizadaEn !== null,
        fusionadaEnId: r.ficha.fusionadaEnId,
      },
      pendientes: r.pendientes,
      saldoNotas: r.saldoNotas,
      saldoInformado: datos.saldoInformado,
      confirmacion: datos.confirmacion,
    });

    // C10: puntos (el módulo de puntos cierra sus cuentas).
    const puntos = await cerrarCuentasPorCancelacion(tx, {
      clienteIds: r.ids,
      actorId: actor.id,
      ahora,
    });

    // C7 a C10: lo protegido lo vacía la función de la 0053, que repite los bloqueos.
    const [fila] = await tx.execute<{
      r: { filas: Record<string, number>; cuentas_web: string[] };
    }>(
      sql`select "erp"."anonimizar_cliente"(
        ${`{${r.ids.join(",")}}`}::uuid[], ${actor.id}::uuid, ${ahora.toISOString()}::timestamptz) as r`,
    );
    const resultado = fila!.r;

    // C2: las solicitudes de estas fichas quedan atendidas.
    const atendidas = await tx
      .update(clienteSolicitudCancelacion)
      .set({ atendidaEn: ahora, atendidaPor: actor.id })
      .where(
        and(
          inArray(clienteSolicitudCancelacion.clienteId, r.ids),
          isNull(clienteSolicitudCancelacion.atendidaEn),
        ),
      )
      .returning({ id: clienteSolicitudCancelacion.id });

    // CA-P5: la tienda borra la cuenta (solo viaja el id de su cuenta).
    for (const cuenta of resultado.cuentas_web) {
      await encolarEvento(tx, {
        tipo: "cliente_anonimizado",
        entidadId: cuenta,
        datos: { anonimizado_en: ahora.toISOString() },
      });
    }

    const filas: Record<string, number> = {
      ...resultado.filas,
      puntos_cuenta: puntos.cuentas,
      solicitudes_atendidas: atendidas.length,
    };
    // C12: sin ningún dato personal; solo ids, cuántas filas y cuántos puntos.
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anonimizar",
      entidad: "cliente",
      entidadId: datos.clienteId,
      despues: {
        fichas: r.ids,
        filas,
        puntos_perdidos: puntos.puntosPerdidos,
        saldo_notas: r.saldoNotas,
        eventos_tienda: resultado.cuentas_web.length,
      },
      ip,
    });
    return {
      fichas: r.ids.length,
      filas,
      puntosPerdidos: puntos.puntosPerdidos,
      eventosTienda: resultado.cuentas_web.length,
    };
  });
}
