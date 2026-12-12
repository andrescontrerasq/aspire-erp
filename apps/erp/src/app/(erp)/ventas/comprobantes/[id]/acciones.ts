"use server";

// Reintento manual de un comprobante (docs/modulos/facturacion.md, sección 8, E2). La autorización
// (`comprobantes.reintentar`: admin y contador) y la auditoría las hace `core`. **Revisión manual.**
import { reintentarComprobante } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { proveedorDeFacturacion } from "@/servidor/facturacion";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const MENSAJE: Record<string, string> = {
  aceptado: "SUNAT lo aceptó.",
  observado: "SUNAT lo aceptó con observación.",
  rechazado: "SUNAT lo rechazó: corrígelo con una nota de crédito o una venta nueva.",
  de_baja: "Quedó de baja ante SUNAT.",
};

export async function accionReintentar(comprobanteId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let proveedor;
  try {
    proveedor = proveedorDeFacturacion();
  } catch (error) {
    // El mensaje nombra la variable que falta, nunca su valor: va al registro, no a la pantalla.
    console.error(
      "[comprobantes] reintento sin configuración de Nubefact:",
      error instanceof Error ? error.message : String(error),
    );
    return { error: "El servidor no tiene configurado Nubefact (NUBEFACT_*): avisa a soporte." };
  }
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    const id = z.uuid().parse(comprobanteId);
    const r = await reintentarComprobante(actor, id, { proveedor, ip });
    mensaje =
      r.siguiente.tipo === "detenido"
        ? "Se intentó de nuevo y sigue detenido: revisa el último intento."
        : r.siguiente.tipo === "ocupado"
          ? "Otro proceso lo está enviando en este momento: actualiza en unos segundos."
          : (MENSAJE[r.estado] ?? "Se intentó de nuevo: el envío sigue en proceso.");
  });
  revalidatePath(`/ventas/comprobantes/${comprobanteId}`);
  return resultado.error ? resultado : { ok: mensaje };
}
