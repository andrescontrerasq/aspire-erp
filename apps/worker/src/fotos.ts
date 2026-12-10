// Limpieza de las fotos de producto (docs/modulos/catalogo.md, sección 13.4): una vez al día borra
// los archivos de las fotos reemplazadas o quitadas hace más de 90 días. Reemplaza la regla del
// bucket (13.9, punto 4): solo borra lo que la base conoce y ya no está vigente.
//
// La regla vive en `core` (`limpiarFotosReemplazadas`); aquí solo se programa y se cuenta. Los
// registros llevan cuántos archivos se borraron, nunca claves ni datos de quien subió la foto.

export const COLA_LIMPIAR_FOTOS = "limpiar_fotos_reemplazadas";
/** Cada día a las 3 a. m. de Lima, cuando nadie sube fotos. */
export const CRON_LIMPIAR_FOTOS = "0 3 * * *";

export interface DependenciasFotos {
  limpiar: () => Promise<{ archivosBorrados: number; filas: number }>;
}

/** Un trabajo de la cola: limpia lo que toca y devuelve cuántas fotos revisó. */
export async function manejarLimpiarFotos(
  deps: DependenciasFotos,
): Promise<{ archivosBorrados: number; filas: number }> {
  return deps.limpiar();
}

export const COLAS_FOTOS = {
  limpiar: {
    name: COLA_LIMPIAR_FOTOS,
    // Una a la vez; si falla, la del día siguiente la repite (es idempotente: lo borrado queda
    // marcado y lo que falló sigue pendiente).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cron: CRON_LIMPIAR_FOTOS,
  zonaHoraria: "America/Lima",
} as const;
