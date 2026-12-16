// Tarea diaria del CRM (docs/modulos/crm.md, S12 y S15): crea las tareas de cada recordatorio de
// temporada cuyo aviso de este año ya llegó y que aún no corrió, y cierra las campañas cuya ventana
// de medición terminó. Las reglas viven en `core` (`correrRecordatorios`, `cerrarCampanasVencidas`);
// aquí solo se programa y se cuenta, sin datos de clientes.

export const COLA_CRM_RECORDATORIOS = "crm_recordatorios";
/** Cada día a las 6:30 a. m. de Lima (S12: después de las 6), antes de abrir las tiendas. */
export const CRON_CRM_RECORDATORIOS = "30 6 * * *";

export interface ResumenCrmDiario {
  recordatorios: number;
  tareas: number;
  campanasCerradas: number;
}

export interface DependenciasCrm {
  correr: () => Promise<{ recordatorios: number; tareas: number }>;
  cerrar: () => Promise<{ cerradas: number }>;
}

/** Recordatorios y cierre de campañas: si uno falla, el otro igual corre y el error sube. */
export async function manejarCrmDiario(deps: DependenciasCrm): Promise<ResumenCrmDiario> {
  const [recordatorios, campanas] = await Promise.allSettled([deps.correr(), deps.cerrar()]);
  if (recordatorios.status === "rejected") throw recordatorios.reason as Error;
  if (campanas.status === "rejected") throw campanas.reason as Error;
  return { ...recordatorios.value, campanasCerradas: campanas.value.cerradas };
}

export const COLAS_CRM = {
  recordatorios: {
    name: COLA_CRM_RECORDATORIOS,
    // Una a la vez; si falla, la del día siguiente corre lo que faltó (una corrida por año).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cron: CRON_CRM_RECORDATORIOS,
  zonaHoraria: "America/Lima",
} as const;
