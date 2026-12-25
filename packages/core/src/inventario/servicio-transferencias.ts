// Transferencias entre almacenes (docs/modulos/inventario.md, sección 8).
// Enviar: sale del origen y entra a tránsito. Recibir (recepción ciega, otra persona): sale de
// tránsito y entra al destino por lo recibido; el faltante queda en tránsito con un ajuste en
// borrador y el sobrante va a un ajuste aparte en el destino.
import { reservasActivasPorAlmacenSku } from "../pedidos/reservas";
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  numeroSerie,
  transferencia,
  transferenciaLinea,
  transferenciaLineaSerie,
} from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { normalizarSerie, recibirSeriesDeTransferencia } from "../series/reglas";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { validarSinGuiaViva } from "../facturacion/guia-envio";
import {
  guiaParaEnviar,
  leerEstadosDeGuias,
  marcarGuiaConSobrante,
} from "../facturacion/guia-transferencia";
import { crearAjusteEn } from "./servicio-ajustes";
import {
  bloquearExistencias,
  clave,
  registrarMovimientos,
  type MovimientoARegistrar,
  type Tx,
} from "./servicio-kardex";
import type { Existencia } from "./kardex";
import { calcularRecepcion, validarAccionTransferencia, validarEnvio } from "./transferencias";

const LIMITE_LINEAS = 500;

export async function leerAlmacen(tx: Tx, almacenId: string) {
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

async function almacenTransito(tx: Tx): Promise<string> {
  const [fila] = await tx
    .select({ id: almacen.id })
    .from(almacen)
    .where(eq(almacen.tipo, "transito"));
  if (!fila) throw new Error("No existe el almacén de tránsito: corre pnpm db:seed.");
  return fila.id;
}

function contextoLocal(localId: string | null) {
  return localId === null ? {} : { localId };
}

const esquemaLineas = z
  .array(z.object({ skuId: z.uuid(), cantidad: z.number().int() }))
  .min(1, "Agrega al menos un producto.")
  .max(LIMITE_LINEAS);

export const esquemaNuevaTransferencia = z.object({
  almacenOrigenId: z.uuid(),
  almacenDestinoId: z.uuid(),
  observacion: z.string().trim().max(500),
  lineas: esquemaLineas,
});
export type DatosNuevaTransferencia = z.infer<typeof esquemaNuevaTransferencia>;

/** Crea la transferencia en borrador. El stock no cambia hasta enviarla. */
export async function crearTransferencia(
  actor: Actor,
  entrada: DatosNuevaTransferencia,
  ip: string | null,
): Promise<{ id: string; numero: string }> {
  const datos = esquemaNuevaTransferencia.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const origen = await leerAlmacen(tx, datos.almacenOrigenId);
    const destino = await leerAlmacen(tx, datos.almacenDestinoId);
    autorizar(actor, "transferencias.gestionar", contextoLocal(origen.localId));
    // Las mismas reglas que al enviar, sin mirar el stock (puede cambiar hasta el envío).
    const lineas = validarEnvio({
      origen,
      destino,
      lineas: datos.lineas,
      existenciasOrigen: new Map(
        datos.lineas.map((l) => [
          l.skuId,
          {
            almacenId: origen.id,
            skuId: l.skuId,
            cantidad: Number.MAX_SAFE_INTEGER,
            costoPromedio: "0",
          },
        ]),
      ),
    });

    const [creada] = await tx
      .insert(transferencia)
      .values({
        almacenOrigenId: origen.id,
        almacenDestinoId: destino.id,
        observacion: datos.observacion === "" ? null : datos.observacion,
        createdBy: actor.id,
      })
      .returning({ id: transferencia.id, numero: transferencia.numero });
    if (!creada) throw new Error("No se pudo crear la transferencia.");
    await tx.insert(transferenciaLinea).values(
      lineas.map((l) => ({
        transferenciaId: creada.id,
        skuId: l.skuId,
        cantidadEnviada: l.cantidad,
      })),
    );
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "transferencia",
      entidadId: creada.id,
      despues: {
        numero: creada.numero,
        origen: origen.id,
        destino: destino.id,
        lineas,
      },
      ip,
    });
    return creada;
  });
}

/** Bloquea la transferencia hasta el fin de la transacción. También la usa la guía de remisión. */
export async function leerTransferencia(tx: Tx, transferenciaId: string) {
  const [t] = await tx
    .select()
    .from(transferencia)
    .where(eq(transferencia.id, z.uuid().parse(transferenciaId)))
    .for("update");
  if (!t) throw new ErrorDeNegocio("TRANSFERENCIA_NO_EXISTE", "La transferencia no existe.");
  const lineas = await tx
    .select()
    .from(transferenciaLinea)
    .where(eq(transferenciaLinea.transferenciaId, t.id))
    .orderBy(asc(transferenciaLinea.id));
  return { t, lineas };
}

/**
 * Envía: sale del origen a su costo promedio y entra a tránsito al mismo costo. Un SKU con serie
 * lleva las series que salen (`seriesPorSku`), `en_stock` en el origen (garantias.md 4.3).
 */
export async function enviarTransferencia(
  actor: Actor,
  transferenciaId: string,
  ip: string | null,
  ahora: Date = new Date(),
  seriesPorSku: Readonly<Record<string, readonly string[]>> = {},
): Promise<{ numero: string }> {
  const series = z.record(z.uuid(), z.array(z.string().max(60)).max(9999)).parse(seriesPorSku);
  return obtenerDb().transaction(async (tx) => {
    const { t, lineas } = await leerTransferencia(tx, transferenciaId);
    const origen = await leerAlmacen(tx, t.almacenOrigenId);
    const destino = await leerAlmacen(tx, t.almacenDestinoId);
    autorizar(actor, "transferencias.gestionar", contextoLocal(origen.localId));
    validarAccionTransferencia(t.estado, "enviar");
    // Entre locales no sale sin una guía aceptada por SUNAT, desde `GUIA_REMISION_DESDE` (13.4).
    const guiaRemisionId = await guiaParaEnviar(
      tx,
      {
        transferenciaId: t.id,
        localOrigenId: origen.localId,
        localDestinoId: destino.localId,
        lineas: lineas.map((l) => ({ skuId: l.skuId, cantidad: l.cantidadEnviada })),
      },
      ahora,
    );
    const transito = await almacenTransito(tx);

    const bloqueadas = await bloquearExistencias(tx, [
      ...lineas.map((l) => ({ almacenId: origen.id, skuId: l.skuId })),
      ...lineas.map((l) => ({ almacenId: transito, skuId: l.skuId })),
    ]);
    // Lo reservado por un pedido por chat (sin vencer, E5b) o apartado por la guía de otra
    // transferencia (facturacion.md, 13.5) no sale en esta.
    const reservado = await reservasActivasPorAlmacenSku(
      tx,
      lineas.map((l) => l.skuId),
      ahora,
      { exceptoTransferenciaId: t.id },
    );
    const existenciasOrigen = new Map<string, Existencia>();
    for (const l of lineas) {
      const e = bloqueadas.get(clave(origen.id, l.skuId));
      if (e) {
        const apartado = reservado.get(`${origen.id}:${l.skuId}`) ?? 0;
        existenciasOrigen.set(l.skuId, { ...e, cantidad: Math.max(0, e.cantidad - apartado) });
      }
    }
    validarEnvio({
      origen,
      destino,
      lineas: lineas.map((l) => ({ skuId: l.skuId, cantidad: l.cantidadEnviada })),
      existenciasOrigen,
    });

    // Primero las salidas (dan el costo); después los ingresos a tránsito a ese costo.
    const salidas = await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias: bloqueadas,
      fecha: ahora,
      movimientos: lineas.map((l) => ({
        almacenId: origen.id,
        skuId: l.skuId,
        pedido: { tipo: "salida_transferencia", cantidad: l.cantidadEnviada },
        origen: { transferenciaLineaId: l.id },
        series: series[l.skuId],
      })),
    });
    const enviadas = salidas.flatMap((s, i) =>
      s.numeroSerieIds.map((numeroSerieId) => ({
        transferenciaLineaId: exigir(lineas[i]?.id, "Falta la línea de una salida."),
        numeroSerieId,
      })),
    );
    if (enviadas.length > 0) await tx.insert(transferenciaLineaSerie).values(enviadas);
    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias: bloqueadas,
      fecha: ahora,
      movimientos: lineas.map((l, i) => ({
        almacenId: transito,
        skuId: l.skuId,
        pedido: {
          tipo: "ingreso_transferencia",
          cantidad: l.cantidadEnviada,
          costoUnitario: exigir(
            salidas[i]?.movimiento.costoUnitario,
            "Falta el costo de la salida de esa línea.",
          ),
        },
        origen: { transferenciaLineaId: l.id },
        series: series[l.skuId],
      })),
    });

    await tx
      .update(transferencia)
      .set({ estado: "enviada", enviadaEn: ahora, enviadaPor: actor.id, guiaRemisionId })
      .where(eq(transferencia.id, t.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "aprobar",
      entidad: "transferencia",
      entidadId: t.id,
      antes: { estado: "borrador" },
      despues: {
        estado: "enviada",
        numero: t.numero,
        ...(guiaRemisionId ? { guiaRemisionId } : {}),
      },
      ip,
    });
    return { numero: t.numero };
  });
}

/** Anula una transferencia en borrador (aún no movió stock). */
export async function anularTransferencia(
  actor: Actor,
  transferenciaId: string,
  ip: string | null,
): Promise<void> {
  await obtenerDb().transaction(async (tx) => {
    const { t } = await leerTransferencia(tx, transferenciaId);
    const origen = await leerAlmacen(tx, t.almacenOrigenId);
    autorizar(actor, "transferencias.gestionar", contextoLocal(origen.localId));
    validarAccionTransferencia(t.estado, "anular");
    validarSinGuiaViva(await leerEstadosDeGuias(tx, t.id));
    await tx.update(transferencia).set({ estado: "anulada" }).where(eq(transferencia.id, t.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "transferencia",
      entidadId: t.id,
      antes: { estado: "borrador" },
      despues: { estado: "anulada", numero: t.numero },
      ip,
    });
  });
}

export const esquemaRecepcion = z.object({
  transferenciaId: z.uuid(),
  /** Lo escaneado (recepción ciega): un SKU puede repetirse. */
  lecturas: z
    .array(z.object({ skuId: z.uuid(), cantidad: z.number().int() }))
    .max(LIMITE_LINEAS * 10),
  /**
   * Las series escaneadas (garantias.md 4.3): en un SKU con serie cuentan ellas, no la cantidad.
   * Lo que no venía no entra; lo que venía y no llegó sigue en tránsito (GS-06 y GS-07).
   */
  series: z
    .array(z.string().max(60))
    .max(LIMITE_LINEAS * 10)
    .optional(),
});
export type DatosRecepcion = z.infer<typeof esquemaRecepcion>;

export interface ResultadoRecepcionGuardada {
  numero: string;
  estado: "recibida" | "recibida_con_diferencias";
  faltantes: number;
  sobrantes: number;
  ajusteFaltanteId: string | null;
  ajusteSobranteId: string | null;
  /** Series escaneadas que no venían en la transferencia: no entran (GS-07). */
  seriesQueNoVenian: string[];
}

/**
 * Recibe en el destino (otra persona que la que envió). Lo recibido sale de tránsito y entra al
 * destino al mismo costo. El faltante queda «por resolver» en tránsito con un ajuste
 * `diferencia_transferencia` en borrador; el sobrante, con un ajuste aparte en el destino.
 */
export async function recibirTransferencia(
  actor: Actor,
  entrada: DatosRecepcion,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<ResultadoRecepcionGuardada> {
  const datos = esquemaRecepcion.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const { t, lineas } = await leerTransferencia(tx, datos.transferenciaId);
    const destino = await leerAlmacen(tx, t.almacenDestinoId);
    autorizar(actor, "transferencias.recibir", {
      ...contextoLocal(destino.localId),
      creadoPor: t.enviadaPor ?? t.createdBy,
    });
    validarAccionTransferencia(t.estado, "recibir");
    const transito = await almacenTransito(tx);

    // Con serie, lo recibido son las series que venían y llegaron (garantias.md 4.3).
    const enviadasConSerie = await tx
      .select({
        transferenciaLineaId: transferenciaLineaSerie.transferenciaLineaId,
        serie: numeroSerie.serie,
      })
      .from(transferenciaLineaSerie)
      .innerJoin(numeroSerie, eq(numeroSerie.id, transferenciaLineaSerie.numeroSerieId))
      .where(
        inArray(
          transferenciaLineaSerie.transferenciaLineaId,
          lineas.map((l) => l.id),
        ),
      );
    const escaneadas = (datos.series ?? []).map(normalizarSerie);
    const seriesPorLinea = new Map<string, { reciben: string[]; faltantes: string[] }>();
    const venian = new Set<string>();
    for (const l of lineas) {
      const deLaLinea = enviadasConSerie
        .filter((e) => e.transferenciaLineaId === l.id)
        .map((e) => e.serie);
      if (deLaLinea.length === 0) continue;
      deLaLinea.forEach((s) => venian.add(s));
      const r = recibirSeriesDeTransferencia(deLaLinea, escaneadas);
      seriesPorLinea.set(l.skuId, { reciben: r.reciben, faltantes: r.faltantes });
    }
    const lecturas = [
      ...datos.lecturas.filter((x) => !seriesPorLinea.has(x.skuId)),
      ...[...seriesPorLinea]
        .filter(([, s]) => s.reciben.length > 0)
        .map(([skuId, s]) => ({ skuId, cantidad: s.reciben.length })),
    ];
    const seriesQueNoVenian = [...new Set(escaneadas)].filter((s) => !venian.has(s));
    const resultado = calcularRecepcion({
      enviadas: lineas.map((l) => ({ skuId: l.skuId, cantidadEnviada: l.cantidadEnviada })),
      lecturas,
    });
    const lineaPorSku = new Map(lineas.map((l) => [l.skuId, l]));
    const recibidas = resultado.lineas.filter((l) => l.cantidadRecibida > 0);

    const bloqueadas = await bloquearExistencias(tx, [
      ...recibidas.map((l) => ({ almacenId: transito, skuId: l.skuId })),
      ...recibidas.map((l) => ({ almacenId: destino.id, skuId: l.skuId })),
    ]);
    const salidas = await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias: bloqueadas,
      fecha: ahora,
      movimientos: recibidas.map((l): MovimientoARegistrar => ({
        almacenId: transito,
        skuId: l.skuId,
        pedido: { tipo: "salida_transferencia", cantidad: l.cantidadRecibida },
        series: seriesPorLinea.get(l.skuId)?.reciben,
        origen: {
          transferenciaLineaId: exigir(
            lineaPorSku.get(l.skuId)?.id,
            "Una línea recibida no es de esta transferencia.",
          ),
        },
      })),
    });
    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias: bloqueadas,
      fecha: ahora,
      movimientos: recibidas.map((l, i): MovimientoARegistrar => ({
        almacenId: destino.id,
        skuId: l.skuId,
        pedido: {
          tipo: "ingreso_transferencia",
          cantidad: l.cantidadRecibida,
          costoUnitario: exigir(
            salidas[i]?.movimiento.costoUnitario,
            "Falta el costo de la salida de esa línea.",
          ),
        },
        series: seriesPorLinea.get(l.skuId)?.reciben,
        origen: {
          transferenciaLineaId: exigir(
            lineaPorSku.get(l.skuId)?.id,
            "Una línea recibida no es de esta transferencia.",
          ),
        },
      })),
    });

    for (const l of resultado.lineas) {
      await tx
        .update(transferenciaLinea)
        .set({ cantidadRecibida: l.cantidadRecibida })
        .where(
          and(eq(transferenciaLinea.transferenciaId, t.id), eq(transferenciaLinea.skuId, l.skuId)),
        );
    }

    let ajusteFaltanteId: string | null = null;
    if (resultado.faltantes.length > 0) {
      ajusteFaltanteId = (
        await crearAjusteEn(tx, {
          actorId: actor.id,
          almacenId: transito,
          motivo: "diferencia_transferencia",
          observacion: `Faltante de ${t.numero}`,
          transferenciaId: t.id,
          lineas: resultado.faltantes.map((f) => ({
            skuId: f.skuId,
            diferencia: -f.cantidad,
            series: (seriesPorLinea.get(f.skuId)?.faltantes ?? []).map((serie) => ({
              serie,
              sentido: "sale" as const,
            })),
          })),
          ip,
        })
      ).id;
    }
    let ajusteSobranteId: string | null = null;
    if (resultado.sobrantes.length > 0) {
      ajusteSobranteId = (
        await crearAjusteEn(tx, {
          actorId: actor.id,
          almacenId: destino.id,
          motivo: "otro",
          observacion: `Sobrante al recibir ${t.numero}: llegó más de lo enviado o algo que no venía. Revisar antes de aprobar.`,
          transferenciaId: t.id,
          lineas: resultado.sobrantes.map((s) => ({ skuId: s.skuId, diferencia: s.cantidad })),
          ip,
        })
      ).id;
      if (t.guiaRemisionId !== null) await marcarGuiaConSobrante(tx, t.guiaRemisionId, ahora);
    }

    await tx
      .update(transferencia)
      .set({ estado: resultado.estado, recibidaEn: ahora, recibidaPor: actor.id })
      .where(eq(transferencia.id, t.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "aprobar",
      entidad: "transferencia",
      entidadId: t.id,
      antes: { estado: "enviada" },
      despues: {
        estado: resultado.estado,
        numero: t.numero,
        faltantes: resultado.faltantes,
        sobrantes: resultado.sobrantes,
      },
      ip,
    });
    return {
      numero: t.numero,
      estado: resultado.estado,
      faltantes: resultado.faltantes.reduce((n, f) => n + f.cantidad, 0),
      sobrantes: resultado.sobrantes.reduce((n, s) => n + s.cantidad, 0),
      ajusteFaltanteId,
      ajusteSobranteId,
      seriesQueNoVenian,
    };
  });
}
