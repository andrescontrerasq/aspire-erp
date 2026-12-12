import { ErrorPermanente, ErrorTemporal } from "./tipos";
import type { CorreoEnviado, CorreoParaEnviar, ProveedorCorreo } from "./tipos";

export interface ConfigResend {
  apiKey: string;
  remitente: string;
  responderA?: string;
  /** Para pruebas; por defecto el `fetch` global. */
  fetch?: typeof fetch;
  timeoutMs?: number;
  url?: string;
}

const URL_RESEND = "https://api.resend.com/emails";

/**
 * Resend por HTTP, sin su SDK (C1). Los mensajes de error llevan solo el código de estado y el
 * nombre del error de Resend: nunca el destinatario, el asunto ni el cuerpo.
 */
export function crearProveedorResend(config: ConfigResend): ProveedorCorreo {
  const llamar = config.fetch ?? fetch;
  return {
    async enviar(correo: CorreoParaEnviar): Promise<CorreoEnviado> {
      const cuerpo: Record<string, unknown> = {
        from: config.remitente,
        to: [correo.para],
        subject: correo.asunto,
        html: correo.html,
        text: correo.texto,
      };
      if (config.responderA) cuerpo.reply_to = config.responderA;

      let respuesta: Response;
      try {
        respuesta = await llamar(config.url ?? URL_RESEND, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": correo.id,
          },
          body: JSON.stringify(cuerpo),
          signal: AbortSignal.timeout(config.timeoutMs ?? 10_000),
        });
      } catch {
        throw new ErrorTemporal("Resend no respondió (red o tiempo agotado)");
      }

      if (respuesta.ok) {
        const datos = (await respuesta.json().catch(() => null)) as { id?: unknown } | null;
        if (typeof datos?.id !== "string" || datos.id === "") {
          // La clave de idempotencia evita duplicar si se reintenta.
          throw new ErrorTemporal("Resend respondió sin id de correo");
        }
        return { proveedorId: datos.id };
      }

      const datos = (await respuesta.json().catch(() => null)) as { name?: unknown } | null;
      const nombre = typeof datos?.name === "string" ? ` (${datos.name.slice(0, 60)})` : "";
      const mensaje = `Resend respondió ${respuesta.status}${nombre}`;
      // 408 y 429 son 4xx pero se resuelven esperando: se reintentan.
      if (respuesta.status >= 500 || respuesta.status === 408 || respuesta.status === 429) {
        throw new ErrorTemporal(mensaje);
      }
      throw new ErrorPermanente(mensaje);
    },
  };
}
