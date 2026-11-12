// Escaneo con la cámara (ADR 0011). Función pura: la usa el navegador.
// La cámara detecta el mismo código en muchos cuadros seguidos; solo debe sumar una vez.

/** Tiempo sin ver un código para que, al volver a verlo, cuente como otra unidad. */
export const PAUSA_REPETIDO_MS = 1000;

export interface UltimaDeteccion {
  codigo: string;
  /** Última vez que se vio (ms), aunque no se haya sumado. */
  vistoEn: number;
}

/**
 * Decide si una detección suma. Un código distinto suma siempre. El mismo código suma solo si
 * dejó de verse al menos `pausaMs` (se apartó la cámara y se apuntó a otra unidad); mientras
 * siga en cuadro, no. Devuelve también el nuevo estado.
 */
export function procesarDeteccion(
  ultima: UltimaDeteccion | null,
  codigo: string,
  ahora: number,
  pausaMs: number = PAUSA_REPETIDO_MS,
): { suma: boolean; ultima: UltimaDeteccion } {
  const limpio = codigo.trim();
  if (limpio === "") return { suma: false, ultima: ultima ?? { codigo: "", vistoEn: ahora } };
  const suma = !ultima || ultima.codigo !== limpio || ahora - ultima.vistoEn >= pausaMs;
  return { suma, ultima: { codigo: limpio, vistoEn: ahora } };
}
