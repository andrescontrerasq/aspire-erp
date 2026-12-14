// Respuesta de las acciones de la caja (venta, ventas del turno): devuelven datos a la pantalla en
// lugar de redirigir. Si la sesión del POS venció a la mitad, la pantalla manda a ingresar sin
// perder lo que estaba haciendo (pos.md, sección 3). Toda la autorización la hace `core`.
import { esErrorDeNegocio, type ActorConDatos } from "@aspire/core";
import { ZodError } from "zod";
import { obtenerSesionActual, tienePasoPendiente } from "@/servidor/sesion";

export type Respuesta<T> =
  | { ok: true; datos: T }
  | {
      ok: false;
      error: string;
      /** La sesión venció: la pantalla manda a ingresar y conserva el carrito. */
      sesionVencida?: boolean;
      /** Los SKUs del carrito a los que se refiere el error (stock, aprobación…). */
      skuIds?: string[];
    };

export async function responder<T>(
  accion: (actor: ActorConDatos) => Promise<T>,
): Promise<Respuesta<T>> {
  const sesion = await obtenerSesionActual();
  if (!sesion || tienePasoPendiente(sesion)) {
    return { ok: false, error: "Tu sesión venció. Vuelve a ingresar.", sesionVencida: true };
  }
  try {
    return { ok: true, datos: await accion(sesion.actor) };
  } catch (error) {
    if (esErrorDeNegocio(error)) {
      const conSkus = error as {
        skuIds?: readonly string[];
        faltantes?: readonly { skuId: string }[];
      };
      const skuIds = conSkus.skuIds ?? conSkus.faltantes?.map((f) => f.skuId);
      return { ok: false, error: error.message, ...(skuIds ? { skuIds: [...skuIds] } : {}) };
    }
    if (error instanceof ZodError) {
      return { ok: false, error: error.issues[0]?.message ?? "Revisa los datos." };
    }
    throw error;
  }
}
