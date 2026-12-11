// El número de documento de una clienta fuera de su ficha (Ley 29733). Sigue la regla de
// docs/modulos/clientes.md: completo para quien tiene `clientes.ver`; para el resto, solo los
// últimos 4 caracteres, lo justo para reconocerlo.
import { puedeEnAlgunLocal, type Actor } from "../acceso/permisos";

/** `40123456` → `****3456`. Con 4 caracteres o menos no se muestra nada: `****`. */
export function enmascararDocumento(numero: string): string {
  const limpio = numero.trim();
  if (limpio.length <= 4) return "****";
  return `****${limpio.slice(-4)}`;
}

/** El documento como lo puede ver este actor; nulo si no hay documento (VARIOS). */
export function documentoParaActor(actor: Actor, numero: string | null): string | null {
  if (numero === null) return null;
  return puedeEnAlgunLocal(actor, "clientes.ver") ? numero : enmascararDocumento(numero);
}
