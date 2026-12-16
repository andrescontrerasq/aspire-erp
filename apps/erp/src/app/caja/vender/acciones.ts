"use server";

// Acciones de la pantalla de venta (docs/modulos/pos.md, secciones 5 a 7; entregas C2a a C2c).
// Devuelven datos a la pantalla en lugar de redirigir: si la sesión del POS venció a la mitad de
// una venta, la pantalla guarda el carrito y manda a ingresar de nuevo (sección 3).
// Toda la autorización y la validación la hace `core`, con la caja del token del equipo.
import {
  aprobarConPin,
  buscarClientesPorDocumento,
  guardarCorreoEnFichaDesdeCaja,
  buscarParaVender,
  cancelarSolicitudes,
  consultarNotaCredito,
  consultarSolicitudes,
  confirmarCodigoCanjeEnCaja,
  cotizarVenta,
  inscribirEnPuntosEnCaja,
  leerClienteCrmEnCaja,
  liberarCanjeEnCaja,
  pedirCodigoCanjeEnCaja,
  leerClienteEnCaja,
  listarAprobadores,
  registrarClienteRapido,
  registrarVenta,
  solicitarAprobacion,
  type AprobacionesPedidas,
  type Aprobador,
  type ClienteEnCaja,
  type HabitosCliente,
  type SegmentoFicha,
  type Cotizacion,
  type DatosClienteRapido,
  type DatosCotizacion,
  type DatosVenta,
  type EstadoAprobacion,
  type EstadoSunat,
  type LineaAAprobar,
  type NotaCreditoConsultada,
  type ResultadoBusquedaVenta,
  type VentaRegistrada,
} from "@aspire/core";
import { tokenEquipo } from "@/servidor/caja";
import { emitirAlCobrar } from "@/servidor/facturacion";
import { obtenerIp } from "@/servidor/sesion";
import { responder, type Respuesta } from "../respuesta";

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

export async function accionCobrar(
  datos: DatosVenta,
): Promise<Respuesta<VentaRegistrada & { estadoSunat: EstadoSunat }>> {
  return responder(async (actor) => {
    const venta = await registrarVenta(actor, await tokenEquipo(), datos, await obtenerIp());
    // Después del commit: la venta ya vale aunque Nubefact no conteste (tope de 5 s).
    return { ...venta, estadoSunat: await emitirAlCobrar(venta.comprobanteId) };
  });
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

/** Clientes con ese número de documento exacto (C2c): solo lo que va en el comprobante. */
export async function accionBuscarClientes(numero: string): Promise<Respuesta<ClienteEnCaja[]>> {
  return responder(async (actor) =>
    buscarClientesPorDocumento(
      actor,
      await tokenEquipo(),
      typeof numero === "string" ? numero : "",
    ),
  );
}

/** El cliente del carrito guardado en la pestaña (que solo guarda su id). */
export async function accionLeerCliente(id: string): Promise<Respuesta<ClienteEnCaja>> {
  return responder(async (actor) => leerClienteEnCaja(actor, await tokenEquipo(), id));
}

/** Segmento y lo que suele comprar el cliente (crm.md, sección 6); `null` si no corresponde. */
export async function accionCrmCliente(
  id: string,
): Promise<Respuesta<{ segmento: SegmentoFicha | null; habitos: HabitosCliente } | null>> {
  return responder(async (actor) => leerClienteCrmEnCaja(actor, await tokenEquipo(), id));
}

/** El correo que la cliente pidió guardar en su ficha al cobrar (clientes.md, decisión 5). */
export async function accionGuardarCorreoEnFicha(
  clienteId: string,
  email: string,
): Promise<Respuesta<boolean>> {
  return responder(async (actor) =>
    guardarCorreoEnFichaDesdeCaja(actor, await tokenEquipo(), clienteId, email),
  );
}

export async function accionRegistrarCliente(
  datos: DatosClienteRapido,
): Promise<Respuesta<ClienteEnCaja>> {
  return responder(async (actor) => registrarClienteRapido(actor, await tokenEquipo(), datos));
}

/** La nota de crédito que trae el cliente, por su serie y número (C2c). */
export async function accionConsultarNota(datos: {
  serie: string;
  correlativo: number;
}): Promise<Respuesta<NotaCreditoConsultada>> {
  return responder(async (actor) => consultarNotaCredito(actor, await tokenEquipo(), datos));
}

export async function accionCancelarSolicitudes(ids: string[]): Promise<Respuesta<null>> {
  return responder(async (actor) => {
    await cancelarSolicitudes(actor, await tokenEquipo(), ids);
    return null;
  });
}

/** Inscribe al cliente en el programa de puntos, con los términos marcados (puntos.md, P4). */
export async function accionInscribirPuntos(
  clienteId: string,
  aceptaTerminos: boolean,
): Promise<Respuesta<{ terminosEnviados: boolean }>> {
  return responder(async (actor) =>
    inscribirEnPuntosEnCaja(
      actor,
      await tokenEquipo(),
      { clienteId, aceptaTerminos },
      await obtenerIp(),
    ),
  );
}

/** Pide el código del canje al correo del cliente; el tope se mide con el carrito del servidor. */
export async function accionPedirCodigoPuntos(datos: {
  puntos: number;
  carrito: DatosCotizacion;
}): Promise<Respuesta<{ canjeId: string; correo: string; monto: string; puntos: number }>> {
  return responder(async (actor) =>
    pedirCodigoCanjeEnCaja(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}

/** Confirma el código: los puntos quedan reservados para esta venta. */
export async function accionConfirmarCodigoPuntos(datos: {
  canjeId: string;
  codigo: string;
}): Promise<Respuesta<{ puntos: number; monto: string }>> {
  return responder(async (actor) =>
    confirmarCodigoCanjeEnCaja(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}

/** El cliente ya no usa sus puntos en esta venta. */
export async function accionLiberarCanje(canjeId: string): Promise<Respuesta<null>> {
  return responder(async (actor) => {
    await liberarCanjeEnCaja(actor, await tokenEquipo(), canjeId);
    return null;
  });
}
