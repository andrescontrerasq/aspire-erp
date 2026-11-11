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
    return { baseDatos: "caido", motivo: describirError(error), revisadoEn: ahora() };
  }
}

/**
 * Une el mensaje del error con los de sus causas. Drizzle envuelve el error del driver
 * ("Failed query: …") y la razón real (clave incorrecta, servidor apagado) queda en `cause`.
 */
function describirError(error: unknown): string {
  const mensajes: string[] = [];
  let actual: unknown = error;
  while (actual !== undefined && mensajes.length < 5) {
    if (actual instanceof Error) {
      mensajes.push(actual.message);
      actual = actual.cause;
    } else {
      mensajes.push(typeof actual === "string" ? actual : JSON.stringify(actual));
      actual = undefined;
    }
  }
  return mensajes.join(" ← causa: ");
}
