"use server";

import { cancelarPedidoWebPagado, despacharPedidoWeb, entregarRecojoWeb } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { seriesPorSku } from "@/servidor/series";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Acciones sobre un pedido web ya pagado (docs/modulos/pago-web.md, 5.3; entrega 5.2b). Cada una
// llama a `core`, que verifica el permiso en el servidor (rol × local de salida o de recojo):
// ocultar el botón en la pantalla no es el control. El id viaja por el cliente: se valida.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(pedidoId: string): void {
  revalidatePath(`/ventas/pedidos/web/${pedidoId}`);
  revalidatePath("/ventas/pedidos");
}

/** Despacho a domicilio: courier o motorizado y su guía. */
export async function accionDespacharPedidoWeb(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      despacharPedidoWeb(
        actor,
        id.parse(pedidoId),
        {
          courier: texto(f, "courier") ?? "",
          guia: texto(f, "guia") ?? "",
          series: seriesPorSku(f),
        },
        ip,
      ),
    "Pedido despachado. La clienta recibe el aviso por correo.",
  );
  refrescar(pedidoId);
  return resultado;
}

/** Recojo: la clienta retiró el pedido en la tienda. */
export async function accionEntregarRecojoWeb(
  pedidoId: string,
  _previo: ResultadoAccion,
  f?: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => entregarRecojoWeb(actor, id.parse(pedidoId), ip, f ? { series: seriesPorSku(f) } : {}),
    "Recojo entregado.",
  );
  refrescar(pedidoId);
  return resultado;
}

/** Solo `admin` y `gerente`: nota de crédito, stock de vuelta y devolución a la tarjeta. */
export async function accionCancelarPedidoWebPagado(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      cancelarPedidoWebPagado(actor, id.parse(pedidoId), { motivo: texto(f, "motivo") ?? "" }, ip),
    "Pedido cancelado: se emitió la nota de crédito y la devolución a la tarjeta quedó pedida.",
  );
  refrescar(pedidoId);
  return resultado;
}
