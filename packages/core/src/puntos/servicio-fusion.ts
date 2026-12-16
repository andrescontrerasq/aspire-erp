// Puntos al unir dos fichas duplicadas (clientes.md, sección 13, F11 y FU-P4; aprobada el
// 2026-12-16). El módulo de clientes llama a estas funciones dentro de su transacción: no toca
// las tablas de puntos. Los movimientos (inmutables) los mueve la función de la 0050.
import { puntosCanje, puntosCuenta, puntosMovimiento } from "@aspire/db/schema";
import { and, count, eq, inArray } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import type { CuentaPuntosFusion } from "../clientes/fusion";
import { saldoDeCuenta } from "./servicio";

/** Canjes reservados (a medio camino) de estas fichas: bloquean la fusión (F6, FC-07). */
export async function canjesReservadosDeClientes(
  db: Ejecutor,
  clienteIds: readonly string[],
): Promise<number> {
  if (clienteIds.length === 0) return 0;
  const [fila] = await db
    .select({ n: count() })
    .from(puntosCanje)
    .innerJoin(puntosCuenta, eq(puntosCuenta.id, puntosCanje.cuentaId))
    .where(
      and(inArray(puntosCuenta.clienteId, [...clienteIds]), eq(puntosCanje.estado, "reservado")),
    );
  return fila?.n ?? 0;
}

export interface CuentaParaFusion extends CuentaPuntosFusion {
  id: string;
}

/** La cuenta de puntos de una ficha, bloqueada, con su saldo; `null` si no tiene. */
export async function cuentaParaFusion(
  tx: Tx,
  clienteId: string,
  ahora: Date,
): Promise<CuentaParaFusion | null> {
  const [c] = await tx
    .select({ id: puntosCuenta.id, retiradoEn: puntosCuenta.retiradoEn })
    .from(puntosCuenta)
    .where(eq(puntosCuenta.clienteId, clienteId))
    .for("update");
  if (!c) return null;
  const { saldo } = await saldoDeCuenta(tx, c.id, ahora);
  return { id: c.id, inscrita: c.retiradoEn === null, saldo };
}

/**
 * Lo que falta después de mover los movimientos (F11): los códigos de canje sin confirmar de la
 * absorbida se anulan (F12); con `mover_cuenta`, la cuenta pasa a la que queda; con
 * `mover_movimientos`, sus canjes pasan a la cuenta de la que queda, la cuenta absorbida queda
 * cerrada y, si la que queda estaba retirada, el saldo positivo que llegó se pierde («retiro»).
 * Devuelve los ids movidos por tabla.
 */
export async function completarFusionPuntos(
  tx: Tx,
  datos: {
    accion: "ninguna" | "mover_cuenta" | "mover_movimientos";
    retiro: number;
    origen: CuentaParaFusion | null;
    destino: CuentaParaFusion | null;
    destinoClienteId: string;
    actorId: string;
    ahora: Date;
  },
): Promise<Record<string, string[]>> {
  const { origen, destino, ahora } = datos;
  if (!origen || datos.accion === "ninguna") return {};
  await tx
    .update(puntosCanje)
    .set({ estado: "liberado", updatedAt: ahora })
    .where(and(eq(puntosCanje.cuentaId, origen.id), eq(puntosCanje.estado, "pedido")));

  if (datos.accion === "mover_cuenta") {
    await tx
      .update(puntosCuenta)
      .set({ clienteId: datos.destinoClienteId, updatedAt: ahora })
      .where(eq(puntosCuenta.id, origen.id));
    return { puntos_cuenta: [origen.id] };
  }

  if (!destino) throw new Error("inalcanzable: mover_movimientos sin cuenta de destino");
  const canjes = await tx
    .update(puntosCanje)
    .set({ cuentaId: destino.id })
    .where(eq(puntosCanje.cuentaId, origen.id))
    .returning({ id: puntosCanje.id });
  if (origen.inscrita) {
    await tx
      .update(puntosCuenta)
      .set({ retiradoEn: ahora, updatedAt: ahora })
      .where(eq(puntosCuenta.id, origen.id));
  }
  if (datos.retiro < 0) {
    await tx.insert(puntosMovimiento).values({
      cuentaId: destino.id,
      tipo: "retiro",
      puntos: datos.retiro,
      disponibleDesde: ahora,
      createdBy: datos.actorId,
    });
  }
  return { puntos_canje: canjes.map((c) => c.id).sort() };
}
