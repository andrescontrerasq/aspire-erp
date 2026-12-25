// Lo que el inventario necesita saber de las guías de una transferencia (docs/modulos/
// facturacion.md, 13.4, 13.5 y 13.10). Sin depender de los servicios de inventario, que lo usan.
import { guiaRemision, guiaRemisionLinea, transferencia } from "@aspire/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { diaEnLima } from "../acceso/vigencia";
import type { Ejecutor } from "../auditoria";
import type { LineaCantidad } from "../inventario/transferencias";
import {
  ESTADOS_GUIA,
  apartadoPorGuias,
  esGuiaViva,
  guiaObligatoria,
  validarEnvioConGuia,
  type EnvioConGuia,
  type EstadoGuia,
} from "./guia-envio";

const ESTADOS_VIVOS = ESTADOS_GUIA.filter(esGuiaViva);

/** `GUIA_REMISION_DESDE` se lee en cada uso: mal escrita bloquea «Emitir guía» y «Enviar». */
const activaDesde = () => process.env.GUIA_REMISION_DESDE;

/** Si hoy se exige guía entre locales. Lanza `GUIA_CONFIGURACION` si la fecha está mal escrita. */
export function guiaActiva(ahora: Date): boolean {
  return guiaObligatoria(activaDesde(), diaEnLima(ahora));
}

export async function leerEstadosDeGuias(
  tx: Ejecutor,
  transferenciaId: string,
): Promise<{ id: string; estado: EstadoGuia }[]> {
  return tx
    .select({ id: guiaRemision.id, estado: guiaRemision.estadoSunat })
    .from(guiaRemision)
    .where(eq(guiaRemision.transferenciaId, transferenciaId))
    .orderBy(desc(guiaRemision.createdAt), desc(guiaRemision.id));
}

/** Con qué guía sale la transferencia (ya bloqueada); `null` si no la necesita. */
export async function guiaParaEnviar(
  tx: Ejecutor,
  t: {
    transferenciaId: string;
    localOrigenId: string | null;
    localDestinoId: string | null;
    lineas: readonly LineaCantidad[];
  },
  ahora: Date,
): Promise<string | null> {
  if (!guiaActiva(ahora)) return null;
  const guias = await leerEstadosDeGuias(tx, t.transferenciaId);
  const elegida = guias.find((g) => esGuiaViva(g.estado)) ?? guias[0];
  let guia: EnvioConGuia["guia"] = null;
  if (elegida) {
    const [cabecera] = await tx
      .select({ fechaTraslado: guiaRemision.fechaTraslado })
      .from(guiaRemision)
      .where(eq(guiaRemision.id, elegida.id));
    const lineas = await tx
      .select({ skuId: guiaRemisionLinea.skuId, cantidad: guiaRemisionLinea.cantidad })
      .from(guiaRemisionLinea)
      .where(eq(guiaRemisionLinea.guiaRemisionId, elegida.id));
    guia = { ...elegida, fechaTraslado: cabecera?.fechaTraslado ?? "", lineas };
  }
  return validarEnvioConGuia({
    obligatoriaDesde: activaDesde(),
    hoy: diaEnLima(ahora),
    localOrigenId: t.localOrigenId ?? "",
    localDestinoId: t.localDestinoId ?? "",
    lineas: t.lineas,
    guia,
  }).guiaId;
}

/** Viajó algo que la guía no declaraba: queda marcada para que operaciones lo revise (GR-49). */
export async function marcarGuiaConSobrante(
  tx: Ejecutor,
  guiaId: string,
  ahora: Date,
): Promise<void> {
  await tx
    .update(guiaRemision)
    .set({ viajoConSobrante: true, updatedAt: ahora })
    .where(eq(guiaRemision.id, guiaId));
}

/**
 * Unidades apartadas por guías vivas de transferencias en borrador, por `almacenId:skuId`. La API
 * de la tienda también la corre: solo lee las columnas que la migración 0059 le concede.
 */
export async function leerApartadoPorGuias(
  tx: Ejecutor,
  skuIds: readonly string[],
  exceptoTransferenciaId?: string,
): Promise<Map<string, number>> {
  if (skuIds.length === 0) return new Map();
  const filas = await tx
    .select({
      transferenciaId: guiaRemision.transferenciaId,
      estado: guiaRemision.estadoSunat,
      estadoTransferencia: transferencia.estado,
      almacenOrigenId: transferencia.almacenOrigenId,
      skuId: guiaRemisionLinea.skuId,
      cantidad: guiaRemisionLinea.cantidad,
    })
    .from(guiaRemisionLinea)
    .innerJoin(guiaRemision, eq(guiaRemision.id, guiaRemisionLinea.guiaRemisionId))
    .innerJoin(transferencia, eq(transferencia.id, guiaRemision.transferenciaId))
    .where(
      and(
        inArray(guiaRemisionLinea.skuId, [...skuIds]),
        inArray(guiaRemision.estadoSunat, ESTADOS_VIVOS),
        eq(transferencia.estado, "borrador"),
      ),
    );
  return apartadoPorGuias(
    filas.map(({ skuId, cantidad, ...g }) => ({ ...g, lineas: [{ skuId, cantidad }] })),
    exceptoTransferenciaId,
  );
}
