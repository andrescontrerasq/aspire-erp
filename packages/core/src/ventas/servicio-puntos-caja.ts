// Puntos desde la caja (docs/modulos/puntos.md, entrega 7.1d): inscribir al cliente, pedir y
// confirmar el código del canje y soltarlo. La tienda es la de la caja del equipo (permiso «L»);
// el tope del canje se mide con el carrito calculado en el servidor, no con lo que mande la
// pantalla. El canje se aplica y se vuelve a validar al cobrar (`registrarVenta`).
import { obtenerDb } from "@aspire/db";
import { z } from "zod";
import type { Actor } from "../acceso/permisos";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { ErrorDeNegocio } from "../errores";
import {
  confirmarCodigoCanje,
  inscribirEnPuntos,
  liberarCanje,
  pedirCodigoCanje,
} from "../puntos/servicio";
import type { ClavesCodigos } from "../tienda/mis-compras";
import { sinBolsas } from "./bolsas";
import { cotizarVenta, type DatosCotizacion } from "./servicio-carrito";

async function tiendaDeLaCaja(tokenEquipo: string | null | undefined): Promise<string> {
  return (await exigirCajaDelEquipo(obtenerDb(), tokenEquipo)).localId;
}

/** Inscribe al cliente desde la caja, con los términos marcados por quien atiende (P4). */
export async function inscribirEnPuntosEnCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: { clienteId: string; aceptaTerminos: boolean },
  ip: string | null,
): Promise<{ terminosEnviados: boolean }> {
  const localId = await tiendaDeLaCaja(tokenEquipo);
  const r = await inscribirEnPuntos(
    actor,
    { clienteId: datos.clienteId, aceptaTerminos: datos.aceptaTerminos, canal: "tienda" },
    { localId, ip },
  );
  return { terminosEnviados: r.terminosEnviados };
}

/** Pide el código del canje para el carrito de la caja (reglas 12 a 17). */
export async function pedirCodigoCanjeEnCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: { puntos: number; carrito: DatosCotizacion },
  ip: string | null,
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<{ canjeId: string; correo: string; monto: string; puntos: number }> {
  const puntos = z.number().int().parse(datos.puntos);
  const localId = await tiendaDeLaCaja(tokenEquipo);
  // Los productos después del cupón, como los calcularía el cobro; sin el canje anterior.
  const cotizacion = await cotizarVenta(actor, tokenEquipo, {
    ...datos.carrito,
    canjePuntosId: null,
  });
  const clienteId = datos.carrito.clienteId ?? null;
  if (clienteId === null || cotizacion.lineas.length === 0) {
    throw new ErrorDeNegocio(
      "PUNTOS_SIN_CARRITO",
      "Elige al cliente y agrega productos antes de canjear.",
    );
  }
  return pedirCodigoCanje(
    actor,
    {
      clienteId,
      puntos,
      productos: sinBolsas(cotizacion.lineas).map((l) => l.total),
      destino: { tipo: "caja" },
    },
    { localId, ip },
    opciones,
  );
}

/** Confirma el código y deja los puntos reservados para el cobro (regla 18). */
export async function confirmarCodigoCanjeEnCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: { canjeId: string; codigo: string },
  ip: string | null,
  opciones: { claves?: ClavesCodigos; ahora?: Date } = {},
): Promise<{ puntos: number; monto: string }> {
  const localId = await tiendaDeLaCaja(tokenEquipo);
  return confirmarCodigoCanje(actor, datos, { localId, ip }, opciones);
}

/** El cliente ya no usa sus puntos en esta venta: la reserva se suelta. */
export async function liberarCanjeEnCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  canjeId: string,
): Promise<void> {
  const localId = await tiendaDeLaCaja(tokenEquipo);
  await liberarCanje(actor, canjeId, { localId });
}
