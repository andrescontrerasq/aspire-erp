// La unidad fallada dentro de la empresa (docs/modulos/garantias.md 6.4 y 7): lo que responde el
// proveedor por la unidad que está en el almacén de garantía. Se registra aunque el caso con el
// cliente ya esté cerrado (el trigger de la 0058 deja cambiar solo estas columnas), y también la
// unidad que mandó al almacén de garantía la devolución por falla del POS, sin caso (GS-42).
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  garantiaCaso,
  garantiaEvento,
  garantiaUnidad,
  movimientoKardex,
  numeroSerie,
  numeroSerieMovimiento,
  proveedor,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { crearAjusteEn } from "../inventario/servicio-ajustes";
import {
  bloquearExistencias,
  registrarMovimientos,
  type OrigenMovimiento,
  type Tx,
} from "../inventario/servicio-kardex";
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

/** La unidad en el almacén de garantía, venga de un caso o de una devolución por falla. */
interface UnidadEnGarantia {
  origen: OrigenMovimiento;
  localId: string;
  skuId: string;
  cantidad: number;
  /** El costo con que entró la fallada (el de la línea de venta). */
  costoFallada: string;
  seriesFallada: string[];
  etiqueta: string;
}

type Liquidacion = z.output<typeof esquemaLiquidarUnidad>;

async function verificarProveedor(tx: Tx, proveedorId: string | undefined): Promise<void> {
  if (!proveedorId) return;
  const [p] = await tx
    .select({ id: proveedor.id })
    .from(proveedor)
    .where(eq(proveedor.id, proveedorId));
  if (!p) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
}

/** 6.4: mueve el kardex (o crea el ajuste dañado) según lo que respondió el proveedor. */
async function liquidarEnGarantia(
  tx: Tx,
  actorId: string,
  u: UnidadEnGarantia,
  datos: Liquidacion,
  ip: string | null,
  ahora: Date,
): Promise<{ ajusteId: string | null; numeroSerieRepuestaId: string | null }> {
  const garantia = await almacenGarantia(tx, u.localId, actorId);
  const conSerie = u.seriesFallada.length > 0;
  if (datos.destino === "danado") {
    efectoSobreUnidadEnGarantia("no_cubre");
    const ajuste = await crearAjusteEn(tx, {
      actorId,
      almacenId: garantia,
      motivo: "dañado",
      observacion: `Garantía ${u.etiqueta}: el proveedor no la cubre`,
      lineas: [
        {
          skuId: u.skuId,
          diferencia: -u.cantidad,
          series: u.seriesFallada.map((serie) => ({ serie, sentido: "sale" as const })),
        },
      ],
      ip,
      ahora,
    });
    return { ajusteId: ajuste.id, numeroSerieRepuestaId: null };
  }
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
    { almacenId: garantia, skuId: u.skuId },
    ...(destino ? [{ almacenId: destino, skuId: u.skuId }] : []),
  ]);
  const registrados = await registrarMovimientos(tx, {
    actorId,
    existencias,
    fecha: ahora,
    movimientos: efecto.kardex.map((m) =>
      m.tipo === "salida_garantia_proveedor"
        ? {
            almacenId: garantia,
            skuId: u.skuId,
            pedido: { tipo: "salida_garantia_proveedor" as const, cantidad: u.cantidad },
            origen: u.origen,
            series: conSerie ? u.seriesFallada : undefined,
          }
        : {
            almacenId: exigir(destino, "Falta el almacén de la unidad repuesta."),
            skuId: u.skuId,
            // Al mismo costo con que entró la fallada: el costo para la empresa es cero.
            pedido: {
              tipo: "ingreso_garantia_proveedor" as const,
              cantidad: u.cantidad,
              costoUnitario: u.costoFallada,
            },
            origen: u.origen,
            series: conSerie ? (datos.destino === "repuesta" ? datos.series : []) : undefined,
          },
    ),
  });
  return { ajusteId: null, numeroSerieRepuestaId: registrados[1]?.numeroSerieIds[0] ?? null };
}

function detalleAuditoria(
  datos: Liquidacion,
  proveedorId: string | null,
  r: { ajusteId: string | null; numeroSerieRepuestaId: string | null },
) {
  return {
    unidadDestino: datos.destino,
    proveedorId,
    ...r,
    ...(datos.destino === "nota_credito_proveedor"
      ? { notaProveedor: datos.numero, monto: datos.monto }
      : {}),
  };
}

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
    await verificarProveedor(tx, datos.proveedorId);
    const proveedorId = datos.proveedorId ?? caso.proveedorId;
    const [linea] = await tx
      .select({ costoUnitario: ventaLinea.costoUnitario })
      .from(ventaLinea)
      .where(eq(ventaLinea.id, caso.ventaLineaId));
    const seriesFallada =
      caso.numeroSerieId === null
        ? []
        : (
            await tx
              .select({ serie: numeroSerie.serie })
              .from(numeroSerie)
              .where(eq(numeroSerie.id, caso.numeroSerieId))
          ).map((s) => s.serie);
    const r = await liquidarEnGarantia(
      tx,
      actor.id,
      {
        origen: { garantiaCasoId: caso.id },
        localId: caso.localId,
        skuId: caso.skuId,
        cantidad: caso.cantidad,
        costoFallada: exigir(linea, "El caso no tiene su línea de venta.").costoUnitario,
        seriesFallada,
        etiqueta: caso.numero,
      },
      datos,
      ip,
      ahora,
    );
    await tx
      .update(garantiaCaso)
      .set({
        unidadDestino: datos.destino,
        proveedorId,
        notaProveedorNumero: datos.destino === "nota_credito_proveedor" ? datos.numero : null,
        notaProveedorMonto: datos.destino === "nota_credito_proveedor" ? datos.monto : null,
        ajusteDanadoId: r.ajusteId,
        numeroSerieRepuestaId: r.numeroSerieRepuestaId,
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
      despues: detalleAuditoria(datos, proveedorId, r),
      ip,
    });
    return r;
  });
}

/**
 * GS-42: la unidad que la devolución por falla del POS mandó al almacén de garantía (6.1) se
 * liquida con el proveedor igual que la de un caso cerrado, sin crear un caso.
 */
export async function liquidarUnidadDevuelta(
  actor: Actor,
  garantiaUnidadId: string,
  entrada: DatosLiquidarUnidad,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ ajusteId: string | null; numeroSerieRepuestaId: string | null }> {
  const datos = esquemaLiquidarUnidad.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const [u] = await tx
      .select()
      .from(garantiaUnidad)
      .where(eq(garantiaUnidad.id, z.uuid().parse(garantiaUnidadId)))
      .for("update");
    if (!u) throw new ErrorDeNegocio("UNIDAD_NO_EXISTE", "Esa unidad en garantía no existe.");
    autorizar(actor, "garantias.gestionar", { localId: u.localId, ahora });
    if (u.unidadDestino !== "en_garantia") {
      throw new ErrorDeNegocio(
        "UNIDAD_NO_EN_GARANTIA",
        "Esta unidad ya no está en el almacén de garantía.",
      );
    }
    await verificarProveedor(tx, datos.proveedorId);
    const proveedorId = datos.proveedorId ?? u.proveedorId;
    // Las series que entraron con el reingreso de esa línea de la devolución.
    const series = await tx
      .select({ serie: numeroSerie.serie })
      .from(numeroSerieMovimiento)
      .innerJoin(
        movimientoKardex,
        eq(movimientoKardex.id, numeroSerieMovimiento.movimientoKardexId),
      )
      .innerJoin(numeroSerie, eq(numeroSerie.id, numeroSerieMovimiento.numeroSerieId))
      .where(
        and(
          eq(movimientoKardex.devolucionLineaId, u.devolucionLineaId),
          eq(movimientoKardex.tipo, "ingreso_devolucion"),
        ),
      );
    const r = await liquidarEnGarantia(
      tx,
      actor.id,
      {
        origen: { garantiaUnidadId: u.id },
        localId: u.localId,
        skuId: u.skuId,
        cantidad: u.cantidad,
        costoFallada: u.costoUnitario,
        seriesFallada: series.map((s) => s.serie),
        etiqueta: "de una devolución por falla",
      },
      datos,
      ip,
      ahora,
    );
    await tx
      .update(garantiaUnidad)
      .set({
        unidadDestino: datos.destino,
        proveedorId,
        notaProveedorNumero: datos.destino === "nota_credito_proveedor" ? datos.numero : null,
        notaProveedorMonto: datos.destino === "nota_credito_proveedor" ? datos.monto : null,
        ajusteDanadoId: r.ajusteId,
        numeroSerieRepuestaId: r.numeroSerieRepuestaId,
        liquidadaEn: ahora,
        liquidadaPor: actor.id,
        updatedAt: ahora,
      })
      .where(eq(garantiaUnidad.id, u.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "garantia_unidad",
      entidadId: u.id,
      antes: { unidadDestino: u.unidadDestino },
      despues: detalleAuditoria(datos, proveedorId, r),
      ip,
    });
    return r;
  });
}
