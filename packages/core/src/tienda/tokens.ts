// Token de servicio de la tienda (docs/modulos/tienda.md, sección 11). Reglas puras: la tienda lo
// envía como `Authorization: Bearer`, se muestra una sola vez al crearlo y en el ERP solo se guarda
// su SHA-256. Es un valor al azar de 256 bits, por eso basta un hash rápido (no una clave humana).
import { createHash, randomBytes } from "node:crypto";

const FORMATO_TOKEN = /^asp_[A-Za-z0-9_-]{43}$/;

/** `asp_` (para reconocerlo si se filtra) + 32 bytes al azar en base64url. */
export function generarToken(): string {
  return `asp_${randomBytes(32).toString("base64url")}`;
}

/** SHA-256 en hexadecimal minúscula (64 caracteres). */
export function hashearToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Descarta basura antes de ir a la base: un token válido tiene exactamente este formato. */
export function tieneFormatoDeToken(texto: string): boolean {
  return FORMATO_TOKEN.test(texto);
}
