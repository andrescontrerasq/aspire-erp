export type EstadoServicio = "ok" | "caido";

export interface EstadoSistema {
  baseDatos: EstadoServicio;
  /** Motivo técnico cuando un servicio está caído. Solo para logs del servidor, no para pantalla. */
  motivo?: string;
  revisadoEn: Date;
}

export interface DependenciasEstado {
  pingBaseDatos: () => Promise<void>;
  ahora?: () => Date;
}

/** Revisa los servicios de los que depende el ERP. Función pura: recibe sus dependencias. */
export async function evaluarEstadoSistema({
  pingBaseDatos,
  ahora = () => new Date(),
}: DependenciasEstado): Promise<EstadoSistema> {
  try {
    await pingBaseDatos();
    return { baseDatos: "ok", revisadoEn: ahora() };
  } catch (error) {
    // Un chequeo de salud informa la caída en lugar de propagarla; el motivo se devuelve para el log.
    const motivo = error instanceof Error ? error.message : String(error);
    return { baseDatos: "caido", motivo, revisadoEn: ahora() };
  }
}
