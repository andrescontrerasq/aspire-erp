// La unidad fallada dentro de la empresa (docs/modulos/garantias.md 6.4 y 7): lo que responde el
// proveedor por la unidad que está en el almacén de garantía. Se registra aunque el caso con el
// cliente ya esté cerrado (el trigger de la 0058 deja cambiar solo estas columnas).
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  garantiaCaso,
  garantiaEvento,
  numeroSerie,
  proveedor,
  ventaLinea,
} from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { crearAjusteEn } from "../inventario/servicio-ajustes";
import { bloquearExistencias, registrarMovimientos } from "../inventario/servicio-kardex";
import { almacenGarantia } from "./almacen";
import { efectoSobreUnidadEnGarantia } from "./reglas";

export const esquemaLiquidarUnidad = z.discriminatedUnion("destino", [
  z.object({
    destino: z.literal("repuesta"),
    /** El almacén (normal) donde entra la unidad buena. */
    almacenId: z.uuid(),
    /** Si controla serie: las series nuevas, una por unidad. */
    series: z.array(z.string().max(60)).max(9999).optional(),
    proveedorId: z.uuid().optional(),
  }),
  z.object({
    destino: z.literal("nota_credito_proveedor"),
    numero: z.string().trim().min(1).max(40),
    /** Sin IGV, como el costo (sección 7). */
    monto: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Monto inválido."),
    proveedorId: z.uuid().optional(),
  }),
  z.object({ destino: z.literal("danado"), proveedorId: z.uuid().optional() }),
]);
export type DatosLiquidarUnidad = z.input<typeof esquemaLiquidarUnidad>;

/**
 * 6.4: el proveedor repone (sale la fallada y entra la buena al mismo costo, con su serie nueva),
 * da una nota de crédito (sale la fallada y se anota la nota) o no la cubre (ajuste `dañado` en
 * borrador, que se aprueba como cualquier ajuste). Solo con la unidad `en_garantia`
 * (`UNIDAD_NO_EN_GARANTIA`). `garantias.gestionar` en la tienda del caso.
 */
export async function liquidarUnidad(
  actor: Actor,
  casoId: string,
  entrada: DatosLiquidarUnidad,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ ajusteId: string | null; numeroSerieRepuestaId: string | null }> {
  const datos = esquemaLiquidarUnidad.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const [caso] = await tx
      .select()
      .from(garantiaCaso)
      .where(eq(garantiaCaso.id, z.uuid().parse(casoId)))
      .for("update");
    if (!caso) throw new ErrorDeNegocio("CASO_NO_EXISTE", "Ese caso de garantía no existe.");
    autorizar(actor, "garantias.gestionar", { localId: caso.localId, ahora });
    if (caso.unidadDestino !== "en_garantia") {
      throw new ErrorDeNegocio(
        "UNIDAD_NO_EN_GARANTIA",
        "La unidad de este caso no está en el almacén de garantía.",
      );
    }
    const proveedorId = datos.proveedorId ?? caso.proveedorId;
    if (datos.proveedorId) {
      const [p] = await tx
        .select({ activo: proveedor.activo })
        .from(proveedor)
        .where(eq(proveedor.id, datos.proveedorId));
      if (!p) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
    }
    const garantia = await almacenGarantia(tx, caso.localId, actor.id);
    const [linea] = await tx
      .select({ costoUnitario: ventaLinea.costoUnitario })
      .from(ventaLinea)
      .where(eq(ventaLinea.id, caso.ventaLineaId));
    const costoFallada = exigir(linea, "El caso no tiene su línea de venta.").costoUnitario;
    const seriesFallada =
      caso.numeroSerieId === null
        ? []
        : (
            await tx
              .select({ serie: numeroSerie.serie })
              .from(numeroSerie)
              .where(eq(numeroSerie.id, caso.numeroSerieId))
          ).map((s) => s.serie);
    const conSerie = seriesFallada.length > 0;

    let ajusteId: string | null = null;
    let numeroSerieRepuestaId: string | null = null;
    if (datos.destino === "danado") {
      efectoSobreUnidadEnGarantia("no_cubre");
      const ajuste = await crearAjusteEn(tx, {
        actorId: actor.id,
        almacenId: garantia,
        motivo: "dañado",
        observacion: `Garantía ${caso.numero}: el proveedor no la cubre`,
        lineas: [
          {
            skuId: caso.skuId,
            diferencia: -caso.cantidad,
            series: seriesFallada.map((serie) => ({ serie, sentido: "sale" as const })),
          },
        ],
        ip,
        ahora,
      });
      ajusteId = ajuste.id;
    } else {
      const efecto = efectoSobreUnidadEnGarantia(
        datos.destino === "repuesta" ? "repone" : "nota_credito",
      );
      let destino: string | null = null;
      if (datos.destino === "repuesta") {
        const [a] = await tx
          .select({ tipo: almacen.tipo, activo: almacen.activo })
          .from(almacen)
          .where(eq(almacen.id, datos.almacenId));
        if (a?.tipo !== "normal" || !a.activo) {
          throw new ErrorDeNegocio(
            "ALMACEN_INVALIDO",
            "La unidad repuesta entra a un almacén de venta activo.",
          );
        }
        destino = datos.almacenId;
      }
      const existencias = await bloquearExistencias(tx, [
        { almacenId: garantia, skuId: caso.skuId },
        ...(destino ? [{ almacenId: destino, skuId: caso.skuId }] : []),
      ]);
      const registrados = await registrarMovimientos(tx, {
        actorId: actor.id,
        existencias,
        fecha: ahora,
        movimientos: efecto.kardex.map((m) =>
          m.tipo === "salida_garantia_proveedor"
            ? {
                almacenId: garantia,
                skuId: caso.skuId,
                pedido: { tipo: "salida_garantia_proveedor" as const, cantidad: caso.cantidad },
                origen: { garantiaCasoId: caso.id },
                series: conSerie ? seriesFallada : undefined,
              }
            : {
                almacenId: exigir(destino, "Falta el almacén de la unidad repuesta."),
                skuId: caso.skuId,
                // Al mismo costo con que entró la fallada: el costo para la empresa es cero.
                pedido: {
                  tipo: "ingreso_garantia_proveedor" as const,
                  cantidad: caso.cantidad,
                  costoUnitario: costoFallada,
                },
                origen: { garantiaCasoId: caso.id },
                series: conSerie ? (datos.destino === "repuesta" ? datos.series : []) : undefined,
              },
        ),
      });
      numeroSerieRepuestaId = registrados[1]?.numeroSerieIds[0] ?? null;
    }

    await tx
      .update(garantiaCaso)
      .set({
        unidadDestino: datos.destino,
        proveedorId,
        notaProveedorNumero: datos.destino === "nota_credito_proveedor" ? datos.numero : null,
        notaProveedorMonto: datos.destino === "nota_credito_proveedor" ? datos.monto : null,
        ajusteDanadoId: ajusteId,
        numeroSerieRepuestaId,
        updatedAt: ahora,
      })
      .where(eq(garantiaCaso.id, caso.id));
    await tx.insert(garantiaEvento).values({
      casoId: caso.id,
      accion: "liquidar_unidad",
      estadoAnterior: caso.estado,
      estadoNuevo: caso.estado,
      detalle: datos.destino,
      usuarioId: actor.id,
      fecha: ahora,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "garantia_caso",
      entidadId: caso.id,
      antes: { unidadDestino: caso.unidadDestino },
      despues: {
        unidadDestino: datos.destino,
        proveedorId,
        ajusteId,
        numeroSerieRepuestaId,
        ...(datos.destino === "nota_credito_proveedor"
          ? { notaProveedor: datos.numero, monto: datos.monto }
          : {}),
      },
      ip,
    });
    return { ajusteId, numeroSerieRepuestaId };
  });
}
