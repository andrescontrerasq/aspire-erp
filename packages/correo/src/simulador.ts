import type { ErrorPermanente, ErrorTemporal } from "./tipos";
import type { CorreoEnviado, CorreoParaEnviar, ProveedorCorreo } from "./tipos";

/** Doble en memoria para pruebas del worker y de `core`. */
export function crearSimuladorCorreo(): {
  proveedor: ProveedorCorreo;
  enviados: CorreoParaEnviar[];
  /** El próximo `enviar` falla con el error dado (una vez por cada entrada, en orden). */
  fallarProximos(...errores: Array<ErrorTemporal | ErrorPermanente>): void;
} {
  const enviados: CorreoParaEnviar[] = [];
  const fallos: Array<ErrorTemporal | ErrorPermanente> = [];
  return {
    enviados,
    fallarProximos: (...errores) => {
      fallos.push(...errores);
    },
    proveedor: {
      enviar(correo): Promise<CorreoEnviado> {
        const fallo = fallos.shift();
        if (fallo) return Promise.reject(fallo);
        enviados.push(correo);
        return Promise.resolve({ proveedorId: `sim-${enviados.length}` });
      },
    },
  };
}
