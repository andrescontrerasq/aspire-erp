// Recordatorios de temporada del CRM (docs/modulos/crm.md, S11 y S12): una vez al día crea las
// tareas de cada recordatorio activo cuyo aviso de este año ya llegó y que aún no corrió. La regla
// vive en `core` (`correrRecordatorios`); aquí solo se programa y se cuenta, sin datos de clientes.

export const COLA_CRM_RECORDATORIOS = "crm_recordatorios";
/** Cada día a las 6:30 a. m. de Lima (S12: después de las 6), antes de abrir las tiendas. */
export const CRON_CRM_RECORDATORIOS = "30 6 * * *";

export interface ResumenRecordatorios {
  recordatorios: number;
  tareas: number;
}

export interface DependenciasCrm {
  correr: () => Promise<ResumenRecordatorios>;
}

export async function manejarRecordatorios(deps: DependenciasCrm): Promise<ResumenRecordatorios> {
  return deps.correr();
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
