// Ajustes de inventario con aprobación (docs/modulos/inventario.md, secciones 5 y 6).
// El kardex se mueve solo al aprobar, con el stock leído y bloqueado en ese momento.
import { obtenerDb } from "@aspire/db";
import { ajusteInventario, ajusteLinea, almacen } from "@aspire/db/schema";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import {
  MOTIVOS_MANUALES,
  calcularAprobacion,
  validarAjusteManual,
  type AjusteParaAprobar,
  type MotivoAjuste,
} from "./ajustes";
import { resolverCostoIngreso, type Existencia, type MovimientoPedido } from "./kardex";
import {
  bloquearExistencias,
  clave,
  promedioEnOtroAlmacen,
  registrarMovimientos,
  type MovimientoARegistrar,
  type Tx,
} from "./servicio-kardex";

const LIMITE_LINEAS = 500;

export const esquemaAjusteManual = z.object({
  almacenId: z.uuid(),
  motivo: z.enum(MOTIVOS_MANUALES),
  observacion: z.string().trim().max(500),
  lineas: z
    .array(z.object({ skuId: z.uuid(), diferencia: z.number().int() }))
    .min(1, "Agrega al menos un producto.")
    .max(LIMITE_LINEAS),
});
export type DatosAjusteManual = z.infer<typeof esquemaAjusteManual>;

interface AlmacenDelAjuste {
  id: string;
  localId: string | null;
  tipo: "normal" | "transito" | "personalizacion" | "garantia";
  activo: boolean;
}

async function leerAlmacen(tx: Tx, almacenId: string): Promise<AlmacenDelAjuste> {
  const [fila] = await tx
    .select({
      id: almacen.id,
      localId: almacen.localId,
      tipo: almacen.tipo,
      activo: almacen.activo,
    })
    .from(almacen)
    .where(eq(almacen.id, almacenId));
  if (!fila) throw new ErrorDeNegocio("ALMACEN_INVALIDO", "El almacén no existe.");
  return fila;
}

/** Contexto de autorización: el local del almacén (el de tránsito no tiene local). */
function contextoLocal(alm: AlmacenDelAjuste) {
  return alm.localId === null ? {} : { localId: alm.localId };
}

export interface LineaNuevaAjuste {
  skuId: string;
  diferencia?: number | null;
  cantidadContada?: number | null;
  costoUnitario?: string | null;
  costoEstimado?: boolean;
}

/**
 * Inserta un ajuste en borrador con sus líneas. Lo usan el ajuste manual y, más adelante,
 * las tomas y las transferencias, que generan los suyos. No autoriza: lo hace quien llama.
 */
export async function crearAjusteEn(
  tx: Tx,
  entrada: {
    actorId: string;
    almacenId: string;
    motivo: MotivoAjuste;
    observacion: string | null;
    tomaId?: string;
    transferenciaId?: string;
    lineas: readonly LineaNuevaAjuste[];
    ip: string | null;
    /** Solo el seed de historial de demo pasa una fecha pasada. */
    ahora?: Date;
  },
): Promise<{ id: string; numero: string }> {
  const [creado] = await tx
    .insert(ajusteInventario)
    .values({
      almacenId: entrada.almacenId,
      motivo: entrada.motivo,
      observacion: entrada.observacion === "" ? null : entrada.observacion,
      tomaId: entrada.tomaId ?? null,
      transferenciaId: entrada.transferenciaId ?? null,
      createdBy: entrada.actorId,
      ...(entrada.ahora ? { createdAt: entrada.ahora } : {}),
    })
    .returning({ id: ajusteInventario.id, numero: ajusteInventario.numero });
  if (!creado) throw new Error("No se pudo crear el ajuste.");

  await tx.insert(ajusteLinea).values(
    entrada.lineas.map((l) => ({
      ajusteId: creado.id,
      skuId: l.skuId,
      diferencia: l.diferencia ?? null,
      cantidadContada: l.cantidadContada ?? null,
      costoUnitario: l.costoUnitario ?? null,
      costoEstimado: l.costoEstimado ?? false,
    })),
  );
  await registrarAuditoria(tx, {
    usuarioId: entrada.actorId,
    accion: "crear",
    entidad: "ajuste_inventario",
    entidadId: creado.id,
    despues: {
      numero: creado.numero,
      almacenId: entrada.almacenId,
      motivo: entrada.motivo,
      lineas: entrada.lineas,
    },
    ip: entrada.ip,
  });
  return creado;
}

/** Merma, dañado, robo u otro: queda en borrador hasta que otra persona lo apruebe. */
export async function crearAjusteManual(
  actor: Actor,
  entrada: DatosAjusteManual,
  ip: string | null,
): Promise<{ id: string; numero: string }> {
  const datos = esquemaAjusteManual.parse(entrada);
  const lineas = validarAjusteManual(datos);
  return obtenerDb().transaction(async (tx) => {
    const alm = await leerAlmacen(tx, datos.almacenId);
    autorizar(actor, "inventario.ajustar", contextoLocal(alm));
    if (alm.tipo === "transito") {
      throw new ErrorDeNegocio(
        "ALMACEN_TRANSITO",
        "En tránsito no se hacen ajustes a mano: los faltantes salen de su transferencia.",
      );
    }
    if (alm.tipo === "personalizacion") {
      throw new ErrorDeNegocio(
        "ALMACEN_PERSONALIZACION",
        "Las prendas de personalización entran y salen solo con su pedido.",
      );
    }
    if (!alm.activo) throw new ErrorDeNegocio("ALMACEN_INACTIVO", "El almacén está desactivado.");
    return crearAjusteEn(tx, {
      actorId: actor.id,
      almacenId: alm.id,
      motivo: datos.motivo,
      observacion: datos.observacion,
      lineas,
      ip,
    });
  });
}

const esquemaId = z.uuid();

async function leerAjusteParaRevisar(tx: Tx, actor: Actor, ajusteId: string) {
  const [aj] = await tx
    .select()
    .from(ajusteInventario)
    .where(eq(ajusteInventario.id, esquemaId.parse(ajusteId)))
    .for("update");
  if (!aj) throw new ErrorDeNegocio("AJUSTE_NO_EXISTE", "El ajuste no existe.");
  const alm = await leerAlmacen(tx, aj.almacenId);
  // Aprobar y rechazar: admin u operaciones, y nunca quien lo creó.
  autorizar(actor, "inventario.aprobar_ajuste", { ...contextoLocal(alm), creadoPor: aj.createdBy });
  if (aj.estado !== "borrador") {
    throw new ErrorDeNegocio(
      "AJUSTE_NO_PENDIENTE",
      `Este ajuste ya está ${aj.estado}: no se puede revisar.`,
    );
  }
  return { aj, alm };
}

/** Aprueba el ajuste: mueve el kardex con el stock de este momento. */
export async function aprobarAjuste(
  actor: Actor,
  ajusteId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ numero: string }> {
  return obtenerDb().transaction(async (tx) => {
    const { aj, alm } = await leerAjusteParaRevisar(tx, actor, ajusteId);
    const lineas = await tx
      .select()
      .from(ajusteLinea)
      .where(eq(ajusteLinea.ajusteId, aj.id))
      .orderBy(asc(ajusteLinea.id));

    const bloqueadas = await bloquearExistencias(
      tx,
      lineas.map((l) => ({ almacenId: alm.id, skuId: l.skuId })),
    );
    // Para las reglas, un SKU sin fila de existencia no tiene movimientos en el almacén.
    const conMovimientos = new Map<string, Existencia>();
    for (const l of lineas) {
      const e = bloqueadas.get(clave(alm.id, l.skuId));
      if (e && e.costoPromedio !== null) conMovimientos.set(l.skuId, e);
    }

    const resultado = calcularAprobacion(alm.id, paraAprobar(aj.motivo, lineas), conMovimientos);

    const lineaPorSku = new Map(lineas.map((l) => [l.skuId, l.id]));
    const movimientos: MovimientoARegistrar[] = [];
    for (const m of resultado.movimientos) {
      let pedido: MovimientoPedido;
      if (m.tipo === "ajuste_salida") {
        pedido = { tipo: m.tipo, cantidad: m.cantidad };
      } else {
        const costoUnitario =
          m.costoUnitario ??
          resolverCostoIngreso({
            costoDocumento: null,
            promedioAlmacen: conMovimientos.get(m.skuId)?.costoPromedio ?? null,
            promedioOtroAlmacen: await promedioEnOtroAlmacen(tx, m.skuId, alm.id),
          });
        pedido = { tipo: m.tipo, cantidad: m.cantidad, costoUnitario };
      }
      movimientos.push({
        almacenId: alm.id,
        skuId: m.skuId,
        pedido,
        origen: {
          ajusteLineaId: exigir(
            lineaPorSku.get(m.skuId),
            "Un movimiento no corresponde a una línea del ajuste.",
          ),
        },
      });
    }
    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias: bloqueadas,
      movimientos,
      fecha: ahora,
    });

    for (const l of resultado.lineas) {
      await tx
        .update(ajusteLinea)
        .set({
          cantidadSistema: l.cantidadSistema,
          cantidadContada: l.cantidadContada,
          diferencia: l.diferencia,
        })
        .where(
          eq(
            ajusteLinea.id,
            exigir(lineaPorSku.get(l.skuId), "Una línea no corresponde al ajuste."),
          ),
        );
    }
    await tx
      .update(ajusteInventario)
      .set({ estado: "aprobado", aprobadoPor: actor.id, aprobadoEn: ahora })
      .where(eq(ajusteInventario.id, aj.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "aprobar",
      entidad: "ajuste_inventario",
      entidadId: aj.id,
      antes: { estado: "borrador" },
      despues: { estado: "aprobado", numero: aj.numero, lineas: resultado.lineas },
      ip,
    });
    return { numero: aj.numero };
  });
}

/** Rechaza el ajuste: no mueve el kardex. */
export async function rechazarAjuste(
  actor: Actor,
  ajusteId: string,
  motivoRechazo: string,
  ip: string | null,
): Promise<{ numero: string }> {
  const motivo = z
    .string()
    .trim()
    .min(1, "Explica por qué se rechaza.")
    .max(500)
    .parse(motivoRechazo);
  return obtenerDb().transaction(async (tx) => {
    const { aj } = await leerAjusteParaRevisar(tx, actor, ajusteId);
    await tx
      .update(ajusteInventario)
      .set({ estado: "rechazado" })
      .where(eq(ajusteInventario.id, aj.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "ajuste_inventario",
      entidadId: aj.id,
      antes: { estado: "borrador" },
      despues: { estado: "rechazado", numero: aj.numero, motivo },
      ip,
    });
    return { numero: aj.numero };
  });
}

type FilaLinea = typeof ajusteLinea.$inferSelect;

/** Arma lo que las reglas puras necesitan según el motivo del ajuste. */
function paraAprobar(motivo: MotivoAjuste, lineas: readonly FilaLinea[]): AjusteParaAprobar {
  switch (motivo) {
    case "inventario_inicial":
      return {
        estado: "borrador",
        motivo,
        lineas: lineas.map((l) => ({
          skuId: l.skuId,
          cantidad: l.cantidadContada ?? 0,
          costoUnitario: l.costoUnitario,
          costoEstimado: l.costoEstimado,
        })),
      };
    case "conteo":
      return {
        estado: "borrador",
        motivo,
        lineas: lineas.map((l) => ({ skuId: l.skuId, cantidadContada: l.cantidadContada ?? 0 })),
      };
    case "merma":
    case "dañado":
    case "robo":
    case "otro":
    case "diferencia_transferencia":
      return {
        estado: "borrador",
        motivo,
        lineas: lineas.map((l) => ({ skuId: l.skuId, diferencia: l.diferencia ?? 0 })),
      };
  }
}
