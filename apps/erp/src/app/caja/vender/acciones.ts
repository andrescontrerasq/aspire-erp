"use server";

// Acciones de la pantalla de venta (docs/modulos/pos.md, secciones 5 a 7; entregas C2a y C2b).
// Devuelven datos a la pantalla en lugar de redirigir: si la sesión del POS venció a la mitad de
// una venta, la pantalla guarda el carrito y manda a ingresar de nuevo (sección 3).
// Toda la autorización y la validación la hace `core`, con la caja del token del equipo.
import {
  aprobarConPin,
  buscarParaVender,
  cancelarSolicitudes,
  consultarSolicitudes,
  cotizarVenta,
  esErrorDeNegocio,
  listarAprobadores,
  registrarVenta,
  solicitarAprobacion,
  type ActorConDatos,
  type AprobacionesPedidas,
  type Aprobador,
  type Cotizacion,
  type DatosCotizacion,
  type DatosVenta,
  type EstadoAprobacion,
  type LineaAAprobar,
  type ResultadoBusquedaVenta,
  type VentaRegistrada,
} from "@aspire/core";
import { ZodError } from "zod";
import { tokenEquipo } from "@/servidor/caja";
import { obtenerIp, obtenerSesionActual } from "@/servidor/sesion";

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

async function responder<T>(accion: (actor: ActorConDatos) => Promise<T>): Promise<Respuesta<T>> {
  const sesion = await obtenerSesionActual();
  if (!sesion || sesion.actor.debeCambiarClave) {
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

export async function accionBuscarParaVender(
  texto: string,
): Promise<Respuesta<ResultadoBusquedaVenta>> {
  return responder(async (actor) =>
    buscarParaVender(actor, await tokenEquipo(), typeof texto === "string" ? texto : ""),
  );
}

export async function accionCotizar(datos: DatosCotizacion): Promise<Respuesta<Cotizacion>> {
  return responder(async (actor) => cotizarVenta(actor, await tokenEquipo(), datos));
}

export async function accionCobrar(datos: DatosVenta): Promise<Respuesta<VentaRegistrada>> {
  return responder(async (actor) =>
    registrarVenta(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}

/** Quiénes pueden aprobar con su PIN en esta caja (solo nombres). */
export async function accionListarAprobadores(): Promise<Respuesta<Aprobador[]>> {
  return responder(async (actor) => listarAprobadores(actor, await tokenEquipo()));
}

export async function accionAprobarConPin(datos: {
  aprobadorId: string;
  pin: string;
  lineas: LineaAAprobar[];
}): Promise<Respuesta<AprobacionesPedidas>> {
  return responder(async (actor) =>
    aprobarConPin(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}

export async function accionSolicitarAprobacion(
  lineas: LineaAAprobar[],
): Promise<Respuesta<AprobacionesPedidas>> {
  return responder(async (actor) =>
    solicitarAprobacion(actor, await tokenEquipo(), lineas, await obtenerIp()),
  );
}

export async function accionConsultarSolicitudes(
  ids: string[],
): Promise<Respuesta<EstadoAprobacion[]>> {
  return responder(async (actor) => consultarSolicitudes(actor, await tokenEquipo(), ids));
}

export async function accionCancelarSolicitudes(ids: string[]): Promise<Respuesta<null>> {
  return responder(async (actor) => {
    await cancelarSolicitudes(actor, await tokenEquipo(), ids);
    return null;
  });
}
