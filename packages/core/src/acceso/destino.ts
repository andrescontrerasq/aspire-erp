import { z } from "zod";

/**
 * Destino al que volver después de ingresar (`?desde=`). Solo rutas internas relativas:
 * empiezan con `/`, no con `//` ni `/\`, sin esquema, host, barras invertidas ni caracteres
 * de control (los navegadores los quitan o normalizan y `/\t/evil.com` terminaría en
 * `//evil.com`). Es una defensa contra redirecciones abiertas.
 */
const esquemaDestino = z
  .string()
  .max(2000)
  .refine((v) => v.startsWith("/") && !v.startsWith("//"))
  .refine((v) =>
    [...v].every((c) => c !== "\\" && c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f),
  )
  .refine((v) => new URL(v, "http://destino.invalid").origin === "http://destino.invalid");

/** Devuelve `valor` si es una ruta interna segura; si no, el inicio (`/`). */
export function rutaDestinoSegura(valor: unknown): string {
  const resultado = esquemaDestino.safeParse(valor);
  return resultado.success ? resultado.data : "/";
}
