// Unir dos fichas duplicadas (docs/modulos/clientes.md, sección 13; aprobada por Andrés el
// 2026-12-16). Solo `admin` (`clientes.fusionar`). Todo en una transacción: se bloquean las dos
// fichas, se revisan las reglas de `fusion.ts`, se mueve lo inmutable con la función de la 0050 y
// lo demás con las funciones de cada módulo, y queda la fila de `cliente_fusion` con lo movido.
import { obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteContactoHistorial,
  clienteFusion,
  clienteVinculoWeb,
} from "@aspire/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { moverTareasDeCliente } from "../crm/servicio-tareas";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import { moverUsosDeCuponDeCliente } from "../cupones/cliente-cupones";
import { ErrorDeNegocio } from "../errores";
import { pedidosAbiertosDeClientes } from "../pedidos/cliente-pedidos";
import {
  canjesReservadosDeClientes,
  completarFusionPuntos,
  cuentaParaFusion,
} from "../puntos/servicio-fusion";
import {
  moverPedidosWebDeCliente,
  pedidosWebAbiertosDeClientes,
} from "../tienda/cliente-pedidos-web";
import {
  aprobacionesPendientesDeClientes,
  comprasDeCliente,
  moverAprobacionesDeCliente,
} from "../ventas/cliente-ventas";
import {
  datosDeContactoFusion,
  fichaQueQuedaPropuesta,
  planPuntosFusion,
  planVinculoFusion,
  validarFusion,
  validarMotivoFusion,
  type CampoContactoFusion,
  type FichaParaFusion,
  type PendienteDeFusion,
} from "./fusion";
import { columnasDeBusqueda } from "./reglas";

const eleccion = z.enum(["destino", "origen"]);
export const esquemaFusion = z.object({
  origenId: z.uuid(),
  destinoId: z.uuid(),
  motivo: z.string().max(1000),
  elecciones: z
    .object({ telefono: eleccion, correo: eleccion, direccion: eleccion })
    .partial()
    .optional(),
});
export type EntradaFusion = z.input<typeof esquemaFusion>;

/** Columna de `cliente` y campo del historial de contacto de cada dato (F13, regla 22). */
const COLUMNA: Record<CampoContactoFusion, "telefono" | "email" | "direccion"> = {
  telefono: "telefono",
  correo: "email",
  direccion: "direccion",
};

async function fichaBloqueada(tx: Tx, id: string): Promise<FichaParaFusion> {
  const [f] = await tx
    .select({
      id: cliente.id,
      tipoDocumento: cliente.tipoDocumento,
      numeroDocumento: cliente.numeroDocumento,
      activo: cliente.activo,
      fusionadaEnId: cliente.fusionadaEnId,
      creadoEn: cliente.createdAt,
      telefono: cliente.telefono,
      correo: cliente.email,
      direccion: cliente.direccion,
    })
    .from(cliente)
    .where(eq(cliente.id, id))
    .for("update");
  if (!f) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "No encontramos esa ficha de cliente.");
  const [vinculo] = await tx
    .select({ web: clienteVinculoWeb.clienteWebId })
    .from(clienteVinculoWeb)
    .where(and(eq(clienteVinculoWeb.clienteId, id), isNull(clienteVinculoWeb.desvinculadoEn)));
  return {
    ...f,
    tipoDocumento: f.tipoDocumento,
    compras: await comprasDeCliente(tx, id),
    vinculoWeb: vinculo?.web ?? null,
  };
}

async function pendientesDe(tx: Tx, ids: string[], ahora: Date): Promise<PendienteDeFusion[]> {
  const pendientes: PendienteDeFusion[] = [];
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

export interface ResultadoFusion {
  fusionId: string;
  destinoId: string;
  /** Cuántas filas pasaron, por tabla (sin datos personales). */
  movidos: Record<string, number>;
}

/** Une la ficha `origenId` en `destinoId` (F1 a F23). */
export async function fusionarClientes(
  actor: Actor,
  entrada: EntradaFusion,
  ip: string | null = null,
): Promise<ResultadoFusion> {
  autorizar(actor, "clientes.fusionar");
  const datos = esquemaFusion.parse(entrada);
  const motivo = validarMotivoFusion(datos.motivo);
  return obtenerDb().transaction(async (tx) => {
    const ahora = new Date();
    // Siempre en el mismo orden, para que dos fusiones cruzadas no se traben (FC-19).
    const [primero, segundo] = [datos.origenId, datos.destinoId].sort();
    const bloqueadas = new Map<string, FichaParaFusion>();
    for (const id of new Set([primero!, segundo!]))
      bloqueadas.set(id, await fichaBloqueada(tx, id));
    const origen = bloqueadas.get(datos.origenId)!;
    const destino = bloqueadas.get(datos.destinoId)!;
    validarFusion({
      origen,
      destino,
      pendientes: await pendientesDe(tx, [origen.id, destino.id], ahora),
    });

    const cuentaOrigen = await cuentaParaFusion(tx, origen.id, ahora);
    const cuentaDestino = await cuentaParaFusion(tx, destino.id, ahora);
    const planPuntos = planPuntosFusion({ origen: cuentaOrigen, destino: cuentaDestino });
    const conAmbasCuentas = planPuntos.accion === "mover_movimientos";

    // Lo inmutable: ventas, pedidos por chat, contactos del CRM, movimientos de puntos, vínculo
    // web y códigos (función SECURITY DEFINER de la 0050).
    const [fila] = await tx.execute<{ movidos: Record<string, string[]> }>(
      sql`select "erp"."fusionar_cliente_mover"(
        ${origen.id}::uuid, ${destino.id}::uuid,
        ${conAmbasCuentas ? cuentaOrigen!.id : null}::uuid,
        ${conAmbasCuentas ? cuentaDestino!.id : null}::uuid) as movidos`,
    );
    const movidos: Record<string, string[]> = { ...(fila?.movidos ?? {}) };
    movidos.pedido_web = await moverPedidosWebDeCliente(tx, origen.id, destino.id);
    movidos.cupon_uso = await moverUsosDeCuponDeCliente(tx, origen.id, destino.id);
    movidos.aprobacion = await moverAprobacionesDeCliente(tx, origen.id, destino.id);
    // Tareas del CRM pendientes (crm.md, S28): pasan a la que queda o se descartan si chocan.
    const tareas = await moverTareasDeCliente(tx, {
      origenId: origen.id,
      destinoId: destino.id,
      usuarioId: actor.id,
      ahora,
    });
    movidos.crm_tarea = tareas.movidas;
    movidos.crm_tarea_descartada = tareas.descartadas;
    Object.assign(
      movidos,
      await completarFusionPuntos(tx, {
        ...planPuntos,
        origen: cuentaOrigen,
        destino: cuentaDestino,
        destinoClienteId: destino.id,
        actorId: actor.id,
        ahora,
      }),
    );
    // Vínculo web: la función ya lo movió; esto solo confirma la regla pura (F12).
    planVinculoFusion({ origen: origen.vinculoWeb, destino: destino.vinculoWeb });

    // Contacto de la ficha que queda (F13), con su historial.
    const contacto = datosDeContactoFusion({
      destino,
      origen,
      ...(datos.elecciones ? { elecciones: datos.elecciones } : {}),
    });
    if (contacto.cambian.length > 0) {
      await tx.insert(clienteContactoHistorial).values(
        contacto.cambian.map((campo) => ({
          clienteId: destino.id,
          campo: COLUMNA[campo],
          valorAnterior: destino[campo],
          valorNuevo: contacto.datos[campo],
          origen: "erp" as const,
          cambiadoPor: actor.id,
          cambiadoEn: ahora,
        })),
      );
      const [actual] = await tx
        .select({ nombre: cliente.nombre })
        .from(cliente)
        .where(eq(cliente.id, destino.id));
      const busqueda = columnasDeBusqueda(actual!.nombre, contacto.datos.telefono);
      await tx
        .update(cliente)
        .set({
          telefono: contacto.datos.telefono,
          email: contacto.datos.correo,
          direccion: contacto.datos.direccion,
          telefonoNormalizado: busqueda.telefonoNormalizado,
          actualizadoPor: actor.id,
          updatedAt: ahora,
        })
        .where(eq(cliente.id, destino.id));
    }

    // La ficha absorbida (F15): la función ya la desactivó y la unió; aquí pierde su lista.
    await tx
      .update(cliente)
      .set({
        listaPrecioId: null,
        actualizadoPor: actor.id,
        updatedAt: ahora,
      })
      .where(eq(cliente.id, origen.id));

    const [registro] = await tx
      .insert(clienteFusion)
      .values({
        origenId: origen.id,
        destinoId: destino.id,
        motivo,
        movidos,
        fusionadoPor: actor.id,
        fusionadoEn: ahora,
      })
      .returning({ id: clienteFusion.id });
    const cuentas = Object.fromEntries(Object.entries(movidos).map(([t, ids]) => [t, ids.length]));
    // F19: sin teléfono, correo, dirección ni fecha de nacimiento; solo ids y cuántas filas.
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "fusionar",
      entidad: "cliente",
      entidadId: destino.id,
      despues: {
        origen_id: origen.id,
        destino_id: destino.id,
        fusion_id: registro!.id,
        movidos: cuentas,
        contacto_cambiado: contacto.cambian,
      },
      ip,
    });
    return { fusionId: registro!.id, destinoId: destino.id, movidos: cuentas };
  });
}

/** La ficha que recibió a esta (F16), o `null` si no fue absorbida. Sigue la cadena. */
export async function fichaQueRecibio(
  db: Tx | ReturnType<typeof obtenerDb>,
  clienteId: string,
): Promise<{ id: string; nombre: string; tipoDocumento: string; numeroDocumento: string } | null> {
  let actual = clienteId;
  for (let saltos = 0; saltos < 20; saltos++) {
    const [f] = await db
      .select({ fusionadaEnId: cliente.fusionadaEnId })
      .from(cliente)
      .where(eq(cliente.id, actual));
    if (!f?.fusionadaEnId) break;
    actual = f.fusionadaEnId;
  }
  if (actual === clienteId) return null;
  const [destino] = await db
    .select({
      id: cliente.id,
      nombre: cliente.nombre,
      tipoDocumento: cliente.tipoDocumento,
      numeroDocumento: cliente.numeroDocumento,
    })
    .from(cliente)
    .where(eq(cliente.id, actual));
  return destino ?? null;
}

/** Lo que la pantalla «Unir con otra ficha» muestra de cada ficha (13.5). */
export interface FichaEnFusion {
  id: string;
  tipoDocumento: string;
  numeroDocumento: string;
  nombre: string;
  activo: boolean;
  compras: number;
  /** Puntos disponibles, o `null` si no está en el programa. */
  puntos: number | null;
  vinculoWeb: boolean;
  telefono: string | null;
  correo: string | null;
  direccion: string | null;
}

export interface PreviaFusion {
  a: FichaEnFusion;
  b: FichaEnFusion;
  /** La ficha que la pantalla propone que quede (F2). */
  propuestaDestinoId: string;
  /** Por qué no se pueden unir, o `null` (F4 a F9). Con la propuesta como ficha que queda. */
  bloqueo: { codigo: string; mensaje: string } | null;
}

/** Las dos fichas lado a lado, sin cambiar nada (`clientes.fusionar`). */
export async function previaFusion(actor: Actor, aId: string, bId: string): Promise<PreviaFusion> {
  autorizar(actor, "clientes.fusionar");
  const ids = z.tuple([z.uuid(), z.uuid()]).parse([aId, bId]);
  return obtenerDb().transaction(async (tx) => {
    const ahora = new Date();
    const vista = async (id: string): Promise<{ ficha: FichaParaFusion; vista: FichaEnFusion }> => {
      const ficha = await fichaBloqueada(tx, id);
      const [extra] = await tx
        .select({ nombre: cliente.nombre })
        .from(cliente)
        .where(eq(cliente.id, id));
      const cuenta = await cuentaParaFusion(tx, id, ahora);
      return {
        ficha,
        vista: {
          id,
          tipoDocumento: ficha.tipoDocumento,
          numeroDocumento: ficha.numeroDocumento,
          nombre: extra?.nombre ?? "",
          activo: ficha.activo,
          compras: ficha.compras,
          puntos: cuenta?.inscrita ? cuenta.saldo : null,
          vinculoWeb: ficha.vinculoWeb !== null,
          telefono: ficha.telefono,
          correo: ficha.correo,
          direccion: ficha.direccion,
        },
      };
    };
    const [primero, segundo] = [...ids].sort();
    const porId = new Map([
      [primero!, await vista(primero!)],
      [segundo!, await vista(segundo!)],
    ]);
    const a = porId.get(ids[0])!;
    const b = porId.get(ids[1])!;
    const propuestaDestinoId = fichaQueQuedaPropuesta(a.ficha, b.ficha);
    const [destino, origen] = propuestaDestinoId === a.ficha.id ? [a, b] : [b, a];
    let bloqueo: PreviaFusion["bloqueo"] = null;
    try {
      validarFusion({
        origen: origen.ficha,
        destino: { ...destino.ficha, activo: true },
        pendientes: await pendientesDe(tx, [a.ficha.id, b.ficha.id], ahora),
      });
    } catch (error) {
      if (!(error instanceof ErrorDeNegocio)) throw error;
      bloqueo = { codigo: error.codigo, mensaje: error.message };
    }
    return { a: a.vista, b: b.vista, propuestaDestinoId, bloqueo };
  });
}

/** Si la ficha fue absorbida: a cuál, cuándo y quién (F15, aviso de la ficha). `clientes.ver`. */
export async function leerFusionDeFicha(
  actor: Actor,
  id: string,
): Promise<{ destinoId: string; destinoNombre: string; fusionadoEn: Date } | null> {
  autorizar(actor, "clientes.ver");
  const db = obtenerDb();
  const [f] = await db
    .select({
      destinoId: clienteFusion.destinoId,
      destinoNombre: cliente.nombre,
      fusionadoEn: clienteFusion.fusionadoEn,
    })
    .from(clienteFusion)
    .innerJoin(cliente, eq(cliente.id, clienteFusion.destinoId))
    .where(eq(clienteFusion.origenId, z.uuid().parse(id)));
  return f ?? null;
}
