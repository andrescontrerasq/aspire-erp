import {
  errorApi,
  paginaInstantanea,
  respuestaCancelacion,
  respuestaConfirmarPago,
  respuestaCotizacionEnvio,
  respuestaEstadoPedido,
  respuestaFormularioPago,
  respuestaDisponibilidad,
  respuestaLocales,
  respuestaPedidoCreado,
  respuestaReconciliacion,
  respuestaVerificacion,
  respuestaConfirmarVerificacion,
  respuestaComprasCliente,
  respuestaDesvinculo,
  respuestaPuntosCliente,
  respuestaInscripcionPuntos,
  respuestaCanjePuntos,
  respuestaConfirmarCanjePuntos,
  respuestaQuitarCanjePuntos,
} from "./api";
import { solicitudEventos } from "./lote";
import {
  esquemaEvento,
  eventoCategoria,
  eventoDisponibilidad,
  eventoMarca,
  eventoPrecio,
  eventoProducto,
  eventoTarifaEnvio,
  eventoClienteAnonimizado,
  eventoPedidoAnonimizado,
} from "./eventos";

export * from "./comunes";
export * from "./eventos";
export * from "./api";

/**
 * Todo lo que el ERP manda a la tienda (eventos y respuestas de la API). Su prueba
 * recorre este registro y falla si algún esquema tiene una clave de costo,
 * margen, proveedor o stock (sección 7). **Un esquema de salida nuevo se agrega aquí.**
 */
export const esquemasDeSalida = {
  evento: esquemaEvento,
  eventoCategoria,
  eventoMarca,
  eventoProducto,
  eventoPrecio,
  eventoDisponibilidad,
  eventoTarifaEnvio,
  eventoClienteAnonimizado,
  eventoPedidoAnonimizado,
  respuestaDisponibilidad,
  respuestaLocales,
  respuestaPedidoCreado,
  errorApi,
  respuestaCancelacion,
  paginaInstantanea,
  respuestaReconciliacion,
  respuestaCotizacionEnvio,
  respuestaFormularioPago,
  respuestaConfirmarPago,
  respuestaEstadoPedido,
  respuestaVerificacion,
  respuestaConfirmarVerificacion,
  respuestaComprasCliente,
  respuestaDesvinculo,
  respuestaPuntosCliente,
  respuestaInscripcionPuntos,
  respuestaCanjePuntos,
  respuestaConfirmarCanjePuntos,
  respuestaQuitarCanjePuntos,
  solicitudEventos,
};
export * from "./firma";
export * from "./lote";
export * from "./ubigeos";
