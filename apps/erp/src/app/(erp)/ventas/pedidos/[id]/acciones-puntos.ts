"use server";

// Puntos en el pedido por chat (puntos.md, entrega 7.1d-c): inscribir al cliente, pedir y
// confirmar el código del canje y quitarlo mientras el pedido está nuevo. Toda la autorización,
// el tope y la validación los hace `core` con las líneas guardadas del pedido.
import {
  confirmarCodigoCanjeEnPedido,
  inscribirEnPuntosDesdePedido,
  liberarCanjeDelPedido,
  pedirCodigoCanjeEnPedido,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(pedidoId: string): void {
  revalidatePath(`/ventas/pedidos/${pedidoId}`);
}

export async function accionInscribirPuntosPedido(
  pedidoId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let enviados = false;
  const resultado = await ejecutar(async () => {
    enviados = (
      await inscribirEnPuntosDesdePedido(
        actor,
        {
          pedidoId: id.parse(pedidoId),
          aceptaTerminos: texto(formulario, "aceptaTerminos") === "si",
        },
        ip,
      )
    ).terminosEnviados;
  });
  refrescar(pedidoId);
  if (resultado.error) return resultado;
  return {
    ok: enviados
      ? "Cliente inscrito. Le enviamos los términos a su correo."
      : "Cliente inscrito. No tiene correo: los términos no se enviaron.",
  };
}

export async function accionPedirCodigoPuntosPedido(
  pedidoId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const valor = texto(formulario, "puntos");
  const puntos = valor !== null && /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
  const resultado = await ejecutar(
    () => pedirCodigoCanjeEnPedido(actor, { pedidoId: id.parse(pedidoId), puntos }, ip),
    "Código enviado al correo del cliente. Pídeselo por el chat.",
  );
  refrescar(pedidoId);
  return resultado;
}

export async function accionConfirmarCodigoPuntosPedido(
  pedidoId: string,
  canjeId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      confirmarCodigoCanjeEnPedido(
        actor,
        {
          pedidoId: id.parse(pedidoId),
          canjeId: id.parse(canjeId),
          codigo: texto(formulario, "codigo") ?? "",
        },
        ip,
      ),
    "Puntos reservados: el total del pedido ya tiene el canje.",
  );
  refrescar(pedidoId);
  return resultado;
}

export async function accionQuitarCanjePedido(
  pedidoId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => liberarCanjeDelPedido(actor, id.parse(pedidoId), ip),
    "Canje quitado: los puntos vuelven al saldo del cliente.",
  );
  refrescar(pedidoId);
  return resultado;
}
