// Puntos en la venta (docs/modulos/puntos.md, reglas 5 a 22; entrega 7.1c-2): ganar al emitir,
// aplicar el canje reservado en la venta y devolver o revertir al devolver o anular. Todo se llama
// dentro de la transacción de la venta, la devolución o la anulación: si algo falla, no queda nada.
// Nada de esto escribe en logs el documento, el correo ni el código (regla 28).
import {
  devolucion,
  devolucionLinea,
  puntosCanje,
  puntosCuenta,
  puntosMovimiento,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import type { Tx } from "../catalogo/productos";
import { aTexto, comparar, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  anulacionPuntos,
  disponibleDesde,
  puntosCanjeADevolver,
  puntosARevertir,
  puntosGanados,
  validarCanje,
  type TipoMovimientoPuntos,
} from "./reglas";
import { parametrosPuntosEn, saldoDeCuenta } from "./servicio";

/** Un canje reservado, validado contra los productos de la venta y listo para aplicar. */
export interface CanjeDeVenta {
  id: string;
  cuentaId: string;
  puntos: number;
  /** En soles, múltiplo de S/ 0.10. */
  monto: string;
}

export type DestinoCanjeVenta =
  { tipo: "caja" } | { tipo: "pedido_mensaje"; id: string } | { tipo: "pedido_web"; id: string };

/**
 * Toma el canje reservado para esta venta (regla 18) y lo vuelve a validar con los productos de la
 * venta (después del cupón), el saldo de hoy y los parámetros vigentes (reglas 12 a 14 y 26).
 * Bloquea la cuenta y luego el canje, el mismo orden que al pedir y confirmar el código.
 */
export async function prepararCanjeDeVenta(
  tx: Tx,
  d: {
    canjeId: string;
    /** El cliente de la venta (`null` = VARIOS, que no canjea). */
    clienteId: string | null;
    destino: DestinoCanjeVenta;
    /** Totales con IGV de las líneas de producto, ya con el descuento manual y el cupón. */
    productos: readonly string[];
    ahora: Date;
  },
): Promise<CanjeDeVenta> {
  if (d.clienteId === null) {
    throw new ErrorDeNegocio("PUNTOS_NO_INSCRITO", "Elige al cliente para usar sus puntos.");
  }
  const [cuenta] = await tx
    .select({ id: puntosCuenta.id, retiradoEn: puntosCuenta.retiradoEn })
    .from(puntosCuenta)
    .where(eq(puntosCuenta.clienteId, d.clienteId))
    .for("update");
  if (!cuenta || cuenta.retiradoEn !== null) {
    throw new ErrorDeNegocio("PUNTOS_NO_INSCRITO", "El cliente no está en el programa.");
  }
  const [canje] = await tx
    .select()
    .from(puntosCanje)
    .where(eq(puntosCanje.id, d.canjeId))
    .for("update");
  if (!canje || canje.cuentaId !== cuenta.id) {
    throw new ErrorDeNegocio("PUNTOS_CANJE_NO_ENCONTRADO", "Ese canje no es de este cliente.");
  }
  const destinoOk =
    d.destino.tipo === "caja"
      ? canje.pedidoMensajeId === null && canje.pedidoWebId === null
      : d.destino.tipo === "pedido_mensaje"
        ? canje.pedidoMensajeId === d.destino.id
        : canje.pedidoWebId === d.destino.id;
  if (!destinoOk) {
    throw new ErrorDeNegocio("PUNTOS_CANJE_NO_ENCONTRADO", "Ese canje es de otro pedido.");
  }
  if (canje.estado !== "reservado") {
    throw new ErrorDeNegocio(
      "PUNTOS_CANJE_NO_RESERVADO",
      "Ese canje ya no está reservado: pide un código nuevo.",
    );
  }
  const p = await parametrosPuntosEn(tx, d.ahora);
  const { disponible } = await saldoDeCuenta(tx, cuenta.id, d.ahora, canje.id);
  const validado = validarCanje({ puntos: canje.puntos, disponible, productos: d.productos }, p);
  if (comparar(monto(validado.monto), monto(canje.monto)) !== 0) {
    throw new ErrorDeNegocio(
      "PUNTOS_CAMBIO",
      "Cambió el valor del punto desde que se pidió el código: pide un código nuevo.",
    );
  }
  return { id: canje.id, cuentaId: cuenta.id, puntos: canje.puntos, monto: canje.monto };
}

export interface PuntosDeVenta {
  ganados: number;
  canjeados: number;
}

/**
 * Registra los puntos de una venta recién emitida (reglas 5 a 9 y 18): el canje aplicado (si lo
 * hubo) y lo ganado con los productos ya descontados. `lineasProducto` son los totales con IGV de
 * las líneas de producto de la venta (sin el envío). `actorId` nulo = la venta web.
 */
export async function registrarPuntosDeVenta(
  tx: Tx,
  d: {
    ventaId: string;
    /** `null` = VARIOS. */
    clienteId: string | null;
    tipoComprobante: string;
    fecha: Date;
    lineasProducto: readonly string[];
    canje: CanjeDeVenta | null;
    actorId: string | null;
  },
): Promise<PuntosDeVenta> {
  if (d.canje) {
    await tx.insert(puntosMovimiento).values({
      cuentaId: d.canje.cuentaId,
      tipo: "canjea",
      puntos: -d.canje.puntos,
      disponibleDesde: d.fecha,
      ventaId: d.ventaId,
      canjeId: d.canje.id,
      createdBy: d.actorId,
      createdAt: d.fecha,
    });
    await tx
      .update(puntosCanje)
      .set({ estado: "aplicado", ventaId: d.ventaId, updatedAt: d.fecha })
      .where(eq(puntosCanje.id, d.canje.id));
  }
  let ganados = 0;
  if (d.clienteId !== null && d.lineasProducto.length > 0) {
    const [cuenta] = await tx
      .select({
        id: puntosCuenta.id,
        inscritoEn: puntosCuenta.inscritoEn,
        retiradoEn: puntosCuenta.retiradoEn,
      })
      .from(puntosCuenta)
      .where(eq(puntosCuenta.clienteId, d.clienteId));
    if (cuenta) {
      const p = await parametrosPuntosEn(tx, d.fecha);
      ganados = puntosGanados(
        { tipoComprobante: d.tipoComprobante, fecha: d.fecha, lineasProducto: d.lineasProducto },
        cuenta,
        p,
      );
      if (ganados > 0) {
        await tx.insert(puntosMovimiento).values({
          cuentaId: cuenta.id,
          tipo: "gana",
          puntos: ganados,
          disponibleDesde: disponibleDesde(d.fecha, p),
          ventaId: d.ventaId,
          createdBy: d.actorId,
          createdAt: d.fecha,
        });
      }
    }
  }
  return { ganados, canjeados: d.canje?.puntos ?? 0 };
}

interface MovimientoDeVenta {
  cuentaId: string;
  tipo: TipoMovimientoPuntos;
  puntos: number;
  canjeId: string | null;
  disponibleDesde: Date;
}

/**
 * La reversión lleva la fecha de lo ganado que quita: si aún no se libera, baja lo «por liberar» y
 * no el disponible de hoy (si no, se descontaría dos veces).
 */
function disponibleDeReversion(movimientos: readonly MovimientoDeVenta[], ahora: Date): Date {
  const gana = movimientos.find((m) => m.tipo === "gana");
  return gana && gana.disponibleDesde.getTime() > ahora.getTime() ? gana.disponibleDesde : ahora;
}

async function movimientosDeVenta(tx: Tx, ventaId: string): Promise<MovimientoDeVenta[]> {
  return tx
    .select({
      cuentaId: puntosMovimiento.cuentaId,
      tipo: puntosMovimiento.tipo,
      puntos: puntosMovimiento.puntos,
      canjeId: puntosMovimiento.canjeId,
      disponibleDesde: puntosMovimiento.disponibleDesde,
    })
    .from(puntosMovimiento)
    .where(eq(puntosMovimiento.ventaId, ventaId));
}

export interface PuntosDeDevolucion {
  revertidos: number;
  devueltos: number;
}

/**
 * Puntos de una devolución ya guardada con sus líneas (reglas 19 a 21): revierte lo ganado por lo
 * devuelto (resta de partes enteras, nunca más de lo que queda ganado) y devuelve, disponibles al
 * instante, los puntos del canje de las unidades devueltas (PP-6). El saldo puede quedar negativo.
 */
export async function puntosAlDevolver(
  tx: Tx,
  d: { devolucionId: string; ahora: Date; actorId: string | null },
): Promise<PuntosDeDevolucion> {
  const [dev] = await tx
    .select({ ventaId: devolucion.ventaId, fechaVenta: venta.fecha })
    .from(devolucion)
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .where(eq(devolucion.id, d.devolucionId));
  if (!dev) throw new Error(`No existe la devolución ${d.devolucionId}.`);
  const movimientos = await movimientosDeVenta(tx, dev.ventaId);
  const primero = movimientos[0];
  if (!primero) return { revertidos: 0, devueltos: 0 };
  const cuentaId = primero.cuentaId;

  const lineasVenta = await tx
    .select({
      id: ventaLinea.id,
      cantidad: ventaLinea.cantidad,
      total: ventaLinea.total,
      descuentoPuntos: ventaLinea.descuentoPuntos,
    })
    .from(ventaLinea)
    .where(
      and(
        eq(ventaLinea.ventaId, dev.ventaId),
        eq(ventaLinea.tipo, "producto"),
        // Las bolsas no dieron puntos (bolsas.md, regla 5): tampoco cuentan al revertir.
        eq(ventaLinea.impuestoBolsas, "0"),
      ),
    );
  const porLinea = new Map(lineasVenta.map((l) => [l.id, l]));
  const devueltas = await tx
    .select({
      devolucionId: devolucionLinea.devolucionId,
      ventaLineaId: devolucionLinea.ventaLineaId,
      cantidad: devolucionLinea.cantidad,
      total: devolucionLinea.total,
    })
    .from(devolucionLinea)
    .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
    .where(eq(devolucion.ventaId, dev.ventaId));
  const deProducto = devueltas.filter((l) => porLinea.has(l.ventaLineaId));
  const previas = deProducto.filter((l) => l.devolucionId !== d.devolucionId);
  const actuales = deProducto.filter((l) => l.devolucionId === d.devolucionId);

  // Regla 19: lo ganado que sigue vivo se revierte en proporción a lo devuelto.
  let revertidos = 0;
  const ganadoVivo = movimientos
    .filter((m) => m.tipo === "gana" || m.tipo === "revierte")
    .reduce((s, m) => s + m.puntos, 0);
  if (ganadoVivo > 0 && actuales.length > 0) {
    const sumaDe = (filas: readonly { total: string }[]) =>
      sumar(monto("0"), ...filas.map((f) => monto(f.total)));
    const antes = restar(sumaDe(lineasVenta), sumaDe(previas));
    const quedan = restar(antes, sumaDe(actuales));
    const p = await parametrosPuntosEn(tx, dev.fechaVenta);
    revertidos = Math.min(ganadoVivo, puntosARevertir(aTexto(antes), aTexto(quedan), p));
    if (revertidos > 0) {
      await tx.insert(puntosMovimiento).values({
        cuentaId,
        tipo: "revierte",
        puntos: -revertidos,
        disponibleDesde: disponibleDeReversion(movimientos, d.ahora),
        ventaId: dev.ventaId,
        devolucionId: d.devolucionId,
        createdBy: d.actorId,
        createdAt: d.ahora,
      });
    }
  }

  // Regla 20 y PP-6: los puntos del canje de las unidades devueltas regresan al instante.
  let devueltos = 0;
  const canjea = movimientos.find((m) => m.tipo === "canjea");
  if (canjea?.canjeId) {
    const [canje] = await tx
      .select({ puntos: puntosCanje.puntos, monto: puntosCanje.monto })
      .from(puntosCanje)
      .where(eq(puntosCanje.id, canjea.canjeId));
    if (!canje) throw new Error(`No existe el canje ${canjea.canjeId}.`);
    const yaDevuelta = new Map<string, number>();
    for (const l of previas) {
      yaDevuelta.set(l.ventaLineaId, (yaDevuelta.get(l.ventaLineaId) ?? 0) + l.cantidad);
    }
    for (const l of actuales) {
      const vendida = porLinea.get(l.ventaLineaId);
      if (!vendida || comparar(monto(vendida.descuentoPuntos), monto("0")) <= 0) continue;
      const previa = yaDevuelta.get(l.ventaLineaId) ?? 0;
      devueltos += puntosCanjeADevolver({
        puntosCanje: canje.puntos,
        montoCanje: canje.monto,
        parteLinea: vendida.descuentoPuntos,
        cantidadLinea: vendida.cantidad,
        cantidadYaDevuelta: previa,
        cantidadDevuelta: l.cantidad,
      });
      yaDevuelta.set(l.ventaLineaId, previa + l.cantidad);
    }
    if (devueltos > 0) {
      await tx.insert(puntosMovimiento).values({
        cuentaId,
        tipo: "devuelve_canje",
        puntos: devueltos,
        disponibleDesde: d.ahora,
        ventaId: dev.ventaId,
        devolucionId: d.devolucionId,
        canjeId: canjea.canjeId,
        createdBy: d.actorId,
        createdAt: d.ahora,
      });
    }
  }
  return { revertidos, devueltos };
}

/** Regla 22: la venta anulada revierte lo ganado que queda y devuelve lo usado que falta. */
export async function puntosAlAnular(
  tx: Tx,
  d: { ventaId: string; ahora: Date; actorId: string | null },
): Promise<PuntosDeDevolucion> {
  const movimientos = await movimientosDeVenta(tx, d.ventaId);
  const primero = movimientos[0];
  if (!primero) return { revertidos: 0, devueltos: 0 };
  const { revertir, devolverCanje } = anulacionPuntos(movimientos);
  if (revertir < 0) {
    await tx.insert(puntosMovimiento).values({
      cuentaId: primero.cuentaId,
      tipo: "revierte",
      puntos: revertir,
      disponibleDesde: disponibleDeReversion(movimientos, d.ahora),
      ventaId: d.ventaId,
      createdBy: d.actorId,
      createdAt: d.ahora,
    });
  }
  const canjeId = movimientos.find((m) => m.tipo === "canjea")?.canjeId ?? null;
  if (devolverCanje > 0 && canjeId !== null) {
    await tx.insert(puntosMovimiento).values({
      cuentaId: primero.cuentaId,
      tipo: "devuelve_canje",
      puntos: devolverCanje,
      disponibleDesde: d.ahora,
      ventaId: d.ventaId,
      canjeId,
      createdBy: d.actorId,
      createdAt: d.ahora,
    });
  }
  return { revertidos: Math.abs(revertir), devueltos: devolverCanje };
}
