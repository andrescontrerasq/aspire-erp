// Correlativo de la serie de una caja (docs/modulos/pos.md, sección 5): se toma dentro de la
// transacción del documento con `UPDATE … RETURNING`; si la transacción falla, el número no se
// consume.
import { serie } from "@aspire/db/schema";
import { and, asc, eq, isNull, like, sql, type SQL } from "drizzle-orm";
import { ErrorDeNegocio } from "../errores";
import type { Tx } from "../inventario/servicio-kardex";

const NOMBRES = {
  "01": "facturas",
  "03": "boletas",
  "07": "notas de crédito",
} as const;

export interface NumeroTomado {
  serieId: string;
  serie: string;
  correlativo: number;
}

/**
 * Bloquea la serie activa de la caja para ese tipo y toma el número siguiente. En notas de
 * crédito, `letra` es la del comprobante que modifican (B para boletas, F para facturas).
 * Lanza `ErrorDeNegocio` `SIN_SERIE`.
 */
export async function tomarCorrelativo(
  tx: Tx,
  datos: { cajaId: string; tipo: "01" | "03" | "07"; letra?: "B" | "F"; ahora: Date },
): Promise<NumeroTomado> {
  return tomarDeSerie(tx, eq(serie.cajaId, datos.cajaId), "Esta caja", datos);
}

/**
 * Lo mismo para un local virtual (las ventas por chat: sus series no están ligadas a una caja;
 * docs/modulos/pedidos-mensaje.md, sección 9). Lanza `ErrorDeNegocio` `SIN_SERIE`.
 */
export async function tomarCorrelativoDeLocal(
  tx: Tx,
  datos: { localId: string; tipo: "01" | "03" | "07"; letra?: "B" | "F"; ahora: Date },
): Promise<NumeroTomado> {
  return tomarDeSerie(
    tx,
    and(eq(serie.localId, datos.localId), isNull(serie.cajaId)),
    "Este local",
    datos,
  );
}

async function tomarDeSerie(
  tx: Tx,
  dueno: SQL | undefined,
  nombreDelDueno: string,
  datos: { tipo: "01" | "03" | "07"; letra?: "B" | "F"; ahora: Date },
): Promise<NumeroTomado> {
  const [fila] = await tx
    .select({ id: serie.id, serie: serie.serie })
    .from(serie)
    .where(
      and(
        dueno,
        eq(serie.tipoDocumento, datos.tipo),
        eq(serie.activo, true),
        datos.letra ? like(serie.serie, `${datos.letra}%`) : undefined,
      ),
    )
    .orderBy(asc(serie.serie))
    .limit(1)
    .for("update");
  if (!fila) {
    const sobre = datos.tipo === "07" && datos.letra === "F" ? " de facturas" : "";
    const deBoletas = datos.tipo === "07" && datos.letra === "B" ? " de boletas" : "";
    throw new ErrorDeNegocio(
      "SIN_SERIE",
      `${nombreDelDueno} no tiene serie de ${NOMBRES[datos.tipo]}${sobre}${deBoletas}.`,
    );
  }
  const [numero] = await tx
    .update(serie)
    .set({ ultimoCorrelativo: sql`${serie.ultimoCorrelativo} + 1`, updatedAt: datos.ahora })
    .where(eq(serie.id, fila.id))
    .returning({ correlativo: serie.ultimoCorrelativo });
  if (!numero) throw new Error("No se pudo tomar el correlativo.");
  return { serieId: fila.id, serie: fila.serie, correlativo: numero.correlativo };
}
