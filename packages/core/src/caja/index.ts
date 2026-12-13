// Caja por turno (docs/modulos/pos.md): fondo y arqueo (entrega A); equipo y turno (entregas B2
// y C1).
export { repartirEfectivoAlCerrar, retiroDelCierre, validarApertura } from "./fondo";
export {
  calcularArqueo,
  calcularEsperado,
  ErrorDiferenciaArqueo,
  MEDIOS_ARQUEO,
  MEDIOS_TURNO,
  NOMBRE_MEDIO_ARQUEO,
  resumirTurno,
  type DatosResumenTurno,
  type DatosTurno,
  type ResumenTurno,
  type FilaArqueo,
  type MedioArqueo,
} from "./arqueo";
export {
  cajaDelEquipo,
  desvincularEquipo,
  hashTokenEquipo,
  listarCajasParaVincular,
  listarEquiposDeLocal,
  vincularEquipo,
  type CajaDelEquipo,
  type CajaParaVincular,
  type EquipoVinculado,
} from "./servicio-equipos";
export {
  abrirTurno,
  consultarCaja,
  listarMovimientosDelTurno,
  registrarMovimientoCaja,
  type EstadoCaja,
  type MovimientoDelTurno,
  type TurnoAbierto,
} from "./servicio-turnos";
export {
  cerrarTurno,
  leerReporteCierre,
  type DatosCierre,
  type ReporteCierre,
  type ResultadoCierre,
} from "./servicio-cierre";
export {
  esquemaFiltrosTurnos,
  LIMITE_TURNOS,
  listarTurnos,
  type DiferenciaArqueo,
  type FiltrosTurnos,
  type TurnoResumen,
} from "./servicio-reporte-turnos";
