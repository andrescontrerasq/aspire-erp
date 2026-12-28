// La marca «paga ICBPER» de un producto y la tarifa del impuesto (docs/modulos/bolsas.md, reglas 1
// y 4; migración 0061).
import { obtenerDb } from "@aspire/db";
import { icbperTarifa, producto } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";

export const MENSAJE_BOLSA_SIN_WEB =
  "Una bolsa plástica solo se vende en la caja: no se publica en la web.";

/**
 * Marca o desmarca un producto como bolsa plástica que paga ICBPER. Debe ser gravado, por unidad,
 * sin serie y no estar publicado en la web. No cambia las ventas ya hechas: cada una guarda su
 * impuesto.
 * Lanza `ErrorDeNegocio`: `PRODUCTO_NO_EXISTE`, `BOLSA_NO_GRAVADA`, `BOLSA_SIN_WEB`, `BOLSA_CON_SERIE`.
 */
export async function marcarPagaIcbper(
  actor: Actor,
  productoId: string,
  pagaIcbper: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({
        pagaIcbper: producto.pagaIcbper,
        afectacionIgv: producto.afectacionIgv,
        unidadMedida: producto.unidadMedida,
        publicadoWeb: producto.publicadoWeb,
        controlaSerie: producto.controlaSerie,
      })
      .from(producto)
      .where(eq(producto.id, productoId))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
    if (antes.pagaIcbper === pagaIcbper) return;
    if (pagaIcbper) {
      if (antes.afectacionIgv !== "10" || antes.unidadMedida !== "NIU") {
        throw new ErrorDeNegocio(
          "BOLSA_NO_GRAVADA",
          "Una bolsa plástica se vende por unidad y con IGV.",
        );
      }
      if (antes.publicadoWeb) throw new ErrorDeNegocio("BOLSA_SIN_WEB", MENSAJE_BOLSA_SIN_WEB);
      if (antes.controlaSerie) {
        throw new ErrorDeNegocio("BOLSA_CON_SERIE", "Una bolsa plástica no lleva número de serie.");
      }
    }
    await tx.update(producto).set({ pagaIcbper }).where(eq(producto.id, productoId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "producto",
      entidadId: productoId,
      antes: { pagaIcbper: !pagaIcbper },
      despues: { pagaIcbper },
      ip,
    });
  });
}

/** Todas las tarifas del ICBPER; `tarifaIcbperVigente` elige la del día de la venta. */
export async function leerTarifasIcbper(
  db: Ejecutor,
): Promise<{ vigenteDesde: string; monto: string }[]> {
  return db
    .select({ vigenteDesde: icbperTarifa.vigenteDesde, monto: icbperTarifa.monto })
    .from(icbperTarifa);
}
