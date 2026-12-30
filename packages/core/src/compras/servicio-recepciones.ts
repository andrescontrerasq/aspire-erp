// Recepción de mercadería (docs/modulos/compras.md, sección 6): lo único de compras que mueve
// el kardex. Contra una orden entra al stock al confirmar; sin orden, con su última liberación.
// En los dos casos, en la misma transacción que el `ingreso_compra`.
import { obtenerDb } from "@aspire/db";
import { ordenCompra, ordenCompraLinea, recepcion, recepcionLinea, sku } from "@aspire/db/schema";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { aTexto, monto, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { ingresarCompraEn, type Tx } from "../inventario/servicio-kardex";
import { guardarSeriesDeRecepcion } from "../series/servicio";

/** Series escaneadas por SKU (garantias.md 4.3). */
const esquemaSeriesPorSku = z.record(z.uuid(), z.array(z.string().max(60)).max(9999)).optional();
import { nivelesRequeridos, type NivelesLiberacion } from "./liberacion";
import { costoUnitarioCompra, montosRecepcionDeOrden, totalesCompra } from "./montos";
import {
  compararRecepcion,
  notaLoQueNoEntro,
  validarAccionOrden,
  type LineaCantidadCompra,
} from "./orden";
import {
  calcularLineasDigitadas,
  esquemaLineasCompra,
  esquemaTextoOpcional,
  leerAlmacenDeCompra,
  LIMITE_LINEAS_COMPRA,
  verificarAlmacenDeCompra,
  verificarProveedorActivo,
  verificarSkusActivos,
} from "./servicio-comun";
import { decidirLiberacion, type DecisionLiberacion } from "./servicio-liberacion";
import { leerOrdenBloqueada } from "./servicio-ordenes";
import { leerPoliticaLiberacion } from "./servicio-politica";

function contextoLocal(localId: string | null) {
  return localId === null ? {} : { localId };
}

export const esquemaRecepcionDeOrden = z.object({
  ordenId: z.uuid(),
  /** Serie y número de la guía o del comprobante con que llegó. */
  guiaProveedor: esquemaTextoOpcional(40),
  observacion: esquemaTextoOpcional(500),
  /** Lo contado a ciegas: un SKU puede repetirse. */
  lecturas: z
    .array(z.object({ skuId: z.uuid(), cantidad: z.number().int() }))
    .max(LIMITE_LINEAS_COMPRA * 10),
  /** Por SKU con serie, una por unidad recibida (garantias.md 4.3). */
  series: esquemaSeriesPorSku,
});
export type DatosRecepcionDeOrden = z.input<typeof esquemaRecepcionDeOrden>;

/** Lo que se le dice a quien recibió. Sin costos ni montos: la recepción es ciega. */
export interface ResultadoRecepcionDeOrden {
  id: string;
  numero: string;
  estadoOrden: "recibida_parcial" | "recibida";
  /** Lo que llegó de más: no entró. Lo resuelve compras u operaciones. */
  excedentes: LineaCantidadCompra[];
  /** Lo que no estaba en la orden: no entró. */
  fueraDeOrden: LineaCantidadCompra[];
}

/** La nota de lo que no entró, con el código de cada SKU (sección 6). */
async function notaDeLoQueNoEntro(
  tx: Tx,
  excedentes: LineaCantidadCompra[],
  fueraDeOrden: LineaCantidadCompra[],
): Promise<string | null> {
  const ids = [...excedentes, ...fueraDeOrden].map((l) => l.skuId);
  if (ids.length === 0) return null;
  const filas = await tx
    .select({ id: sku.id, codigoSku: sku.codigoSku })
    .from(sku)
    .where(inArray(sku.id, ids));
  const codigos = new Map(filas.map((f) => [f.id, f.codigoSku]));
  return notaLoQueNoEntro(
    excedentes,
    fueraDeOrden,
    (skuId) => codigos.get(skuId) ?? "SKU desconocido",
  );
}

/**
 * Recibe contra una orden emitida. Entra solo lo pendiente de cada línea, al costo de la orden,
 * y la orden pasa a `recibida_parcial` o `recibida`. Todo en una transacción con el kardex; la
 * orden queda bloqueada mientras tanto, así dos recepciones a la vez no reciben lo mismo.
 */
export async function recibirOrden(
  actor: Actor,
  entrada: DatosRecepcionDeOrden,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<ResultadoRecepcionDeOrden> {
  const datos = esquemaRecepcionDeOrden.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const orden = await leerOrdenBloqueada(tx, datos.ordenId);
    const destino = await leerAlmacenDeCompra(tx, orden.almacenDestinoId);
    autorizar(actor, "compras.recibir", contextoLocal(destino.localId));
    validarAccionOrden(orden.estado, "recibir", { tieneRecepciones: false });

    const lineasOrden = await tx
      .select()
      .from(ordenCompraLinea)
      .where(eq(ordenCompraLinea.ordenCompraId, orden.id))
      .orderBy(asc(ordenCompraLinea.id));
    const resultado = compararRecepcion(
      lineasOrden.map((l) => ({
        skuId: l.skuId,
        cantidad: l.cantidad,
        recibido: l.cantidadRecibida,
      })),
      datos.lecturas,
    );
    const nota = await notaDeLoQueNoEntro(tx, resultado.excedentes, resultado.fueraDeOrden);

    // Lo que ya entró de cada línea en recepciones anteriores, para el saldo de la última.
    const anteriores = await tx
      .select({
        ordenCompraLineaId: recepcionLinea.ordenCompraLineaId,
        baseImponible: recepcionLinea.baseImponible,
        igv: recepcionLinea.igv,
        total: recepcionLinea.total,
      })
      .from(recepcionLinea)
      .where(
        inArray(
          recepcionLinea.ordenCompraLineaId,
          lineasOrden.map((l) => l.id),
        ),
      );
    const sumaAnterior = (lineaId: string, campo: "baseImponible" | "igv" | "total") =>
      aTexto(
        sumar(
          monto("0"),
          ...anteriores.filter((a) => a.ordenCompraLineaId === lineaId).map((a) => monto(a[campo])),
        ),
      );

    const porSku = new Map(lineasOrden.map((l) => [l.skuId, l]));
    const lineas = resultado.entra.map((entra) => {
      const pedida = porSku.get(entra.skuId);
      if (!pedida) throw new Error(`El SKU ${entra.skuId} no está en la orden ${orden.numero}.`);
      return {
        ordenCompraLineaId: pedida.id,
        skuId: entra.skuId,
        cantidad: entra.cantidad,
        afectacionIgv: pedida.afectacionIgv,
        costoOrigen: "orden" as const,
        recibidoDespues: pedida.cantidadRecibida + entra.cantidad,
        ...montosRecepcionDeOrden({
          linea: pedida,
          recibidoAntes: {
            cantidad: pedida.cantidadRecibida,
            baseImponible: sumaAnterior(pedida.id, "baseImponible"),
            igv: sumaAnterior(pedida.id, "igv"),
            total: sumaAnterior(pedida.id, "total"),
          },
          cantidad: entra.cantidad,
          conCreditoFiscal: orden.conCreditoFiscal,
        }),
      };
    });

    const [creada] = await tx
      .insert(recepcion)
      .values({
        proveedorId: orden.proveedorId,
        ordenCompraId: orden.id,
        almacenId: orden.almacenDestinoId,
        fecha: ahora,
        estado: "liberada",
        conCreditoFiscal: orden.conCreditoFiscal,
        ingresadaEn: ahora,
        guiaProveedor: datos.guiaProveedor,
        observacion: [datos.observacion, nota].filter(Boolean).join("\n") || null,
        ...totalesCompra(lineas),
        createdBy: actor.id,
      })
      .returning({ id: recepcion.id, numero: recepcion.numero });
    if (!creada) throw new Error("No se pudo crear la recepción.");
    const guardadas = await tx
      .insert(recepcionLinea)
      .values(lineas.map(({ recibidoDespues: _, ...l }) => ({ ...l, recepcionId: creada.id })))
      .returning({ id: recepcionLinea.id, skuId: recepcionLinea.skuId });
    const idDeLinea = new Map(guardadas.map((g) => [g.skuId, g.id]));
    await guardarSeriesDeRecepcion(
      tx,
      guardadas.map((g) => ({ recepcionLineaId: g.id, skuId: g.skuId })),
      datos.series ?? {},
    );

    await ingresarCompraEn(tx, {
      actorId: actor.id,
      almacenId: orden.almacenDestinoId,
      fecha: ahora,
      lineas: lineas.map((l) => ({
        recepcionLineaId: idDeLinea.get(l.skuId) ?? "",
        skuId: l.skuId,
        cantidad: l.cantidad,
        costoUnitario: l.costoUnitario,
      })),
    });

    for (const l of lineas) {
      await tx
        .update(ordenCompraLinea)
        .set({ cantidadRecibida: l.recibidoDespues })
        .where(eq(ordenCompraLinea.id, l.ordenCompraLineaId));
    }
    await tx
      .update(ordenCompra)
      .set({ estado: resultado.estadoOrden })
      .where(eq(ordenCompra.id, orden.id));

    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "recepcion",
      entidadId: creada.id,
      despues: {
        numero: creada.numero,
        orden: orden.numero,
        estadoOrdenAntes: orden.estado,
        estadoOrden: resultado.estadoOrden,
        entra: resultado.entra,
        excedentes: resultado.excedentes,
        fueraDeOrden: resultado.fueraDeOrden,
      },
      ip,
    });
    return {
      id: creada.id,
      numero: creada.numero,
      estadoOrden: resultado.estadoOrden,
      excedentes: resultado.excedentes,
      fueraDeOrden: resultado.fueraDeOrden,
    };
  });
}

export const esquemaRecepcionSinOrden = z.object({
  proveedorId: z.uuid(),
  almacenId: z.uuid(),
  /** Con factura (el IGV es crédito fiscal). Con boleta o sin comprobante, `false`. */
  conCreditoFiscal: z.boolean(),
  guiaProveedor: esquemaTextoOpcional(40),
  observacion: esquemaTextoOpcional(500),
  lineas: esquemaLineasCompra,
  /** Por SKU con serie: se guardan con la línea y se crean al liberarse (garantias.md 4.3). */
  series: esquemaSeriesPorSku,
});
export type DatosRecepcionSinOrden = z.input<typeof esquemaRecepcionSinOrden>;

/**
 * Registra la compra hecha en el momento, sin orden. Queda `por_liberar` con los niveles que le
 * tocan por su monto y **no entra al stock** hasta su última liberación.
 */
export async function crearRecepcionSinOrden(
  actor: Actor,
  entrada: DatosRecepcionSinOrden,
  ip: string | null,
): Promise<{ id: string; numero: string; nivelesRequeridos: NivelesLiberacion }> {
  autorizar(actor, "compras.gestionar");
  const datos = esquemaRecepcionSinOrden.parse(entrada);
  const { lineas, totales } = calcularLineasDigitadas(datos.lineas);
  return obtenerDb().transaction(async (tx) => {
    await verificarProveedorActivo(tx, datos.proveedorId);
    await verificarAlmacenDeCompra(tx, datos.almacenId);
    await verificarSkusActivos(
      tx,
      lineas.map((l) => l.skuId),
    );
    const niveles = nivelesRequeridos(totales.total, await leerPoliticaLiberacion(tx));

    const [creada] = await tx
      .insert(recepcion)
      .values({
        proveedorId: datos.proveedorId,
        almacenId: datos.almacenId,
        estado: "por_liberar",
        conCreditoFiscal: datos.conCreditoFiscal,
        nivelesRequeridos: niveles,
        guiaProveedor: datos.guiaProveedor,
        observacion: datos.observacion,
        ...totales,
        createdBy: actor.id,
      })
      .returning({ id: recepcion.id, numero: recepcion.numero });
    if (!creada) throw new Error("No se pudo crear la recepción.");
    const conCosto = lineas.map((l) => ({
      ...l,
      recepcionId: creada.id,
      costoUnitario: costoUnitarioCompra(l, { conCreditoFiscal: datos.conCreditoFiscal }),
      costoOrigen: "manual" as const,
    }));
    const guardadas = await tx.insert(recepcionLinea).values(conCosto).returning({
      id: recepcionLinea.id,
      skuId: recepcionLinea.skuId,
      cantidad: recepcionLinea.cantidad,
    });
    await guardarSeriesDeRecepcion(
      tx,
      guardadas.map((g) => ({ recepcionLineaId: g.id, skuId: g.skuId, cantidad: g.cantidad })),
      datos.series ?? {},
    );
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "recepcion",
      entidadId: creada.id,
      despues: {
        numero: creada.numero,
        proveedorId: datos.proveedorId,
        almacenId: datos.almacenId,
        conCreditoFiscal: datos.conCreditoFiscal,
        ...totales,
        nivelesRequeridos: niveles,
        lineas: conCosto,
      },
      ip,
    });
    return { ...creada, nivelesRequeridos: niveles };
  });
}

async function leerRecepcionBloqueada(tx: Tx, recepcionId: string) {
  const [fila] = await tx
    .select()
    .from(recepcion)
    .where(eq(recepcion.id, z.uuid().parse(recepcionId)))
    .for("update");
  if (!fila) throw new ErrorDeNegocio("RECEPCION_NO_EXISTE", "La recepción no existe.");
  return fila;
}

async function decidirRecepcion(
  actor: Actor,
  recepcionId: string,
  decision: DecisionLiberacion,
  ip: string | null,
  ahora: Date,
): Promise<{ nivel: NivelesLiberacion; completa: boolean }> {
  return obtenerDb().transaction(async (tx) => {
    const rc = await leerRecepcionBloqueada(tx, recepcionId);
    const resultado = await decidirLiberacion(
      tx,
      actor,
      { tipo: "recepcion", ...rc, ronda: 0 },
      decision,
    );
    const liberada = decision.tipo === "liberar" && resultado.completa;
    const estado = decision.tipo === "rechazar" ? "rechazada" : liberada ? "liberada" : rc.estado;

    if (liberada) {
      // La última liberación y el ingreso al stock van juntos.
      const lineas = await tx
        .select({
          recepcionLineaId: recepcionLinea.id,
          skuId: recepcionLinea.skuId,
          cantidad: recepcionLinea.cantidad,
          costoUnitario: recepcionLinea.costoUnitario,
        })
        .from(recepcionLinea)
        .where(eq(recepcionLinea.recepcionId, rc.id))
        .orderBy(asc(recepcionLinea.id));
      await ingresarCompraEn(tx, {
        actorId: actor.id,
        almacenId: rc.almacenId,
        fecha: ahora,
        lineas,
      });
    }
    if (estado !== rc.estado) {
      await tx
        .update(recepcion)
        .set({ estado, ingresadaEn: liberada ? ahora : null })
        .where(eq(recepcion.id, rc.id));
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: decision.tipo,
      entidad: "recepcion",
      entidadId: rc.id,
      antes: { estado: rc.estado },
      despues: {
        estado,
        numero: rc.numero,
        total: rc.total,
        nivel: resultado.nivel,
        nivelesRequeridos: rc.nivelesRequeridos,
        ...(decision.tipo === "rechazar" ? { motivo: decision.motivo.trim() } : {}),
      },
      ip,
    });
    return resultado;
  });
}

/** Da la liberación que toca a una compra sin orden. Con la última, entra al stock. */
export function liberarRecepcion(
  actor: Actor,
  recepcionId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ nivel: NivelesLiberacion; completa: boolean }> {
  return decidirRecepcion(actor, recepcionId, { tipo: "liberar" }, ip, ahora);
}

/** Rechaza, con motivo, una compra sin orden: no entra al stock. */
export async function rechazarRecepcion(
  actor: Actor,
  recepcionId: string,
  motivo: string,
  ip: string | null,
): Promise<void> {
  const texto = z.string().max(500).parse(motivo);
  await decidirRecepcion(actor, recepcionId, { tipo: "rechazar", motivo: texto }, ip, new Date());
}
