// Canje de puntos en el pedido por chat (docs/modulos/puntos.md, regla 18, PP-7 y PP-8; entrega
// 7.1c-3). El pedido no guarda el canje en sus líneas: su canje es el de `puntos_canje` con
// `pedido_mensaje_id`, y se reparte entre las líneas al vuelo con la regla 15 (las líneas no
// cambian una vez enviado a pago, así que el reparto es siempre el mismo). Se llama dentro de la
// transacción del pedido, que ya tiene su candado; el orden de candados es cuenta y luego canje.
import { puntosCanje, puntosCuenta } from "@aspire/db/schema";
import { and, desc, eq, gt, gte, inArray, isNotNull } from "drizzle-orm";
import type { Tx } from "../catalogo/productos";
import type { Ejecutor } from "../auditoria";
import { comparar, monto, restar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { canjeEnLineas, validarCanje, type LineaCanjeada, type LineaParaCanje } from "./reglas";
import { parametrosPuntosEn, saldoDeCuenta } from "./servicio";
import type { CanjeDeVenta } from "./servicio-venta";

/** El canje de un pedido como se muestra: puntos y monto. */
export interface CanjeDePedido {
  id: string;
  puntos: number;
  monto: string;
}

/**
 * Reparte el canje entre las líneas del pedido (regla 15) y devuelve cada línea con sus montos
 * después del canje y su parte (`descuentoPuntos`). Sin canje, las líneas quedan igual.
 */
export function lineasConCanje<
  T extends LineaParaCanje & { baseImponible: string; igv: string; valorUnitario: string },
>(lineas: readonly T[], canje: { monto: string } | null): (T & { descuentoPuntos: string })[] {
  if (!canje) return lineas.map((l) => ({ ...l, descuentoPuntos: "0.00" }));
  const partes: LineaCanjeada[] = canjeEnLineas(lineas, canje.monto);
  return lineas.map((l, i) => {
    const c = partes[i];
    if (!c) throw new Error("Falta la parte del canje de una línea.");
    return { ...l, ...c };
  });
}

/**
 * El canje que cuenta en el total del pedido: el reservado mientras está nuevo o esperando pago, o
 * el aplicado cuando ya se pagó. Sin candado: solo para leer y mostrar.
 */
export async function canjeVigenteDelPedido(
  db: Ejecutor,
  pedidoMensajeId: string,
): Promise<CanjeDePedido | null> {
  const [c] = await db
    .select({ id: puntosCanje.id, puntos: puntosCanje.puntos, monto: puntosCanje.monto })
    .from(puntosCanje)
    .where(
      and(
        eq(puntosCanje.pedidoMensajeId, pedidoMensajeId),
        inArray(puntosCanje.estado, ["reservado", "aplicado"]),
      ),
    )
    .orderBy(desc(puntosCanje.updatedAt))
    .limit(1);
  return c ?? null;
}

/** Bloquea la cuenta y luego el canje; devuelve el canje bloqueado y si la cuenta sigue activa. */
async function bloquearCanje(tx: Tx, canjeId: string) {
  const [previo] = await tx
    .select({ cuentaId: puntosCanje.cuentaId })
    .from(puntosCanje)
    .where(eq(puntosCanje.id, canjeId));
  if (!previo) return null;
  const [cuenta] = await tx
    .select({
      id: puntosCuenta.id,
      clienteId: puntosCuenta.clienteId,
      retiradoEn: puntosCuenta.retiradoEn,
    })
    .from(puntosCuenta)
    .where(eq(puntosCuenta.id, previo.cuentaId))
    .for("update");
  const [canje] = await tx
    .select()
    .from(puntosCanje)
    .where(eq(puntosCanje.id, canjeId))
    .for("update");
  if (!cuenta || !canje) return null;
  return { cuenta, canje };
}

async function liberar(tx: Tx, canjeId: string, ahora: Date): Promise<void> {
  await tx
    .update(puntosCanje)
    .set({ estado: "liberado", updatedAt: ahora })
    .where(eq(puntosCanje.id, canjeId));
}

async function canjesAbiertos(tx: Tx, pedidoMensajeId: string) {
  return tx
    .select({ id: puntosCanje.id })
    .from(puntosCanje)
    .where(
      and(
        eq(puntosCanje.pedidoMensajeId, pedidoMensajeId),
        inArray(puntosCanje.estado, ["pedido", "reservado"]),
      ),
    );
}

/**
 * PP-8: al editar un pedido nuevo, su canje se mantiene si el cliente es el mismo y cabe en el
 * tope de los productos nuevos (y el punto vale lo mismo); si no, se libera. Devuelve `true` si
 * liberó un canje (la pantalla avisa que hay que pedir un código nuevo).
 */
export async function revisarCanjeAlEditarPedido(
  tx: Tx,
  d: {
    pedidoMensajeId: string;
    clienteId: string | null;
    /** Totales con IGV de las líneas de producto nuevas, después del cupón. */
    productos: readonly string[];
    ahora: Date;
  },
): Promise<boolean> {
  let libero = false;
  for (const { id } of await canjesAbiertos(tx, d.pedidoMensajeId)) {
    const b = await bloquearCanje(tx, id);
    if (!b || (b.canje.estado !== "pedido" && b.canje.estado !== "reservado")) continue;
    let sigue = b.cuenta.clienteId === d.clienteId && b.cuenta.retiradoEn === null;
    if (sigue) {
      const p = await parametrosPuntosEn(tx, d.ahora);
      const { disponible } = await saldoDeCuenta(tx, b.cuenta.id, d.ahora, b.canje.id);
      try {
        const v = validarCanje({ puntos: b.canje.puntos, disponible, productos: d.productos }, p);
        sigue = comparar(monto(v.monto), monto(b.canje.monto)) === 0;
      } catch (error) {
        if (!(error instanceof ErrorDeNegocio)) throw error;
        sigue = false;
      }
    }
    if (!sigue) {
      await liberar(tx, b.canje.id, d.ahora);
      if (b.canje.estado === "reservado") libero = true;
    }
  }
  return libero;
}

/**
 * Al enviar a pago: un código pedido y no confirmado se libera (después del envío solo queda el
 * canje reservado, así el pago tardío sabe cuál era, PP-7), y el reservado se vuelve a validar con
 * los productos del pedido (`prepararCanjeDeVenta` lo hace en la venta de caja).
 */
export async function soltarCodigosSinConfirmar(
  tx: Tx,
  pedidoMensajeId: string,
  ahora: Date,
): Promise<void> {
  await tx
    .update(puntosCanje)
    .set({ estado: "liberado", updatedAt: ahora })
    .where(and(eq(puntosCanje.pedidoMensajeId, pedidoMensajeId), eq(puntosCanje.estado, "pedido")));
}

/** El código pedido para el pedido y aún sin confirmar ni vencer (se confirma con su id). */
export async function codigoPendienteDelPedido(
  db: Ejecutor,
  pedidoMensajeId: string,
  ahora: Date,
): Promise<CanjeDePedido | null> {
  const [c] = await db
    .select({ id: puntosCanje.id, puntos: puntosCanje.puntos, monto: puntosCanje.monto })
    .from(puntosCanje)
    .where(
      and(
        eq(puntosCanje.pedidoMensajeId, pedidoMensajeId),
        eq(puntosCanje.estado, "pedido"),
        gt(puntosCanje.venceCodigoEn, ahora),
      ),
    )
    .orderBy(desc(puntosCanje.createdAt))
    .limit(1);
  return c ?? null;
}

/** Si el canje se pidió para este pedido por chat. */
export async function canjeEsDelPedido(
  db: Ejecutor,
  canjeId: string,
  pedidoMensajeId: string,
): Promise<boolean> {
  const [c] = await db
    .select({ pedidoMensajeId: puntosCanje.pedidoMensajeId })
    .from(puntosCanje)
    .where(eq(puntosCanje.id, canjeId));
  return c?.pedidoMensajeId === pedidoMensajeId;
}

/** El canje reservado del pedido (para validarlo con `prepararCanjeDeVenta`), o `null`. */
export async function canjeReservadoDelPedido(
  db: Ejecutor,
  pedidoMensajeId: string,
): Promise<string | null> {
  const [c] = await db
    .select({ id: puntosCanje.id })
    .from(puntosCanje)
    .where(
      and(eq(puntosCanje.pedidoMensajeId, pedidoMensajeId), eq(puntosCanje.estado, "reservado")),
    )
    .limit(1);
  return c?.id ?? null;
}

/**
 * Al confirmar el pago vale lo reservado al enviarlo a pago: no se vuelve a medir el tope ni el
 * valor del punto (la cliente ya pagó ese monto; igual que el cupón, CU-39). Bloquea cuenta y canje.
 */
export async function tomarCanjeParaPago(
  tx: Tx,
  pedidoMensajeId: string,
): Promise<CanjeDeVenta | null> {
  const id = await canjeReservadoDelPedido(tx, pedidoMensajeId);
  if (!id) return null;
  const b = await bloquearCanje(tx, id);
  if (!b || b.canje.estado !== "reservado") {
    throw new ErrorDeNegocio(
      "PUNTOS_CANJE_NO_RESERVADO",
      "El canje de puntos del pedido cambió mientras se confirmaba: vuelve a intentarlo.",
    );
  }
  return { id, cuentaId: b.cuenta.id, puntos: b.canje.puntos, monto: b.canje.monto };
}

/**
 * PP-7: el canje que el pedido tenía al enviarse a pago. Es el reservado o, si el pedido venció,
 * el liberado después del envío (antes del envío se sueltan los códigos sin confirmar y la edición
 * solo pasa con el pedido nuevo, así que no hay otro).
 */
export async function canjeDelEnvioAPago(
  db: Ejecutor,
  pedidoMensajeId: string,
  enviadoAPagoEn: Date | null,
): Promise<CanjeDePedido | null> {
  if (enviadoAPagoEn === null) return null;
  const [c] = await db
    .select({ id: puntosCanje.id, puntos: puntosCanje.puntos, monto: puntosCanje.monto })
    .from(puntosCanje)
    .where(
      and(
        eq(puntosCanje.pedidoMensajeId, pedidoMensajeId),
        inArray(puntosCanje.estado, ["reservado", "liberado"]),
        gte(puntosCanje.updatedAt, enviadoAPagoEn),
      ),
    )
    .orderBy(desc(puntosCanje.updatedAt))
    .limit(1);
  return c ?? null;
}

/**
 * PP-7: vuelve a reservar los mismos puntos para el pago tardío. Devuelve `null` si ya no alcanzan
 * (los usó en otra compra) o si el cliente se retiró: el pedido se cancela «sin puntos».
 */
export async function reservarDeNuevoParaPagoTardio(
  tx: Tx,
  canjeId: string,
  ahora: Date,
): Promise<CanjeDeVenta | null> {
  const b = await bloquearCanje(tx, canjeId);
  if (!b || b.cuenta.retiradoEn !== null) return null;
  if (b.canje.estado !== "reservado") {
    if (b.canje.estado !== "liberado") return null;
    const { disponible } = await saldoDeCuenta(tx, b.cuenta.id, ahora, b.canje.id);
    if (b.canje.puntos > disponible) return null;
    await tx
      .update(puntosCanje)
      .set({ estado: "reservado", reservadoEn: ahora, updatedAt: ahora })
      .where(eq(puntosCanje.id, canjeId));
  }
  return { id: canjeId, cuentaId: b.cuenta.id, puntos: b.canje.puntos, monto: b.canje.monto };
}

// ---------------------------------------------------------------- Pedido web (7.2, PP-10 y PP-11)

/**
 * El canje que explica el monto de un cobro del pedido web: el reservado (o el aplicado, si ya se
 * pagó) o, si se liberó (venció o se quitó), el último que se había reservado y cuyo monto deja el
 * total igual a lo cobrado (PP-11). Solo cuenta un canje que se llegó a reservar (`reservado_en`):
 * un código pedido y nunca confirmado no descuenta nada. Sin candado: solo para decidir.
 */
export async function canjeDelCobroWeb(
  db: Ejecutor,
  pedidoWebId: string,
  total: string,
  montoCobro: string,
): Promise<CanjeDePedido | null> {
  const canjes = await db
    .select({
      id: puntosCanje.id,
      puntos: puntosCanje.puntos,
      monto: puntosCanje.monto,
      estado: puntosCanje.estado,
    })
    .from(puntosCanje)
    .where(
      and(
        eq(puntosCanje.pedidoWebId, pedidoWebId),
        inArray(puntosCanje.estado, ["reservado", "aplicado", "liberado"]),
        isNotNull(puntosCanje.reservadoEn),
      ),
    )
    .orderBy(desc(puntosCanje.reservadoEn), desc(puntosCanje.id));
  const vivo = canjes.find((c) => c.estado !== "liberado");
  if (vivo) return { id: vivo.id, puntos: vivo.puntos, monto: vivo.monto };
  const liberado = canjes.find(
    (c) => comparar(restar(monto(total), monto(c.monto)), monto(montoCobro)) === 0,
  );
  return liberado ? { id: liberado.id, puntos: liberado.puntos, monto: liberado.monto } : null;
}

/**
 * Al confirmarse el pago del pedido web: el canje que pagó la clienta, bloqueado y reservado (si
 * venció o se quitó, se vuelve a reservar como en PP-7). Debe ser de la ficha de la venta. Si ya no
 * hay puntos, lanza: el cobro queda «a revisar» para el admin (PP-11).
 */
export async function tomarCanjeWebParaPago(
  tx: Tx,
  canje: CanjeDePedido,
  clienteId: string,
  ahora: Date,
): Promise<CanjeDeVenta> {
  const tomado = await reservarDeNuevoParaPagoTardio(tx, canje.id, ahora);
  if (!tomado) {
    throw new ErrorDeNegocio(
      "PUNTOS_PAGO_SIN_PUNTOS",
      "El pago incluía un canje de puntos que ya no está disponible.",
    );
  }
  const [cuenta] = await tx
    .select({ clienteId: puntosCuenta.clienteId })
    .from(puntosCuenta)
    .where(eq(puntosCuenta.id, tomado.cuentaId));
  if (cuenta?.clienteId !== clienteId) {
    throw new ErrorDeNegocio(
      "PUNTOS_OTRO_DOCUMENTO",
      "El canje de puntos es de otra ficha que la del comprobante.",
    );
  }
  return tomado;
}
