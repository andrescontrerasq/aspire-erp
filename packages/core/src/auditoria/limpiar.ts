import { z } from "zod";

/** Claves que nunca entran a la auditoría (regla de seguridad: sin secretos en registros). */
const SENSIBLE = /(clave|password|contrase|pin|hash|token|secret)/i;

/** Copia el valor sin los campos sensibles, en cualquier nivel. */
export function limpiarDatosSensibles(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(limpiarDatosSensibles);
  if (valor instanceof Date) return valor.toISOString();
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(
      Object.entries(valor)
        .filter(([clave]) => !SENSIBLE.test(clave))
        .map(([clave, v]) => [clave, limpiarDatosSensibles(v)]),
    );
  }
  return valor;
}

const esquemaIp = z.union([z.ipv4(), z.ipv6()]);

/** Primera IP de `x-forwarded-for` (la del cliente, puesta por Caddy) o `null` si no es válida. */
export function normalizarIp(cabecera: string | null | undefined): string | null {
  const primera = cabecera?.split(",")[0]?.trim() ?? "";
  return esquemaIp.safeParse(primera).success ? primera : null;
}
