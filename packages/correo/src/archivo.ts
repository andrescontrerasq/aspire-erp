import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CorreoEnviado, CorreoParaEnviar, ProveedorCorreo } from "./tipos";

export interface ConfigArchivo {
  /** Por defecto `.correos` (carpeta ignorada por git). */
  carpeta?: string;
  ahora?: () => Date;
}

const seguro = (texto: string): string => texto.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);

/**
 * Adaptador local y de la CI: escribe `<fecha>-<tipo>-<id>.html` y `.txt` en vez de enviar.
 * El archivo sí contiene el destinatario (es una carpeta de desarrollo); el paquete no lo registra.
 */
export function crearProveedorArchivo(config: ConfigArchivo = {}): ProveedorCorreo {
  const carpeta = config.carpeta?.trim() || ".correos";
  const ahora = config.ahora ?? (() => new Date());
  return {
    async enviar(correo: CorreoParaEnviar): Promise<CorreoEnviado> {
      await mkdir(carpeta, { recursive: true });
      const base = `${ahora().toISOString().slice(0, 10)}-${seguro(correo.tipo ?? "correo")}-${seguro(correo.id)}`;
      const cabecera = `Para: ${correo.para}\nAsunto: ${correo.asunto.replace(/[\r\n]+/g, " ")}\n\n`;
      await writeFile(join(carpeta, `${base}.html`), correo.html, "utf8");
      await writeFile(join(carpeta, `${base}.txt`), cabecera + correo.texto, "utf8");
      return { proveedorId: `archivo:${base}` };
    },
  };
}
