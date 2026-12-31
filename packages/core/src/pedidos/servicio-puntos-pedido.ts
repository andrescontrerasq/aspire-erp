// Canje de puntos en el pedido por chat (docs/modulos/puntos.md, regla 18; entrega 7.1c-3): pedir
// y confirmar el código y quitar el canje mientras el pedido está nuevo. El tope se mide con las
// líneas guardadas del pedido, no con lo que mande la pantalla; enviar a pago lo vuelve a validar
// y la edición lo revisa (PP-8). La tienda del permiso «L» es la del pedido.
import { obtenerDb } from "@aspire/db";
import { almacen, pedidoMensaje, pedidoMensajeLinea } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { localesPermitidos, type Accion, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import {
  confirmarCodigoCanje,
  inscribirEnPuntos,
  liberarCanjesDelPedido,
  pedirCodigoCanje,
  type ContextoPuntos,
} from "../puntos/servicio";
import { puntosParaCaja, type PuntosEnCaja } from "../puntos/servicio-caja";
import {
  canjeEsDelPedido,
  canjeReservadoDelPedido,
  canjeVigenteDelPedido,
  codigoPendienteDelPedido,
  type CanjeDePedido,
} from "../puntos/servicio-pedido";
import type { ClavesCodigos } from "../tienda/mis-compras";
import { autorizarSobrePedido } from "./acceso";
import { bloquearPedido } from "./servicio-pedidos";

type LocalesDelPedido = { localOrigenId: string | null; localRecojoId: string | null };

/** La tienda desde la que se actúa: la del pedido que sea del usuario (permiso «L»). */
function contextoDelPedido(
  actor: Actor,
  p: LocalesDelPedido,
  ip: string | null,
  accion: Accion = "puntos.canjear",
): ContextoPuntos {
  const locales = localesPermitidos(actor, accion);
  if (locales === "todos") return { ip };
  const propio = [p.localOrigenId, p.localRecojoId].find((id) => id && locales.includes(id));
  return { localId: propio ?? p.localOrigenId ?? "", ip };
}

/** Lee el pedido, revisa que sea nuevo, con cliente, y que el usuario lo atienda. */
async function pedidoNuevo(actor: Actor, pedidoId: string, ahora: Date) {
  const id = z.uuid().parse(pedidoId);
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, id);
    autorizarSobrePedido(actor, "pedidos.crear", p, ahora);
    if (p.estado !== "nuevo") {
      throw new ErrorDeNegocio(
        "PEDIDO_NO_EDITABLE",
        "Los puntos se canjean mientras el pedido está nuevo, antes de enviarlo a pago.",
      );
    }
    if (!p.clienteId) {
      throw new ErrorDeNegocio("CLIENTE_REQUERIDO", "Elige al cliente para usar sus puntos.");
    }
    const lineas = await tx
      .select({ total: pedidoMensajeLinea.total })
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, id));
    const reservado = await canjeReservadoDelPedido(tx, id);
    return { p, clienteId: p.clienteId, productos: lineas.map((l) => l.total), reservado };
  });
}

/**
 * Pide el código del canje para el pedido (regla 17): el tope se mide con sus líneas guardadas
 * (después del cupón, sin el envío). Un pedido tiene un solo canje: para cambiarlo, se quita antes.
 */
export async function pedirCodigoCanjeEnPedido(
  actor: Actor,
  datos: { pedidoId: string; puntos: number },
  ip: string | null,
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<{ canjeId: string; correo: string; monto: string; puntos: number }> {
  const ahora = opciones.ahora ?? new Date();
  const { p, clienteId, productos, reservado } = await pedidoNuevo(actor, datos.pedidoId, ahora);
  if (reservado) {
    throw new ErrorDeNegocio(
      "PUNTOS_YA_CANJEADO",
      "El pedido ya tiene un canje de puntos: quítalo para pedir otro.",
    );
  }
  if (productos.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto antes de canjear.");
  }
  return pedirCodigoCanje(
    actor,
    { clienteId, puntos: datos.puntos, productos, destino: { tipo: "pedido_mensaje", id: p.id } },
    contextoDelPedido(actor, p, ip),
    opciones,
  );
}

/** Confirma el código: los puntos quedan reservados para el pedido hasta pagarlo o soltarlos. */
export async function confirmarCodigoCanjeEnPedido(
  actor: Actor,
  datos: { pedidoId: string; canjeId: string; codigo: string },
  ip: string | null,
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<{ puntos: number; monto: string }> {
  const ahora = opciones.ahora ?? new Date();
  const { p, reservado } = await pedidoNuevo(actor, datos.pedidoId, ahora);
  if (reservado) {
    throw new ErrorDeNegocio(
      "PUNTOS_YA_CANJEADO",
      "El pedido ya tiene un canje de puntos: quítalo para pedir otro.",
    );
  }
  const canjeId = z.uuid().parse(datos.canjeId);
  if (!(await canjeEsDelPedido(obtenerDb(), canjeId, p.id))) {
    throw new ErrorDeNegocio("PUNTOS_CANJE_NO_ENCONTRADO", "Ese código es de otro pedido.");
  }
  const r = await confirmarCodigoCanje(
    actor,
    { canjeId, codigo: datos.codigo },
    contextoDelPedido(actor, p, ip),
    opciones,
  );
  return r;
}

/** Quita el canje del pedido nuevo (la cliente ya no quiere usar sus puntos). */
export async function liberarCanjeDelPedido(
  actor: Actor,
  pedidoId: string,
  ip: string | null,
): Promise<void> {
  const id = z.uuid().parse(pedidoId);
  const ahora = new Date();
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, id);
    autorizarSobrePedido(actor, "pedidos.crear", p, ahora);
    if (p.estado !== "nuevo") {
      throw new ErrorDeNegocio(
        "PEDIDO_NO_EDITABLE",
        "El canje ya se envió a pago con el pedido: cancela el pedido para soltar los puntos.",
      );
    }
    const liberados = await liberarCanjesDelPedido(tx, { pedidoMensajeId: id }, ahora);
    if (liberados > 0) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "pedido_mensaje",
        entidadId: id,
        despues: { canjeLiberado: true },
        ip,
      });
    }
  });
}

export interface PuntosDelPedido extends PuntosEnCaja {
  /** El canje reservado en el pedido, o `null`. */
  canje: CanjeDePedido | null;
  /** El código enviado y aún sin confirmar (vence a los 10 minutos), o `null`. */
  codigoPendiente: CanjeDePedido | null;
}

/**
 * Los puntos del cliente del pedido nuevo, para el formulario del chat (entrega 7.1d-c): estado,
 * saldo y cuánto puede canjear con las líneas guardadas. `null` si el rol no los ve, el pedido no
 * es nuevo o no tiene cliente. Solo lee: enviar a pago vuelve a validar el canje.
 */
export async function puntosParaPedido(
  actor: Actor,
  pedidoId: string,
  ahora: Date = new Date(),
): Promise<PuntosDelPedido | null> {
  const id = z.uuid().parse(pedidoId);
  const db = obtenerDb();
  const [p] = await db
    .select({
      estado: pedidoMensaje.estado,
      clienteId: pedidoMensaje.clienteId,
      atendidoPor: pedidoMensaje.atendidoPor,
      localRecojoId: pedidoMensaje.localRecojoId,
      localOrigenId: almacen.localId,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.id, id));
  if (!p || p.estado !== "nuevo" || !p.clienteId) return null;
  autorizarSobrePedido(actor, "pedidos.ver", p, ahora);
  const lineas = await db
    .select({ total: pedidoMensajeLinea.total })
    .from(pedidoMensajeLinea)
    .where(eq(pedidoMensajeLinea.pedidoId, id));
  const canje = await canjeVigenteDelPedido(db, id);
  const ctx = contextoDelPedido(actor, p, null, "puntos.ver");
  const puntos = await puntosParaCaja(db, actor, {
    localId: ctx.localId ?? "",
    clienteId: p.clienteId,
    productos: lineas.map((l) => l.total),
    canjeId: canje?.id ?? null,
    ahora,
  });
  const codigoPendiente = canje ? null : await codigoPendienteDelPedido(db, id, ahora);
  return puntos ? { ...puntos, canje, codigoPendiente } : null;
}

/** Inscribe al cliente del pedido nuevo desde el chat, con los términos marcados (P4). */
export async function inscribirEnPuntosDesdePedido(
  actor: Actor,
  datos: { pedidoId: string; aceptaTerminos: boolean },
  ip: string | null,
): Promise<{ terminosEnviados: boolean }> {
  const ahora = new Date();
  const { p, clienteId } = await pedidoNuevo(actor, datos.pedidoId, ahora);
  const r = await inscribirEnPuntos(
    actor,
    { clienteId, aceptaTerminos: datos.aceptaTerminos, canal: "chat" },
    contextoDelPedido(actor, p, ip, "puntos.inscribir"),
  );
  return { terminosEnviados: r.terminosEnviados };
}
