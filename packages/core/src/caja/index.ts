// Caja por turno (docs/modulos/pos.md): fondo y arqueo (entrega A); equipo y turno (entrega B2).
export { repartirEfectivoAlCerrar, validarApertura } from "./fondo";
export {
  calcularArqueo,
  calcularEsperado,
  MEDIOS_ARQUEO,
  type DatosTurno,
  type FilaArqueo,
  type MedioArqueo,
} from "./arqueo";
export {
  cajaDelEquipo,
  desvincularEquipo,
  hashTokenEquipo,
  vincularEquipo,
  type CajaDelEquipo,
} from "./servicio-equipos";
export {
  abrirTurno,
  consultarCaja,
  registrarMovimientoCaja,
  type EstadoCaja,
  type TurnoAbierto,
} from "./servicio-turnos";
