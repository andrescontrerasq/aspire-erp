"use server";

import { marcarDevolucionHechaAMano, resolverPagoARevisar } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Acciones del admin sobre los pagos web pendientes (docs/modulos/pago-web.md, P5, P14, P18 y
// secciones 11 y 12, migraciones 0041 y 0062). `core` verifica `pagos_web.resolver` en el servidor y registra la
// auditoría; ninguna mueve dinero: solo dejan constancia de lo que el admin hizo en la pasarela.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(): void {
  revalidatePath("/ventas/pedidos/web/pagos");
  revalidatePath("/", "layout");
}

/** Cierra un cobro «a revisar»: ya devuelto (con su número) o atendido de otra forma. */
export async function accionResolverPagoARevisar(
  cobroId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      resolverPagoARevisar(
        actor,
        id.parse(cobroId),
        {
          motivo: texto(f, "motivo") ?? "",
          resolucion: texto(f, "resolucion"),
          operacion: texto(f, "operacion"),
        },
        ip,
      ),
    "Pago cerrado.",
  );
  refrescar();
  return resultado;
}

/** Marca hecha a mano una devolución que la pasarela no aceptó, con el número de la operación. */
export async function accionMarcarDevolucionHecha(
  devolucionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      marcarDevolucionHechaAMano(actor, id.parse(devolucionId), texto(f, "operacion") ?? "", ip),
    "Devolución marcada como hecha.",
  );
  refrescar();
  return resultado;
}
