"use server";

// Responder una solicitud de «Por aprobar» (docs/modulos/pos.md, sección 5; entrega C2b).
// La autorización (solo el admin, que no se aprueba a sí mismo) la hace `core`.
import { responderAprobacion, responderAprobacionPedido } from "@aspire/core";
import { z } from "zod";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const esquema = z.object({
  ids: z.array(z.uuid()).min(1).max(400),
  aprobar: z.boolean(),
  motivo: z.string().max(300).nullable(),
});

// Sin revalidar la ruta: la tarjeta muestra el resultado y la lista la quita al refrescarse sola.
export async function accionResponderSolicitud(datos: {
  ids: string[];
  aprobar: boolean;
  motivo: string | null;
}): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  return ejecutar(
    async () => {
      const entrada = esquema.parse(datos);
      await responderAprobacion(
        actor,
        entrada.ids,
        { aprobar: entrada.aprobar, motivo: entrada.motivo },
        ip,
      );
    },
    datos.aprobar ? "Aprobada: la caja ya puede cobrar." : "Rechazada: la caja ve tu motivo.",
  );
}

/**
 * Responder la solicitud de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 15):
 * la encargada de la tienda (de cualquier tienda si sale del central) o el admin. La autorización
 * la hace `core`.
 */
export async function accionResponderSolicitudPedido(datos: {
  ids: string[];
  aprobar: boolean;
  motivo: string | null;
}): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  return ejecutar(
    async () => {
      const entrada = esquema.parse(datos);
      await responderAprobacionPedido(
        actor,
        entrada.ids,
        { aprobar: entrada.aprobar, motivo: entrada.motivo },
        ip,
      );
    },
    datos.aprobar
      ? "Aprobada: ya se puede enviar el pedido a pago."
      : "Rechazada: quien armó el pedido ve tu motivo.",
  );
}
