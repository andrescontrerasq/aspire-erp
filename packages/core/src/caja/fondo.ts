// Fondo de la caja al abrir y al cerrar el turno (docs/modulos/pos.md, secciones 4 y 10).
// Funciones puras.
import { aTexto, comparar, monto, restar, type Monto } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";

const CERO = monto("0");

/** Lee un monto contado: no puede ser negativo. */
export function montoContado(texto: string): Monto {
  const valor = monto(texto);
  if (comparar(valor, CERO) < 0) {
    throw new ErrorDeNegocio("MONTO_INVALIDO", "Lo contado no puede ser negativo.");
  }
  return valor;
}

/**
 * Apertura: se declara lo contado. Si no es el fondo fijo, la observación es obligatoria
 * (`OBSERVACION_REQUERIDA`). Devuelve la diferencia (contado − fijo).
 */
export function validarApertura(datos: {
  fondoFijo: string;
  contado: string;
  observacion: string | null;
}): { diferencia: string } {
  const diferencia = restar(montoContado(datos.contado), monto(datos.fondoFijo));
  if (comparar(diferencia, CERO) !== 0 && !datos.observacion?.trim()) {
    throw new ErrorDeNegocio(
      "OBSERVACION_REQUERIDA",
      `El fondo no es S/ ${aTexto(monto(datos.fondoFijo))}: anota por qué.`,
    );
  }
  return { diferencia: aTexto(diferencia) };
}

/**
 * Cierre: en la caja queda el fondo fijo y el resto del efectivo contado va a bóveda. Si no
 * alcanza para el fondo, queda todo y `faltaFondo` es verdadero (se anota).
 */
export function repartirEfectivoAlCerrar(datos: { fondoFijo: string; contadoEfectivo: string }): {
  fondoQueda: string;
  retiroBoveda: string;
  faltaFondo: boolean;
} {
  const contado = montoContado(datos.contadoEfectivo);
  const fijo = monto(datos.fondoFijo);
  if (comparar(contado, fijo) < 0) {
    return { fondoQueda: aTexto(contado), retiroBoveda: aTexto(CERO), faltaFondo: true };
  }
  return {
    fondoQueda: aTexto(fijo),
    retiroBoveda: aTexto(restar(contado, fijo)),
    faltaFondo: false,
  };
}

/**
 * Reporte de cierre: el retiro a bóveda es el efectivo contado menos lo que quedó en la caja.
 * `cerrarTurno` guarda una fila de arqueo por medio; sin la de efectivo, el dato está roto y lanza
 * `INVARIANTE_ROTA` en vez de imprimir un retiro calculado sobre S/ 0.
 */
export function retiroDelCierre(
  arqueo: readonly { medio: string; contado: string }[],
  fondoQueda: string,
): string {
  const efectivo = exigir(
    arqueo.find((f) => f.medio === "efectivo"),
    "El turno cerrado no tiene el efectivo contado en su arqueo.",
  );
  return aTexto(restar(monto(efectivo.contado), monto(fondoQueda)));
}
