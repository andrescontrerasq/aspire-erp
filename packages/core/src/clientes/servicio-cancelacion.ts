// Derecho de cancelación del titular (docs/modulos/clientes.md, sección 14; aprobada por Andrés el
// 2026-12-16, Ley 29733 y DS 016-2024-JUS). Solo `admin` (`clientes.cancelar_datos`, C1).
// Registrar la solicitud (C2), el aviso del encabezado (C3) y anonimizar la ficha junto con las
// fichas que se le unieron (C4 a C15) en una transacción: las reglas son las de `cancelacion.ts` y
// el vaciado de las tablas protegidas lo hace la función de la 0053 (`erp.anonimizar_cliente`).
// Desde la 0064 (14.8) también: solicitudes de quien no tiene ficha, sus pedidos web sin pagar, el
// documento de sus cupones, el contacto de sus garantías y qué cuentas de la tienda se avisan.
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteSolicitudCancelacion,
  clienteVinculoWeb,
  usuario,
} from "@aspire/db/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { diaEnLima } from "../acceso/vigencia";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import {
  borrarDocumentoDeUsos,
  cuponesReutilizablesDe,
  type UsosDePersona,
} from "../cupones/cliente-cupones";
import type { DocumentoCupon } from "../cupones/tipos";
import { ErrorDeNegocio } from "../errores";
import {
  bloquearCasosDePersona,
  borrarContactoDeCasos,
  casoPorNumero,
  type CasoConContacto,
} from "../garantias/servicio-cancelacion";
import { pedidosAbiertosDeClientes } from "../pedidos/cliente-pedidos";
import { cerrarCuentasPorCancelacion } from "../puntos/servicio";
import { canjesReservadosDeClientes } from "../puntos/servicio-fusion";
import {
  bloquearPedidosWebDePersona,
  cuentasConOtroDocumento,
  vaciarPedidosWebSinFicha,
  type PedidoWebConDatos,
} from "../tienda/servicio-cancelacion-web";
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
import {
  cuentasParaAvisar,
  normalizarSolicitudSinFicha,
  pedidosWebSinFicha,
  pendienteDeCasoGarantia,
  pendientesDePedidoWeb,
} from "./cancelacion-web";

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
  /** La ficha de la que vence antes; nulo si esa solicitud no tiene ficha (C16). */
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

/** Lo abierto de sus fichas que no son pedidos web ni garantías (C4). */
async function pendientesDeFichas(
  tx: Tx,
  ids: string[],
  ahora: Date,
): Promise<PendienteDeCancelacion[]> {
  const pendientes: PendienteDeCancelacion[] = [];
  for (const p of await pedidosAbiertosDeClientes(tx, ids)) {
    pendientes.push({ tipo: "pedido_mensaje", referencia: `pedido ${p.numero} (${p.estado})` });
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

/** Lo que el admin marcó en la pantalla: nada se marca solo (C17 y C29). */
interface Marcas {
  pedidos: readonly string[];
  cuentas: readonly string[];
}
const SIN_MARCAS: Marcas = { pedidos: [], cuentas: [] };

interface Persona {
  clienteIds: string[];
  documentos: DocumentoCupon[];
  correos: string[];
  casoNumero: string | null;
  /** La cuenta guardada en sus fichas: no prueba que sea suya (C28). */
  cuentasDeFicha: string[];
}

/** Lo que se vacía además de la ficha, con lo que lo frena (C17 a C29). */
interface Alcance {
  /** Pedidos web de sus fichas: los vacía `erp.anonimizar_cliente`. */
  conFicha: PedidoWebConDatos[];
  /** Pedidos web sin ficha que se vacían: los de su documento y los marcados. */
  sinFicha: PedidoWebConDatos[];
  porMarcar: PedidoWebConDatos[];
  casos: CasoConContacto[];
  usos: UsosDePersona;
  pendientes: PendienteDeCancelacion[];
  cuentas: { avisar: string[]; sinVerificar: string[] };
  /** Cuentas que solo aparecen en pedidos por marcar: se ofrecen con ellos (C17 y C29). */
  cuentasPorMarcar: string[];
}

async function leerAlcance(
  tx: Tx,
  persona: Persona,
  pedidos: readonly PedidoWebConDatos[],
  correos: readonly string[],
  marcas: Marcas,
  ahora: Date,
): Promise<Alcance> {
  const conFicha = pedidos.filter((p) => p.clienteId !== null);
  const sueltos = pedidos.filter((p) => p.clienteId === null);
  const eleccion = pedidosWebSinFicha({
    documentos: persona.documentos,
    correos,
    pedidos: sueltos,
    marcados: marcas.pedidos,
  });
  const sinFicha = sueltos.filter((p) => eleccion.vaciar.includes(p.id));
  const porMarcar = sueltos.filter((p) => eleccion.porMarcar.includes(p.id));
  const casos = await bloquearCasosDePersona(tx, persona);
  const suyos = [...conFicha, ...sinFicha];

  const vinculos =
    persona.clienteIds.length > 0
      ? await tx
          .selectDistinct({ cuenta: clienteVinculoWeb.clienteWebId })
          .from(clienteVinculoWeb)
          .where(inArray(clienteVinculoWeb.clienteId, persona.clienteIds))
      : [];
  const verificadas = vinculos.map((v) => v.cuenta);
  const usadas = [...persona.cuentasDeFicha, ...suyos.map((p) => p.cuentaWebId)];
  const dePorMarcar = porMarcar.map((p) => p.cuentaWebId);
  const candidatas = [...new Set([...verificadas, ...usadas, ...dePorMarcar])];
  const ajenas =
    candidatas.length > 0
      ? await tx
          .select({ cuenta: clienteVinculoWeb.clienteWebId })
          .from(clienteVinculoWeb)
          .where(
            and(
              inArray(clienteVinculoWeb.clienteWebId, candidatas),
              isNull(clienteVinculoWeb.desvinculadoEn),
              persona.clienteIds.length > 0
                ? notInArray(clienteVinculoWeb.clienteId, persona.clienteIds)
                : undefined,
            ),
          )
      : [];
  const deOtraFicha = ajenas.map((a) => a.cuenta);
  const cuentas = cuentasParaAvisar({
    verificadas,
    usadas,
    deOtraFicha,
    marcadas: marcas.cuentas,
  });
  return {
    conFicha,
    sinFicha,
    porMarcar,
    casos,
    usos: {
      clienteIds: persona.clienteIds,
      documentos: persona.documentos,
      pedidoWebIds: suyos.map((p) => p.id),
    },
    pendientes: [
      ...suyos.flatMap((p) => pendientesDePedidoWeb(p.reglas, ahora)),
      ...casos.flatMap((c) => pendienteDeCasoGarantia(c) ?? []),
    ],
    cuentas,
    cuentasPorMarcar: cuentasParaAvisar({
      verificadas: [],
      usadas: dePorMarcar.filter((c) => !verificadas.includes(c) && !usadas.includes(c)),
      deOtraFicha,
      marcadas: [],
    }).sinVerificar,
  };
}

/** CA-P5 y C30: la tienda borra las cuentas y vacía su copia de los pedidos. Solo viajan ids. */
async function avisarTienda(tx: Tx, a: Alcance, ahora: Date): Promise<void> {
  const datos = { anonimizado_en: ahora.toISOString() };
  for (const cuenta of a.cuentas.avisar) {
    await encolarEvento(tx, { tipo: "cliente_anonimizado", entidadId: cuenta, datos });
  }
  for (const p of [...a.conFicha, ...a.sinFicha]) {
    await encolarEvento(tx, { tipo: "pedido_anonimizado", entidadId: p.pedidoTiendaId, datos });
  }
}

/** Vacía lo que no está en la ficha: cupones, pedidos sin ficha y contacto de garantías. */
async function vaciarAlcance(tx: Tx, a: Alcance, ahora: Date) {
  const cuponUso = await borrarDocumentoDeUsos(tx, a.usos);
  const pedidos = await vaciarPedidosWebSinFicha(
    tx,
    a.sinFicha.map((p) => p.id),
    ahora,
  );
  const garantiaCaso = await borrarContactoDeCasos(
    tx,
    a.casos.map((c) => c.id),
    ahora,
  );
  return {
    cupon_uso: cuponUso,
    pedido_web_sin_ficha: pedidos.pedidos,
    correo_sin_ficha: pedidos.correos,
    garantia_caso: garantiaCaso,
  };
}

interface Revision {
  /** La ficha pedida primero; luego sus fichas unidas aún sin anonimizar. */
  ids: string[];
  ficha: {
    tipoDocumento: TipoDocumentoIdentidad;
    anonimizadaEn: Date | null;
    fusionadaEnId: string | null;
  };
  persona: Persona;
  alcance: Alcance;
  pendientes: PendienteDeCancelacion[];
  saldoNotas: string;
}

const COLUMNAS_FICHA = {
  id: cliente.id,
  tipoDocumento: cliente.tipoDocumento,
  numeroDocumento: cliente.numeroDocumento,
  email: cliente.email,
  clienteWebId: cliente.clienteWebId,
  anonimizadaEn: cliente.anonimizadaEn,
  fusionadaEnId: cliente.fusionadaEnId,
};

async function revisar(tx: Tx, clienteId: string, marcas: Marcas, ahora: Date): Promise<Revision> {
  const todas = await fichasDeLaPersona(tx, clienteId);
  const personaDe = (
    filas: Pick<typeof cliente.$inferSelect, keyof typeof COLUMNAS_FICHA>[],
  ): Persona => {
    const vivas = filas.filter(
      (f) => f.tipoDocumento !== "0" && (f.id === clienteId || f.anonimizadaEn === null),
    );
    const conDatos = vivas.filter((f) => f.anonimizadaEn === null);
    return {
      clienteIds: vivas.map((f) => f.id),
      documentos: conDatos.map((f) => ({ tipo: f.tipoDocumento, numero: f.numeroDocumento })),
      correos: conDatos.flatMap((f) => (f.email ? [f.email] : [])),
      casoNumero: null,
      cuentasDeFicha: conDatos.flatMap((f) => (f.clienteWebId ? [f.clienteWebId] : [])),
    };
  };
  // Primero los pedidos y luego las fichas, como al procesar un pago: así no se traban entre sí.
  const previas = await tx.select(COLUMNAS_FICHA).from(cliente).where(inArray(cliente.id, todas));
  const { pedidos, correos } = await bloquearPedidosWebDePersona(tx, personaDe(previas));
  // Las fichas se bloquean en orden de id, como la fusión, para no trabarse con otra operación.
  const filas = await tx
    .select(COLUMNAS_FICHA)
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
  const persona = personaDe(filas);
  const alcance = await leerAlcance(tx, persona, pedidos, correos, marcas, ahora);
  return {
    ids,
    ficha: {
      tipoDocumento: ficha.tipoDocumento,
      anonimizadaEn: ficha.anonimizadaEn,
      fusionadaEnId: ficha.fusionadaEnId,
    },
    persona,
    alcance,
    pendientes: [...(await pendientesDeFichas(tx, ids, ahora)), ...alcance.pendientes],
    saldoNotas: await saldoNotasVigentesDeClientes(tx, ids, ahora),
  };
}

/** Un pedido web con su correo y el documento de otra persona: el admin decide (C17). */
export interface PedidoWebPorMarcar {
  id: string;
  numero: string;
  estado: PedidoWebConDatos["reglas"]["estado"];
  creadoEn: Date;
  /** Los tres últimos dígitos, para comprobarlo con la persona. */
  documentoTermina: string;
}

/** Una cuenta de la tienda usada en sus pedidos que nadie verificó con el código (C29). */
export interface CuentaWebSinVerificar {
  id: string;
  /** Los pedidos de la persona hechos con esa cuenta. */
  pedidos: string[];
  tambienOtroDocumento: boolean;
  /** Solo está en pedidos por marcar: se puede marcar junto con uno de ellos. */
  conPedidoPorMarcar: boolean;
}

export interface AlcanceCancelacion {
  /** Pedidos web sin ficha que se vacían también (C17). */
  pedidosSinFicha: number;
  pedidosPorMarcar: PedidoWebPorMarcar[];
  cuponesReutilizables: string[];
  casosGarantia: number;
  /** Cuentas de la tienda que se borran seguro (C28). */
  cuentasVerificadas: number;
  cuentasSinVerificar: CuentaWebSinVerificar[];
}

async function mostrarAlcance(
  tx: Tx,
  a: Alcance,
  documentos: readonly DocumentoCupon[],
  ahora: Date,
): Promise<AlcanceCancelacion> {
  const cuentas = [...a.cuentas.sinVerificar, ...a.cuentasPorMarcar];
  const otroDocumento = await cuentasConOtroDocumento(tx, cuentas, documentos);
  const pedidos = [...a.conFicha, ...a.sinFicha, ...a.porMarcar];
  return {
    pedidosSinFicha: a.sinFicha.length,
    pedidosPorMarcar: a.porMarcar.map((p) => ({
      id: p.id,
      numero: p.reglas.numero,
      estado: p.reglas.estado,
      creadoEn: p.creadoEn,
      documentoTermina: p.documento.numero.slice(-3),
    })),
    cuponesReutilizables: await cuponesReutilizablesDe(tx, a.usos, ahora),
    casosGarantia: a.casos.length,
    cuentasVerificadas: a.cuentas.avisar.length,
    cuentasSinVerificar: cuentas.map((id) => ({
      id,
      pedidos: pedidos.filter((p) => p.cuentaWebId === id).map((p) => p.reglas.numero),
      tambienOtroDocumento: otroDocumento.has(id),
      conPedidoPorMarcar: a.cuentasPorMarcar.includes(id),
    })),
  };
}

export interface PreviaCancelacion extends AlcanceCancelacion {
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
    const r = await revisar(tx, id, SIN_MARCAS, ahora);
    return {
      fichasUnidas: r.ids.length - 1,
      pendientes: r.pendientes,
      saldoNotas: r.saldoNotas,
      anonimizada: r.ficha.anonimizadaEn !== null,
      ...(await mostrarAlcance(tx, r.alcance, r.persona.documentos, ahora)),
    };
  });
}

export const esquemaAnonimizar = z.object({
  clienteId: z.uuid(),
  confirmacion: z.string().max(50),
  /** C5: la pantalla confirma que se le informó del saldo de sus notas de crédito. */
  saldoInformado: z.boolean(),
  /** C17: pedidos con su correo y otro documento que el admin comprobó que son suyos. */
  pedidosMarcados: z.array(z.uuid()).max(200).default([]),
  /** C29: cuentas sin verificar que el admin comprobó que son suyas. */
  cuentasMarcadas: z.array(z.uuid()).max(200).default([]),
});
export type EntradaAnonimizar = z.input<typeof esquemaAnonimizar>;

export interface ResultadoAnonimizar {
  /** Las fichas anonimizadas: la pedida y sus unidas (C15). */
  fichas: number;
  /** Cuántas filas se vaciaron por tabla (sin datos personales, C12). */
  filas: Record<string, number>;
  puntosPerdidos: number;
  /** Cuentas de la tienda web que se mandaron borrar (CA-P5, C28 y C29). */
  eventosTienda: number;
  /** Pedidos web que se avisaron a la tienda (C30). */
  pedidosTienda: number;
}

/**
 * Anonimiza la ficha y las fichas unidas a ella (C4 a C15, CA-03 a CA-12). No se deshace.
 * Lanza `CLIENTE_NO_EXISTE`, `CLIENTE_VARIOS`, `CLIENTE_YA_ANONIMIZADO`,
 * `CLIENTE_CON_PENDIENTES`, `SALDO_SIN_INFORMAR`, `CONFIRMACION_INVALIDA`,
 * `PEDIDO_NO_CORRESPONDE` y `CUENTA_NO_CORRESPONDE`.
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
    const marcas = { pedidos: datos.pedidosMarcados, cuentas: datos.cuentasMarcadas };
    const r = await revisar(tx, datos.clienteId, marcas, ahora);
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

    // C17 a C26: lo que no está en la ficha.
    const vaciado = await vaciarAlcance(tx, r.alcance, ahora);

    // C7 a C10: lo protegido lo vacía la función de la 0053, que repite los bloqueos.
    const [fila] = await tx.execute<{
      r: { filas: Record<string, number> };
    }>(
      sql`select "erp"."anonimizar_cliente"(
        ${`{${r.ids.join(",")}}`}::uuid[], ${actor.id}::uuid, ${ahora.toISOString()}::timestamptz) as r`,
    );
    const resultado = fila!.r;

    // C2: las solicitudes de estas fichas quedan atendidas.
    // Las que se registraron sin ficha con su documento, también: ya no guardan sus datos (C16).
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

    const sueltas = await atenderSolicitudesSinFichaDe(tx, r.persona.documentos, {
      actorId: actor.id,
      filas: vaciado.pedido_web_sin_ficha + vaciado.garantia_caso,
      ahora,
    });

    await avisarTienda(tx, r.alcance, ahora);
    const pedidosTienda = r.alcance.conFicha.length + r.alcance.sinFicha.length;

    const filas: Record<string, number> = {
      ...resultado.filas,
      ...vaciado,
      puntos_cuenta: puntos.cuentas,
      solicitudes_atendidas: atendidas.length + sueltas,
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
        eventos_tienda: r.alcance.cuentas.avisar.length,
        pedidos_tienda: pedidosTienda,
      },
      ip,
    });
    return {
      fichas: r.ids.length,
      filas,
      puntosPerdidos: puntos.puntosPerdidos,
      eventosTienda: r.alcance.cuentas.avisar.length,
      pedidosTienda,
    };
  });
}

// ------------------------------------------------------------------ Solicitudes sin ficha (C16)

export const esquemaSolicitudSinFicha = z.object({
  documento: z.object({ tipo: z.enum(["1", "4", "6", "7"]), numero: z.string().max(20) }).nullish(),
  correo: z.string().max(200).nullish(),
  casoNumero: z.string().max(20).nullish(),
  canal: z.enum(CANALES_SOLICITUD_CANCELACION),
  verificacion: z.string().max(1000),
  recibidaEl: z.string(),
});
export type EntradaSolicitudSinFicha = z.input<typeof esquemaSolicitudSinFicha>;

/** La ficha viva de ese documento, siguiendo sus fusiones, o nulo si no tiene. */
async function fichaDeDocumento(tx: Tx, d: DocumentoCupon): Promise<string | null> {
  const [f] = await tx.execute<{ id: string }>(sql`
    with recursive cadena(id, siguiente) as (
      select c.id, c.fusionada_en_id from "erp"."cliente" c
        where c.tipo_documento = ${d.tipo} and upper(c.numero_documento) = ${d.numero}
      union
      select c.id, c.fusionada_en_id from "erp"."cliente" c join cadena a on c.id = a.siguiente
    )
    select id from cadena where siguiente is null limit 1`);
  return f?.id ?? null;
}

/**
 * C16: registra la solicitud de quien no tiene ficha, con su documento, su correo o el número de su
 * caso de garantía. Si el documento sí tiene ficha, la solicitud va a la ficha (`clienteId`).
 */
export async function registrarSolicitudSinFicha(
  actor: Actor,
  entrada: EntradaSolicitudSinFicha,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ id: string; venceEl: string; clienteId: string | null }> {
  autorizar(actor, "clientes.cancelar_datos");
  const datos = esquemaSolicitudSinFicha.parse(entrada);
  validarSolicitudCancelacion(datos, diaEnLima(ahora));
  const quien = normalizarSolicitudSinFicha({
    documento: datos.documento ?? null,
    correo: datos.correo ?? null,
    casoNumero: datos.casoNumero ?? null,
  });
  const venceEl = venceSolicitudCancelacion(datos.recibidaEl, PLAZO_CANCELACION_DIAS_HABILES);
  const r = await obtenerDb().transaction(async (tx) => {
    const clienteId = quien.documento ? await fichaDeDocumento(tx, quien.documento) : null;
    if (clienteId) return { clienteId };
    if (quien.casoNumero) {
      const caso = await casoPorNumero(tx, quien.casoNumero);
      if (!caso) {
        throw new ErrorDeNegocio("CASO_NO_EXISTE", "No hay un caso de garantía con ese número.");
      }
      if (caso.clienteId) {
        throw new ErrorDeNegocio(
          "CASO_CON_FICHA",
          "Ese caso es de una venta con cliente: registra la solicitud en su ficha.",
        );
      }
    }
    const [fila] = await tx
      .insert(clienteSolicitudCancelacion)
      .values({
        tipoDocumento: quien.documento?.tipo ?? null,
        numeroDocumento: quien.documento?.numero ?? null,
        correo: quien.correo,
        casoNumero: quien.casoNumero,
        recibidaEl: datos.recibidaEl,
        canal: datos.canal,
        verificacion: datos.verificacion.trim(),
        venceEl,
        registradaPor: actor.id,
        createdAt: ahora,
      })
      .returning({ id: clienteSolicitudCancelacion.id });
    // Sin el documento, el correo ni la verificación: son datos personales (C12).
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "cliente_solicitud_cancelacion",
      entidadId: fila!.id,
      despues: {
        sin_ficha: true,
        canal: datos.canal,
        recibida_el: datos.recibidaEl,
        vence_el: venceEl,
      },
      ip,
    });
    return { id: fila!.id };
  });
  if ("id" in r) return { id: r.id!, venceEl, clienteId: null };
  const deFicha = await registrarSolicitudCancelacion(
    actor,
    {
      clienteId: r.clienteId,
      canal: datos.canal,
      verificacion: datos.verificacion,
      recibidaEl: datos.recibidaEl,
    },
    ip,
    ahora,
  );
  return { ...deFicha, clienteId: r.clienteId };
}

const VACIA = { tipoDocumento: null, numeroDocumento: null, correo: null, casoNumero: null };

/** Atiende las solicitudes sin ficha que se registraron con el documento de una ficha. */
async function atenderSolicitudesSinFichaDe(
  tx: Tx,
  documentos: readonly DocumentoCupon[],
  d: { actorId: string; filas: number; ahora: Date },
): Promise<number> {
  if (documentos.length === 0) return 0;
  const s = clienteSolicitudCancelacion;
  const filas = await tx
    .update(s)
    .set({ ...VACIA, atendidaEn: d.ahora, atendidaPor: d.actorId, filasVaciadas: d.filas })
    .where(
      and(
        isNull(s.clienteId),
        isNull(s.atendidaEn),
        or(
          ...documentos.map((x) =>
            and(eq(s.tipoDocumento, x.tipo), eq(s.numeroDocumento, x.numero.toUpperCase())),
          ),
        ),
      ),
    )
    .returning({ id: s.id });
  return filas.length;
}

export interface SolicitudSinFichaVista extends Omit<SolicitudCancelacionVista, "registradaPor"> {
  registradaPor: string | null;
  /** Nulos los tres al atenderla. */
  documento: DocumentoCupon | null;
  correo: string | null;
  casoNumero: string | null;
  filasVaciadas: number | null;
}

/** Las solicitudes sin ficha: primero las pendientes, por la que vence antes. */
export async function solicitudesSinFicha(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<SolicitudSinFichaVista[]> {
  autorizar(actor, "clientes.cancelar_datos");
  const hoy = diaEnLima(ahora);
  const s = clienteSolicitudCancelacion;
  const filas = await obtenerDb()
    .select({ solicitud: s, registradaPor: usuario.name })
    .from(s)
    .leftJoin(usuario, eq(usuario.id, s.registradaPor))
    .where(isNull(s.clienteId))
    .orderBy(asc(isNotNull(s.atendidaEn)), asc(s.venceEl), asc(s.id))
    .limit(200);
  return filas.map(({ solicitud: f, registradaPor }) => {
    const atendida = f.atendidaEn !== null;
    return {
      id: f.id,
      recibidaEl: f.recibidaEl,
      canal: f.canal,
      verificacion: f.verificacion,
      venceEl: f.venceEl,
      registradaPor,
      atendidaEn: f.atendidaEn,
      estado: estadoSolicitudCancelacion({ vence: f.venceEl, atendida }, hoy),
      diasRestantes: atendida ? 0 : diasHabilesRestantes(f.venceEl, hoy),
      documento:
        f.tipoDocumento && f.numeroDocumento
          ? { tipo: f.tipoDocumento, numero: f.numeroDocumento }
          : null,
      correo: f.correo,
      casoNumero: f.casoNumero,
      filasVaciadas: f.filasVaciadas,
    };
  });
}

async function revisarSinFicha(tx: Tx, solicitudId: string, marcas: Marcas, ahora: Date) {
  const [s] = await tx
    .select()
    .from(clienteSolicitudCancelacion)
    .where(eq(clienteSolicitudCancelacion.id, solicitudId));
  if (!s) throw new ErrorDeNegocio("SOLICITUD_NO_EXISTE", "Esa solicitud no existe.");
  if (s.clienteId) {
    throw new ErrorDeNegocio("SOLICITUD_CON_FICHA", "Esta solicitud se atiende desde su ficha.");
  }
  if (s.atendidaEn) {
    throw new ErrorDeNegocio("SOLICITUD_YA_ATENDIDA", "Esta solicitud ya se atendió.");
  }
  const persona: Persona = {
    clienteIds: [],
    documentos:
      s.tipoDocumento && s.numeroDocumento
        ? [{ tipo: s.tipoDocumento, numero: s.numeroDocumento }]
        : [],
    correos: s.correo ? [s.correo] : [],
    casoNumero: s.casoNumero,
    cuentasDeFicha: [],
  };
  const { pedidos, correos } = await bloquearPedidosWebDePersona(tx, persona);
  const documento = persona.documentos[0];
  const deCorreo = s.correo
    ? await tx
        .select({ id: cliente.id })
        .from(cliente)
        .where(and(isNull(cliente.anonimizadaEn), sql`lower(${cliente.email}) = ${s.correo}`))
        .limit(20)
    : [];
  return {
    persona,
    /** La ficha que se creó con su documento después de registrar la solicitud. */
    fichaId: documento ? await fichaDeDocumento(tx, documento) : null,
    fichasConSuCorreo: deCorreo.map((f) => f.id),
    alcance: await leerAlcance(tx, persona, pedidos, correos, marcas, ahora),
  };
}

export interface PreviaSolicitudSinFicha extends AlcanceCancelacion {
  pendientes: PendienteDeCancelacion[];
  /** Si ya tiene ficha, se atiende desde ella: `anonimizarCliente` cierra también esta. */
  fichaId: string | null;
  /** Fichas con el correo que dio: pueden ser suyas aunque no diera su documento. */
  fichasConSuCorreo: string[];
}

/** Lo que se vaciaría al atender una solicitud sin ficha, sin cambiar nada. */
export async function previaSolicitudSinFicha(
  actor: Actor,
  solicitudId: string,
  ahora: Date = new Date(),
): Promise<PreviaSolicitudSinFicha> {
  autorizar(actor, "clientes.cancelar_datos");
  const id = z.uuid().parse(solicitudId);
  return obtenerDb().transaction(async (tx) => {
    const r = await revisarSinFicha(tx, id, SIN_MARCAS, ahora);
    return {
      pendientes: r.alcance.pendientes,
      fichaId: r.fichaId,
      fichasConSuCorreo: r.fichasConSuCorreo,
      ...(await mostrarAlcance(tx, r.alcance, r.persona.documentos, ahora)),
    };
  });
}

export const esquemaAtenderSinFicha = esquemaAnonimizar
  .omit({ clienteId: true, saldoInformado: true })
  .extend({ solicitudId: z.uuid() });
export type EntradaAtenderSinFicha = z.input<typeof esquemaAtenderSinFicha>;

/**
 * Atiende una solicitud sin ficha (CA-19, CA-39): vacía sus pedidos web, sus cupones y el contacto
 * de su caso, avisa a la tienda y borra los datos de la propia solicitud. No se deshace.
 */
export async function atenderSolicitudSinFicha(
  actor: Actor,
  entrada: EntradaAtenderSinFicha,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ filas: Record<string, number>; eventosTienda: number; pedidosTienda: number }> {
  autorizar(actor, "clientes.cancelar_datos");
  const datos = esquemaAtenderSinFicha.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const marcas = { pedidos: datos.pedidosMarcados, cuentas: datos.cuentasMarcadas };
    const { alcance, fichaId } = await revisarSinFicha(tx, datos.solicitudId, marcas, ahora);
    if (fichaId) {
      throw new ErrorDeNegocio(
        "SOLICITUD_CON_FICHA",
        "Esta persona ya tiene ficha: anonimízala desde ahí y esta solicitud quedará atendida.",
      );
    }
    validarCancelacion({
      // Sin ficha no hay notas de crédito que informar: quedan los pendientes y la confirmación.
      ficha: { tipoDocumento: "1", anonimizada: false, fusionadaEnId: null },
      pendientes: alcance.pendientes,
      saldoNotas: "0.00",
      saldoInformado: false,
      confirmacion: datos.confirmacion,
    });
    const filas = await vaciarAlcance(tx, alcance, ahora);
    const [atendida] = await tx
      .update(clienteSolicitudCancelacion)
      .set({
        ...VACIA,
        atendidaEn: ahora,
        atendidaPor: actor.id,
        filasVaciadas: filas.pedido_web_sin_ficha + filas.garantia_caso,
      })
      .where(
        and(
          eq(clienteSolicitudCancelacion.id, datos.solicitudId),
          isNull(clienteSolicitudCancelacion.atendidaEn),
        ),
      )
      .returning({ id: clienteSolicitudCancelacion.id });
    // Otra persona la atendió mientras tanto: se deshace todo.
    if (!atendida) {
      throw new ErrorDeNegocio("SOLICITUD_YA_ATENDIDA", "Esta solicitud ya se atendió.");
    }
    await avisarTienda(tx, alcance, ahora);
    const eventosTienda = alcance.cuentas.avisar.length;
    const pedidosTienda = alcance.sinFicha.length;
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anonimizar",
      entidad: "cliente_solicitud_cancelacion",
      entidadId: datos.solicitudId,
      despues: { filas, eventos_tienda: eventosTienda, pedidos_tienda: pedidosTienda },
      ip,
    });
    return { filas, eventosTienda, pedidosTienda };
  });
}
