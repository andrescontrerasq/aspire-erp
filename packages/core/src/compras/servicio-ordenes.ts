// Orden de compra (docs/modulos/compras.md, sección 5): borrador, envío a liberación, liberación
// por monto, rechazo, copia, cierre y anulación. La orden no mueve stock: eso lo hace la
// recepción (`servicio-recepciones.ts`).
import { obtenerDb } from "@aspire/db";
import { ordenCompra, ordenCompraLinea, recepcion } from "@aspire/db/schema";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import type { Tx } from "../inventario/servicio-kardex";
import { nivelesRequeridos, type NivelesLiberacion } from "./liberacion";
import { validarAccionOrden, type AccionOrden } from "./orden";
import {
  calcularLineasDigitadas,
  esquemaLineasCompra,
  esquemaTextoOpcional,
  verificarAlmacenDeCompra,
  verificarProveedorActivo,
  verificarSkusActivos,
} from "./servicio-comun";
import { decidirLiberacion } from "./servicio-liberacion";
import { leerPoliticaLiberacion } from "./servicio-politica";

export const esquemaOrden = z.object({
  proveedorId: z.uuid(),
  almacenDestinoId: z.uuid(),
  /** Fecha de la orden, `YYYY-MM-DD`. */
  fecha: z.iso.date(),
  /** Con factura (el IGV es crédito fiscal). Con boleta o sin comprobante, `false`. */
  conCreditoFiscal: z.boolean(),
  observacion: esquemaTextoOpcional(500),
  lineas: esquemaLineasCompra,
});
export type DatosOrden = z.input<typeof esquemaOrden>;

const SOLO_QUIEN_LA_CREO = () =>
  new ErrorDeNegocio(
    "SOLO_QUIEN_LA_CREO",
    "Solo quien registró la orden puede editarla, enviarla a liberación o retirarla.",
  );

/** Lee la orden y la bloquea hasta el fin de la transacción. */
export async function leerOrdenBloqueada(tx: Tx, ordenId: string) {
  const [orden] = await tx
    .select()
    .from(ordenCompra)
    .where(eq(ordenCompra.id, z.uuid().parse(ordenId)))
    .for("update");
  if (!orden) throw new ErrorDeNegocio("ORDEN_NO_EXISTE", "La orden de compra no existe.");
  return orden;
}

async function tieneRecepciones(tx: Tx, ordenId: string): Promise<boolean> {
  const [fila] = await tx
    .select({ id: recepcion.id })
    .from(recepcion)
    .where(eq(recepcion.ordenCompraId, ordenId))
    .limit(1);
  return fila !== undefined;
}

async function validarAccion(
  tx: Tx,
  orden: { id: string; estado: (typeof ordenCompra.$inferSelect)["estado"] },
  accion: AccionOrden,
): Promise<void> {
  validarAccionOrden(orden.estado, accion, {
    tieneRecepciones: accion === "anular" && (await tieneRecepciones(tx, orden.id)),
  });
}

/** Verifica proveedor, almacén y SKUs, y calcula los montos de las líneas y del documento. */
async function prepararOrden(tx: Tx, entrada: DatosOrden) {
  const datos = esquemaOrden.parse(entrada);
  const { lineas, totales } = calcularLineasDigitadas(datos.lineas);
  await verificarProveedorActivo(tx, datos.proveedorId);
  await verificarAlmacenDeCompra(tx, datos.almacenDestinoId);
  await verificarSkusActivos(
    tx,
    lineas.map((l) => l.skuId),
  );
  return {
    cabecera: {
      proveedorId: datos.proveedorId,
      almacenDestinoId: datos.almacenDestinoId,
      fecha: datos.fecha,
      conCreditoFiscal: datos.conCreditoFiscal,
      observacion: datos.observacion,
      ...totales,
    },
    lineas,
  };
}

/** Crea la orden en borrador. No compromete nada hasta que se libere. */
export async function crearOrden(
  actor: Actor,
  entrada: DatosOrden,
  ip: string | null,
): Promise<{ id: string; numero: string }> {
  autorizar(actor, "compras.gestionar");
  return obtenerDb().transaction(async (tx) => {
    const { cabecera, lineas } = await prepararOrden(tx, entrada);
    const [creada] = await tx
      .insert(ordenCompra)
      .values({ ...cabecera, createdBy: actor.id })
      .returning({ id: ordenCompra.id, numero: ordenCompra.numero });
    if (!creada) throw new Error("No se pudo crear la orden de compra.");
    await tx
      .insert(ordenCompraLinea)
      .values(lineas.map((l) => ({ ...l, ordenCompraId: creada.id })));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "orden_compra",
      entidadId: creada.id,
      despues: { numero: creada.numero, ...cabecera, lineas },
      ip,
    });
    return creada;
  });
}

/** Cambia un borrador: reemplaza la cabecera y las líneas. Solo quien lo creó. */
export async function editarOrden(
  actor: Actor,
  ordenId: string,
  entrada: DatosOrden,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "compras.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, ordenId);
    if (orden.createdBy !== actor.id) throw SOLO_QUIEN_LA_CREO();
    await validarAccion(tx, orden, "editar");
    const { cabecera, lineas } = await prepararOrden(tx, entrada);

    await tx.update(ordenCompra).set(cabecera).where(eq(ordenCompra.id, orden.id));
    // Un borrador aún no es un documento emitido ni tiene recepciones: sus líneas se reemplazan.
    await tx.delete(ordenCompraLinea).where(eq(ordenCompraLinea.ordenCompraId, orden.id));
    await tx
      .insert(ordenCompraLinea)
      .values(lineas.map((l) => ({ ...l, ordenCompraId: orden.id })));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "orden_compra",
      entidadId: orden.id,
      antes: { total: orden.total, proveedorId: orden.proveedorId },
      despues: { numero: orden.numero, ...cabecera, lineas },
      ip,
    });
  });
}

/**
 * Pasa el borrador a `por_liberar` y fija cuántas liberaciones necesita con los montos vigentes
 * (un cambio de montos posterior no la altera). Solo quien la creó.
 */
export async function enviarOrdenALiberacion(
  actor: Actor,
  ordenId: string,
  ip: string | null,
): Promise<{ nivelesRequeridos: NivelesLiberacion }> {
  autorizar(actor, "compras.gestionar");
  return obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, ordenId);
    if (orden.createdBy !== actor.id) throw SOLO_QUIEN_LA_CREO();
    await validarAccion(tx, orden, "enviar_a_liberacion");
    const niveles = nivelesRequeridos(orden.total, await leerPoliticaLiberacion(tx));
    await tx
      .update(ordenCompra)
      .set({ estado: "por_liberar", nivelesRequeridos: niveles })
      .where(eq(ordenCompra.id, orden.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "orden_compra",
      entidadId: orden.id,
      antes: { estado: orden.estado },
      despues: {
        estado: "por_liberar",
        numero: orden.numero,
        total: orden.total,
        nivelesRequeridos: niveles,
        ronda: orden.ronda,
      },
      ip,
    });
    return { nivelesRequeridos: niveles };
  });
}

/**
 * Devuelve la orden a borrador para cambiarla. Sube la ronda: las liberaciones que tuviera
 * quedan como historial y ya no cuentan. Solo quien la creó.
 */
export async function retirarOrdenABorrador(
  actor: Actor,
  ordenId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "compras.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, ordenId);
    if (orden.createdBy !== actor.id) throw SOLO_QUIEN_LA_CREO();
    await validarAccion(tx, orden, "retirar_a_borrador");
    const ronda = orden.ronda + 1;
    await tx
      .update(ordenCompra)
      .set({ estado: "borrador", nivelesRequeridos: null, ronda })
      .where(eq(ordenCompra.id, orden.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "orden_compra",
      entidadId: orden.id,
      antes: { estado: orden.estado, ronda: orden.ronda },
      despues: { estado: "borrador", numero: orden.numero, ronda },
      ip,
    });
  });
}

/** Da la liberación que toca. Con la última, la orden queda `emitida`. */
export async function liberarOrden(
  actor: Actor,
  ordenId: string,
  ip: string | null,
): Promise<{ nivel: NivelesLiberacion; completa: boolean }> {
  return obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, ordenId);
    const resultado = await decidirLiberacion(
      tx,
      actor,
      { tipo: "orden", ...orden },
      { tipo: "liberar" },
    );
    if (resultado.completa) {
      await tx.update(ordenCompra).set({ estado: "emitida" }).where(eq(ordenCompra.id, orden.id));
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "liberar",
      entidad: "orden_compra",
      entidadId: orden.id,
      antes: { estado: orden.estado },
      despues: {
        estado: resultado.completa ? "emitida" : orden.estado,
        numero: orden.numero,
        total: orden.total,
        nivel: resultado.nivel,
        nivelesRequeridos: orden.nivelesRequeridos,
        ronda: orden.ronda,
      },
      ip,
    });
    return resultado;
  });
}

/** Rechaza, con motivo, quien podría dar la liberación que toca. La orden no sigue. */
export async function rechazarOrden(
  actor: Actor,
  ordenId: string,
  motivo: string,
  ip: string | null,
): Promise<void> {
  const texto = z.string().max(500).parse(motivo);
  await obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, ordenId);
    const { nivel } = await decidirLiberacion(
      tx,
      actor,
      { tipo: "orden", ...orden },
      { tipo: "rechazar", motivo: texto },
    );
    await tx.update(ordenCompra).set({ estado: "rechazada" }).where(eq(ordenCompra.id, orden.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "rechazar",
      entidad: "orden_compra",
      entidadId: orden.id,
      antes: { estado: orden.estado },
      despues: {
        estado: "rechazada",
        numero: orden.numero,
        nivel,
        ronda: orden.ronda,
        motivo: texto.trim(),
      },
      ip,
    });
  });
}

/**
 * Copia una orden a un borrador nuevo, de quien la copia, con las mismas líneas y montos. Sirve
 * para rehacer una rechazada o una anulada.
 */
export async function copiarOrden(
  actor: Actor,
  ordenId: string,
  ip: string | null,
): Promise<{ id: string; numero: string }> {
  autorizar(actor, "compras.gestionar");
  return obtenerDb().transaction(async (tx) => {
    const [origen] = await tx
      .select()
      .from(ordenCompra)
      .where(eq(ordenCompra.id, z.uuid().parse(ordenId)));
    if (!origen) throw new ErrorDeNegocio("ORDEN_NO_EXISTE", "La orden de compra no existe.");
    const lineas = await tx
      .select({
        skuId: ordenCompraLinea.skuId,
        cantidad: ordenCompraLinea.cantidad,
        valorUnitario: ordenCompraLinea.valorUnitario,
        afectacionIgv: ordenCompraLinea.afectacionIgv,
        baseImponible: ordenCompraLinea.baseImponible,
        igv: ordenCompraLinea.igv,
        total: ordenCompraLinea.total,
      })
      .from(ordenCompraLinea)
      .where(eq(ordenCompraLinea.ordenCompraId, origen.id))
      .orderBy(asc(ordenCompraLinea.id));
    await verificarProveedorActivo(tx, origen.proveedorId);
    await verificarAlmacenDeCompra(tx, origen.almacenDestinoId);
    await verificarSkusActivos(
      tx,
      lineas.map((l) => l.skuId),
    );

    const [copia] = await tx
      .insert(ordenCompra)
      .values({
        proveedorId: origen.proveedorId,
        almacenDestinoId: origen.almacenDestinoId,
        fecha: origen.fecha,
        conCreditoFiscal: origen.conCreditoFiscal,
        observacion: origen.observacion,
        baseImponible: origen.baseImponible,
        igv: origen.igv,
        total: origen.total,
        createdBy: actor.id,
      })
      .returning({ id: ordenCompra.id, numero: ordenCompra.numero });
    if (!copia) throw new Error("No se pudo copiar la orden de compra.");
    await tx
      .insert(ordenCompraLinea)
      .values(lineas.map((l) => ({ ...l, ordenCompraId: copia.id })));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "orden_compra",
      entidadId: copia.id,
      despues: { numero: copia.numero, copiaDe: origen.numero, total: origen.total, lineas },
      ip,
    });
    return copia;
  });
}

/** Cambia el estado de la orden por una acción que no toca nada más (cerrar o anular). */
async function terminarOrden(
  actor: Actor,
  ordenId: string,
  accion: "cerrar" | "anular",
  ip: string | null,
): Promise<void> {
  autorizar(actor, "compras.gestionar");
  const estado = accion === "cerrar" ? "cerrada" : "anulada";
  await obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, ordenId);
    await validarAccion(tx, orden, accion);
    await tx.update(ordenCompra).set({ estado }).where(eq(ordenCompra.id, orden.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion,
      entidad: "orden_compra",
      entidadId: orden.id,
      antes: { estado: orden.estado },
      despues: { estado, numero: orden.numero },
      ip,
    });
  });
}

/** Cierra una orden recibida en parte: lo pendiente ya no llegará. No toca el stock. */
export function cerrarOrden(actor: Actor, ordenId: string, ip: string | null): Promise<void> {
  return terminarOrden(actor, ordenId, "cerrar", ip);
}

/** Anula una orden que aún no tiene mercadería recibida. */
export function anularOrden(actor: Actor, ordenId: string, ip: string | null): Promise<void> {
  return terminarOrden(actor, ordenId, "anular", ip);
}
