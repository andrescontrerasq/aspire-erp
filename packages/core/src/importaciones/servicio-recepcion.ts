// Recepción contra el expediente (docs/modulos/importaciones.md, sección 8): la misma recepción
// ciega de compras, contra el expediente en vez de una orden. Lo que entra lleva el costo
// provisional vigente (con los gastos estimados) y entra al kardex como `ingreso_compra` en la
// misma transacción. Quien recibe no ve cantidades pedidas, FOB ni costos (IM-39).
import { obtenerDb } from "@aspire/db";
import { importacion, importacionLinea, recepcion, recepcionLinea, sku } from "@aspire/db/schema";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { notaLoQueNoEntro, type LineaCantidadCompra } from "../compras";
import { esquemaTextoOpcional, leerAlmacenDeCompra } from "../compras/servicio-comun";
import { aTexto, monto, multiplicar, redondear, sumar } from "../dinero";
import { ingresarCompraEn } from "../inventario/servicio-kardex";
import { guardarSeriesDeRecepcion } from "../series/servicio";
import { costoProvisional, recibirContraExpediente } from "./reglas";
import { LIMITE_LINEAS_IMPORTACION } from "./servicio-expedientes";
import {
  datosCosteo,
  leerDua,
  leerGastosVigentes,
  leerImportacionBloqueada,
  leerLineas,
} from "./servicio-comun";

export const esquemaRecepcionImportacion = z.object({
  importacionId: z.uuid(),
  guiaProveedor: esquemaTextoOpcional(40),
  observacion: esquemaTextoOpcional(500),
  /** Lo contado a ciegas: un SKU puede repetirse. */
  lecturas: z
    .array(z.object({ skuId: z.uuid(), cantidad: z.number().int() }))
    .max(LIMITE_LINEAS_IMPORTACION * 10),
  /** Por SKU con serie, una por unidad que entra (garantias.md 4.3). */
  series: z.record(z.uuid(), z.array(z.string().max(60)).max(9999)).optional(),
});
export type DatosRecepcionImportacion = z.input<typeof esquemaRecepcionImportacion>;

/** Lo que se le dice a quien recibió: sin costos ni montos. */
export interface ResultadoRecepcionImportacion {
  id: string;
  numero: string;
  estadoImportacion: "recibida_parcial" | "recibida";
  excedentes: LineaCantidadCompra[];
  fueraDelExpediente: LineaCantidadCompra[];
}

/**
 * Recibe contra un expediente emitido o recibido en parte, con su DUA (IM-17). Entra solo lo
 * pendiente de cada línea (IM-20), al costo provisional (IM-18, IM-19). El expediente queda
 * bloqueado mientras tanto: dos recepciones a la vez no reciben lo mismo.
 */
export async function recibirImportacion(
  actor: Actor,
  entrada: DatosRecepcionImportacion,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<ResultadoRecepcionImportacion> {
  const datos = esquemaRecepcionImportacion.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, datos.importacionId);
    const destino = await leerAlmacenDeCompra(tx, exp.almacenDestinoId);
    autorizar(
      actor,
      "compras.recibir",
      destino.localId === null ? {} : { localId: destino.localId },
    );

    const lineas = await leerLineas(tx, exp.id);
    const dua = await leerDua(tx, exp.id);
    const resultado = recibirContraExpediente(
      { estado: exp.estado, tieneDua: dua !== null },
      lineas.map((l) => ({ skuId: l.skuId, cantidad: l.cantidad, recibido: l.cantidadRecibida })),
      datos.lecturas,
    );

    // El costo provisional de hoy: FOB y cargos registrados (con los estimados) sobre la factura.
    const provisional = costoProvisional(
      datosCosteo(exp, lineas, dua, await leerGastosVigentes(tx, exp.id)),
    );
    const costoDe = new Map(provisional.map((p) => [p.skuId, p.costoUnitario]));
    const lineaDe = new Map(lineas.map((l) => [l.skuId, l]));
    const entran = resultado.entra.map((e) => {
      const linea = lineaDe.get(e.skuId);
      const costoUnitario = costoDe.get(e.skuId);
      if (!linea || !costoUnitario) {
        throw new Error(`El SKU ${e.skuId} no está en el expediente ${exp.numero}.`);
      }
      const base = aTexto(redondear(multiplicar(monto(String(e.cantidad)), monto(costoUnitario))));
      return {
        importacionLineaId: linea.id,
        skuId: e.skuId,
        cantidad: e.cantidad,
        // Lo que vale en el kardex: el IGV de importación es crédito fiscal y está en la DUA.
        valorUnitario: costoUnitario,
        afectacionIgv: "10" as const,
        baseImponible: base,
        igv: "0.00",
        total: base,
        costoUnitario,
        costoOrigen: "importacion" as const,
        recibidoDespues: linea.cantidadRecibida + e.cantidad,
      };
    });

    const noEntran = [...resultado.excedentes, ...resultado.fueraDeOrden].map((l) => l.skuId);
    const codigos = new Map(
      noEntran.length === 0
        ? []
        : (
            await tx
              .select({ id: sku.id, codigo: sku.codigoSku })
              .from(sku)
              .where(inArray(sku.id, noEntran))
          ).map((f) => [f.id, f.codigo]),
    );
    const nota = notaLoQueNoEntro(
      resultado.excedentes,
      resultado.fueraDeOrden,
      (skuId) => codigos.get(skuId) ?? "SKU desconocido",
    );
    const total = aTexto(sumar(monto("0"), ...entran.map((l) => monto(l.baseImponible))));

    const [creada] = await tx
      .insert(recepcion)
      .values({
        proveedorId: exp.proveedorId,
        importacionId: exp.id,
        almacenId: exp.almacenDestinoId,
        fecha: ahora,
        estado: "liberada",
        conCreditoFiscal: true,
        ingresadaEn: ahora,
        guiaProveedor: datos.guiaProveedor,
        observacion: [datos.observacion, nota].filter(Boolean).join("\n") || null,
        baseImponible: total,
        igv: "0.00",
        total,
        createdBy: actor.id,
      })
      .returning({ id: recepcion.id, numero: recepcion.numero });
    if (!creada) throw new Error("No se pudo crear la recepción.");
    const guardadas = await tx
      .insert(recepcionLinea)
      .values(entran.map(({ recibidoDespues: _, ...l }) => ({ ...l, recepcionId: creada.id })))
      .returning({ id: recepcionLinea.id, skuId: recepcionLinea.skuId });
    const idDe = new Map(guardadas.map((g) => [g.skuId, g.id]));
    await guardarSeriesDeRecepcion(
      tx,
      guardadas.map((g) => ({ recepcionLineaId: g.id, skuId: g.skuId })),
      datos.series ?? {},
    );

    await ingresarCompraEn(tx, {
      actorId: actor.id,
      almacenId: exp.almacenDestinoId,
      fecha: ahora,
      lineas: entran.map((l) => ({
        recepcionLineaId: idDe.get(l.skuId) ?? "",
        skuId: l.skuId,
        cantidad: l.cantidad,
        costoUnitario: l.costoUnitario,
      })),
    });
    for (const l of entran) {
      await tx
        .update(importacionLinea)
        .set({ cantidadRecibida: l.recibidoDespues })
        .where(eq(importacionLinea.id, l.importacionLineaId));
    }
    await tx
      .update(importacion)
      .set({ estado: resultado.estadoOrden })
      .where(eq(importacion.id, exp.id));

    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "recepcion",
      entidadId: creada.id,
      despues: {
        numero: creada.numero,
        expediente: exp.numero,
        estadoAntes: exp.estado,
        estado: resultado.estadoOrden,
        entra: entran.map((l) => ({
          skuId: l.skuId,
          cantidad: l.cantidad,
          costoProvisional: l.costoUnitario,
        })),
        excedentes: resultado.excedentes,
        fueraDelExpediente: resultado.fueraDeOrden,
      },
      ip,
    });
    return {
      id: creada.id,
      numero: creada.numero,
      estadoImportacion: resultado.estadoOrden,
      excedentes: resultado.excedentes,
      fueraDelExpediente: resultado.fueraDeOrden,
    };
  });
}
