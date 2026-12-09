// Servicios de las aprobaciones de un pedido por mensaje (docs/modulos/pedidos-mensaje.md,
// sección 15): pedirlas desde el pedido, responderlas de forma remota y leer su estado. El
// pedido no pasa a `esperando_pago` sin ellas (lo exige `enviarAPago`).
// Orden de los candados: pedido → aprobaciones.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  aprobacion,
  existencia,
  pedidoMensaje,
  pedidoMensajeLinea,
  usuario,
} from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { aTexto, monto, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { leerPoliticaDescuento, requisitosDeLinea } from "../ventas/servicio-lineas";
import type { RequisitosLinea } from "../ventas/servicio-lineas";
import {
  aprobadorRequerido,
  validarAprobadorDePedido,
  venceEnSolicitudPedido,
} from "./aprobaciones";
import {
  aprobacionesDelPedido,
  coincideConLinea,
  estadoDeLaFila,
  type FilaAprobacionPedido,
} from "./aprobaciones-db";
import { autorizarSobrePedido, bloquearPedido } from "./servicio-pedidos";

type TipoAprobacionPedido = "descuento_sobre_tope" | "venta_bajo_costo";

type LineaGuardada = typeof pedidoMensajeLinea.$inferSelect;

function requisitosGuardados(
  l: LineaGuardada,
  politica: Awaited<ReturnType<typeof leerPoliticaDescuento>>,
  costoPromedio: string | null,
): RequisitosLinea {
  return requisitosDeLinea(
    {
      bruto: aTexto(sumar(monto(l.total), monto(l.descuento))),
      descuento: l.descuento,
      valorUnitario: l.valorUnitario,
    },
    // La aprobación del pedido es remota: la da una encargada (o el admin si es más alto).
    { politica, hayOtraEncargada: true, costoPromedio },
  );
}

function tiposDe(r: RequisitosLinea): TipoAprobacionPedido[] {
  const tipos: TipoAprobacionPedido[] = [];
  if (r.descuento !== "ninguna") tipos.push("descuento_sobre_tope");
  if (r.bajoCosto) tipos.push("venta_bajo_costo");
  return tipos;
}

function motivoDeLinea(l: LineaGuardada): string | null {
  if (!l.descuentoMotivo) return null;
  return l.descuentoMotivoTexto
    ? `${l.descuentoMotivo}: ${l.descuentoMotivoTexto}`
    : l.descuentoMotivo;
}

export interface SolicitudesPedidas {
  /** Solo las filas nuevas; vacío si todo lo necesario ya estaba pedido o aprobado. */
  aprobacionIds: string[];
}

/**
 * Pide la aprobación de lo que necesita cada línea del pedido (descuento sobre el tope, venta
 * bajo costo): una solicitud remota por cada cosa, que espera 3 horas. No duplica lo que ya
 * está pedido o aprobado para la línea tal como está. Lanza `CLIENTE_REQUERIDO`, `SIN_LINEAS`,
 * `TRANSICION_INVALIDA` y `APROBACION_INNECESARIA`.
 */
export async function pedirAprobacionesPedido(
  actor: Actor,
  pedidoId: string,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<SolicitudesPedidas> {
  const ahora = opciones.ahora ?? new Date();
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizarSobrePedido(actor, "pedidos.crear", p, ahora);
    if (p.estado !== "nuevo") {
      throw new ErrorDeNegocio(
        "TRANSICION_INVALIDA",
        `Un pedido ${p.estado} ya no pide aprobaciones.`,
      );
    }
    if (!p.clienteId) {
      throw new ErrorDeNegocio(
        "CLIENTE_REQUERIDO",
        "Elige la cliente antes de pedir la aprobación: vale para esa cliente.",
      );
    }
    const lineas = await tx
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, pedidoId))
      .orderBy(pedidoMensajeLinea.createdAt, pedidoMensajeLinea.id);
    if (lineas.length === 0) throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");

    const costos = await tx
      .select({ skuId: existencia.skuId, costoPromedio: existencia.costoPromedio })
      .from(existencia)
      .where(
        and(
          eq(existencia.almacenId, p.almacenOrigenId),
          inArray(
            existencia.skuId,
            lineas.map((l) => l.skuId),
          ),
        ),
      );
    const costoDe = new Map(costos.map((c) => [c.skuId, c.costoPromedio]));
    const politica = await leerPoliticaDescuento(tx);
    const existentes = await aprobacionesDelPedido(tx, pedidoId);

    let necesitaAlgo = false;
    const nuevas: (typeof aprobacion.$inferInsert)[] = [];
    for (const l of lineas) {
      for (const tipo of tiposDe(requisitosGuardados(l, politica, costoDe.get(l.skuId) ?? null))) {
        necesitaAlgo = true;
        const yaEsta = existentes.some(
          (f) =>
            f.tipo === tipo &&
            ["aprobada", "pendiente"].includes(estadoDeLaFila(f, ahora)) &&
            coincideConLinea(f, l, p.clienteId, ahora),
        );
        if (yaEsta) continue;
        nuevas.push({
          tipo,
          estado: "pendiente",
          canal: "remota",
          pedidoId,
          solicitadoPor: actor.id,
          motivo: motivoDeLinea(l),
          skuId: l.skuId,
          cantidad: l.cantidad,
          precioUnitario: l.precioUnitario,
          totalLinea: l.total,
          clienteId: p.clienteId,
          venceEn: venceEnSolicitudPedido(ahora),
          fecha: ahora,
          createdAt: ahora,
          updatedAt: ahora,
        });
      }
    }
    if (!necesitaAlgo) {
      throw new ErrorDeNegocio(
        "APROBACION_INNECESARIA",
        "Este pedido no necesita aprobación de descuento ni de venta bajo costo.",
      );
    }
    if (nuevas.length === 0) return { aprobacionIds: [] };
    const filas = await tx.insert(aprobacion).values(nuevas).returning({ id: aprobacion.id });
    for (const f of filas) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: { canal: "remota", pedidoId },
        ip,
      });
    }
    return { aprobacionIds: filas.map((f) => f.id) };
  });
}

const esquemaIds = z.array(z.uuid()).min(1).max(100);
const esquemaRespuesta = z.object({
  aprobar: z.boolean(),
  /** Al rechazar, lo que lee quien armó el pedido. */
  motivo: z.string().trim().max(200).nullish(),
});

/**
 * Aprueba o rechaza solicitudes de un mismo pedido, todo o nada. Aprueba el admin (venta bajo
 * costo, descuento sobre el tope de encargada) o la encargada de la tienda del almacén de
 * salida (descuento hasta su tope); nadie aprueba lo que pidió. Lanza `SOLICITUD_NO_EXISTE`,
 * `SOLICITUD_VENCIDA`, `SOLICITUD_RESPONDIDA`, `AUTOAPROBACION` o `ErrorNoAutorizado`.
 */
export async function responderAprobacionPedido(
  actor: Actor,
  aprobacionIds: readonly string[],
  datos: z.input<typeof esquemaRespuesta>,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<void> {
  const ids = [...new Set(esquemaIds.parse(aprobacionIds))];
  const respuesta = esquemaRespuesta.parse(datos);
  const ahora = opciones.ahora ?? new Date();
  await obtenerDb().transaction(async (tx) => {
    const noExiste = () => new ErrorDeNegocio("SOLICITUD_NO_EXISTE", "Esa solicitud no existe.");
    // Primero el pedido (así se respeta el orden de los candados), luego las filas.
    const pedidos = await tx
      .selectDistinct({ pedidoId: aprobacion.pedidoId })
      .from(aprobacion)
      .where(inArray(aprobacion.id, ids));
    const [unico] = pedidos;
    if (pedidos.length !== 1 || !unico?.pedidoId) throw noExiste();
    const p = await bloquearPedido(tx, unico.pedidoId);
    const filas: FilaAprobacionPedido[] = await tx
      .select()
      .from(aprobacion)
      .where(and(inArray(aprobacion.id, ids), eq(aprobacion.pedidoId, p.id)))
      .orderBy(asc(aprobacion.id))
      .for("update");
    if (filas.length !== ids.length || filas.some((f) => f.canal !== "remota")) throw noExiste();

    const lineas = await tx
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, p.id));
    const politica = await leerPoliticaDescuento(tx);
    for (const f of filas) {
      const estado = estadoDeLaFila(f, ahora);
      if (estado === "vencida") {
        throw new ErrorDeNegocio(
          "SOLICITUD_VENCIDA",
          "La solicitud venció o el pedido cambió: pídela de nuevo.",
        );
      }
      if (estado !== "pendiente") {
        throw new ErrorDeNegocio("SOLICITUD_RESPONDIDA", "Esa solicitud ya fue respondida.");
      }
      const linea = lineas.find((l) => coincideConLinea(f, l, p.clienteId, ahora));
      if (!linea) {
        throw new ErrorDeNegocio(
          "SOLICITUD_VENCIDA",
          "La solicitud venció o el pedido cambió: pídela de nuevo.",
        );
      }
      // Quién debe aprobarla: la venta bajo costo, el admin; el descuento, según su tamaño.
      const requerido =
        aprobadorRequerido({
          descuento:
            f.tipo === "descuento_sobre_tope"
              ? requisitosGuardados(linea, politica, null).descuento
              : "ninguna",
          bajoCosto: f.tipo === "venta_bajo_costo",
        }) ?? "encargada";
      validarAprobadorDePedido({
        requerido,
        aprobador: actor,
        solicitanteId: f.solicitadoPor,
        localId: p.localOrigenId,
        ahora,
      });
    }

    await tx
      .update(aprobacion)
      .set({
        estado: respuesta.aprobar ? "aprobada" : "rechazada",
        aprobadoPor: actor.id,
        respondidaEn: ahora,
        // Al rechazar, el motivo es el del rechazo (lo lee quien armó el pedido).
        ...(respuesta.aprobar ? {} : { motivo: respuesta.motivo ?? null }),
        updatedAt: ahora,
      })
      .where(
        inArray(
          aprobacion.id,
          filas.map((f) => f.id),
        ),
      );
    for (const f of filas) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: respuesta.aprobar ? "aprobar" : "rechazar",
        entidad: "aprobacion",
        entidadId: f.id,
        despues: {
          tipo: f.tipo,
          canal: "remota",
          pedidoId: p.id,
          motivo: respuesta.motivo ?? null,
        },
        ip,
      });
    }
  });
}

export interface AprobacionDelPedido {
  id: string;
  tipo: TipoAprobacionPedido;
  skuId: string;
  /** Pendiente, aprobada, rechazada o vencida (una pendiente que pasó su plazo ya es vencida). */
  estado: "pendiente" | "aprobada" | "rechazada" | "vencida";
  /** La aprobación sirve para la línea tal como está hoy. */
  vale: boolean;
  cantidad: number;
  totalLinea: string;
  motivo: string | null;
  solicitadoPorNombre: string;
  aprobadoPorNombre: string | null;
  venceEn: Date | null;
  respondidaEn: Date | null;
  fecha: Date;
}

/** Las solicitudes de un pedido y si siguen valiendo; para el detalle (entrega 3). */
export async function listarAprobacionesPedido(
  actor: Actor,
  pedidoId: string,
): Promise<AprobacionDelPedido[]> {
  const ahora = new Date();
  const db = obtenerDb();
  const [p] = await db
    .select({
      atendidoPor: pedidoMensaje.atendidoPor,
      clienteId: pedidoMensaje.clienteId,
      localRecojoId: pedidoMensaje.localRecojoId,
      localOrigenId: almacen.localId,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.id, pedidoId));
  if (!p) throw new ErrorDeNegocio("PEDIDO_NO_ENCONTRADO", "No se encontró el pedido.");
  autorizarSobrePedido(actor, "pedidos.ver", p, ahora);
  const filas = await db
    .select()
    .from(aprobacion)
    .where(eq(aprobacion.pedidoId, pedidoId))
    .orderBy(asc(aprobacion.fecha), asc(aprobacion.id));
  const idsUsuarios = [
    ...new Set(
      filas.flatMap((f) => (f.aprobadoPor ? [f.solicitadoPor, f.aprobadoPor] : [f.solicitadoPor])),
    ),
  ];
  const nombres = new Map(
    idsUsuarios.length === 0
      ? []
      : (
          await db
            .select({ id: usuario.id, nombre: usuario.name })
            .from(usuario)
            .where(inArray(usuario.id, idsUsuarios))
        ).map((u) => [u.id, u.nombre]),
  );
  const lineas = await db
    .select()
    .from(pedidoMensajeLinea)
    .where(eq(pedidoMensajeLinea.pedidoId, pedidoId));
  return filas.flatMap((fila) => {
    if (!fila.skuId || fila.cantidad === null || fila.totalLinea === null) return [];
    if (fila.tipo !== "descuento_sobre_tope" && fila.tipo !== "venta_bajo_costo") return [];
    const estado = estadoDeLaFila(fila, ahora);
    return [
      {
        id: fila.id,
        tipo: fila.tipo,
        skuId: fila.skuId,
        estado,
        vale:
          estado === "aprobada" &&
          lineas.some((l) => coincideConLinea(fila, l, p.clienteId, ahora)),
        cantidad: fila.cantidad,
        totalLinea: fila.totalLinea,
        motivo: fila.motivo,
        solicitadoPorNombre: nombres.get(fila.solicitadoPor) ?? "",
        aprobadoPorNombre: fila.aprobadoPor ? (nombres.get(fila.aprobadoPor) ?? null) : null,
        venceEn: fila.venceEn,
        respondidaEn: fila.respondidaEn,
        fecha: fila.fecha,
      },
    ];
  });
}
