// Saldo de una nota de crédito como medio de pago (docs/modulos/pos.md, secciones 6 y 9): se
// usa entera, una sola vez, en la tienda de la venta original y antes de que venza.
import { obtenerDb } from "@aspire/db";
import { comprobante, devolucion, venta, ventaPago } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import type { Ejecutor } from "../auditoria";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { ErrorDeNegocio } from "../errores";
import type { Tx } from "../inventario/servicio-kardex";
import type { NotaCreditoSaldo } from "./saldo-nota";

const esquemaNotaBuscada = z.object({
  serie: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[BF][A-Z0-9]{3}$/, "Escribe la serie de la nota (por ejemplo B001)."),
  correlativo: z.coerce.number().int().min(1).max(99999999),
});

export interface NotaCreditoConsultada {
  notaCreditoId: string;
  numero: string;
  total: string;
  venceEn: Date;
  usada: boolean;
  /** La nota es de otra tienda: aquí no se puede usar. */
  deOtraTienda: boolean;
}

async function leerSaldo(
  db: Ejecutor,
  notaId: string,
): Promise<(NotaCreditoSaldo & { numero: string }) | null> {
  const [fila] = await db
    .select({
      id: comprobante.id,
      tipo: comprobante.tipoDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      total: comprobante.total,
      estadoSunat: comprobante.estadoSunat,
      venceEn: devolucion.saldoVenceEn,
      localId: venta.localId,
      canal: venta.canal,
    })
    .from(comprobante)
    .innerJoin(devolucion, eq(devolucion.id, comprobante.devolucionId))
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .where(eq(comprobante.id, notaId));
  if (!fila || fila.tipo !== "07") return null;
  if (fila.estadoSunat === "rechazado" || fila.estadoSunat === "de_baja") {
    throw new ErrorDeNegocio("NOTA_NO_VIGENTE", "Esta nota de crédito no está vigente.");
  }
  // Se reembolsó (falla): no dejó saldo.
  if (fila.venceEn === null) {
    throw new ErrorDeNegocio(
      "NOTA_SIN_SALDO",
      "Esta nota de crédito se reembolsó: no tiene saldo.",
    );
  }
  const [uso] = await db
    .select({ id: ventaPago.id })
    .from(ventaPago)
    .where(eq(ventaPago.comprobanteId, notaId))
    .limit(1);
  return {
    id: fila.id,
    numero: `${fila.serie}-${String(fila.correlativo)}`,
    total: fila.total,
    // La nota de una venta por chat vale en cualquier tienda (pedidos-mensaje.md, sección 14).
    localId: fila.canal === "tienda" ? fila.localId : null,
    venceEn: fila.venceEn,
    usada: uso !== undefined,
  };
}

/**
 * Dentro de la venta: bloquea la nota (dos cajas que la usen a la vez se esperan, y la segunda
 * la ve usada) y lee su saldo. Lanza `NOTA_NO_ENCONTRADA`, `NOTA_NO_VIGENTE` o `NOTA_SIN_SALDO`.
 */
export async function leerNotaParaPagar(tx: Tx, notaId: string): Promise<NotaCreditoSaldo> {
  await tx
    .select({ id: comprobante.id })
    .from(comprobante)
    .where(and(eq(comprobante.id, notaId), eq(comprobante.tipoDocumento, "07")))
    .for("update");
  const saldo = await leerSaldo(tx, notaId);
  if (!saldo) {
    throw new ErrorDeNegocio("NOTA_NO_ENCONTRADA", "No se encontró la nota de crédito.");
  }
  return saldo;
}

/**
 * La caja busca la nota que trae el cliente (escaneada o por serie y número) y ve su monto y
 * vencimiento antes de cobrar. Lanza `NOTA_NO_ENCONTRADA`, `NOTA_NO_VIGENTE` o `NOTA_SIN_SALDO`.
 */
export async function consultarNotaCredito(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: z.input<typeof esquemaNotaBuscada>,
): Promise<NotaCreditoConsultada> {
  const entrada = esquemaNotaBuscada.parse(datos);
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId: equipo.localId, ahora: new Date() });
  const [fila] = await db
    .select({ id: comprobante.id })
    .from(comprobante)
    .where(
      and(
        eq(comprobante.tipoDocumento, "07"),
        eq(comprobante.serie, entrada.serie),
        eq(comprobante.correlativo, entrada.correlativo),
      ),
    );
  const saldo = fila ? await leerSaldo(db, fila.id) : null;
  if (!saldo) {
    throw new ErrorDeNegocio("NOTA_NO_ENCONTRADA", "No hay una nota de crédito con ese número.");
  }
  return {
    notaCreditoId: saldo.id,
    numero: saldo.numero,
    total: saldo.total,
    venceEn: saldo.venceEn,
    usada: saldo.usada,
    deOtraTienda: saldo.localId !== null && saldo.localId !== equipo.localId,
  };
}
