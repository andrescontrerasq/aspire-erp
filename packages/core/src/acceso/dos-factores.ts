// Reglas del doble factor (docs/modulos/acceso.md, sección 13). Funciones puras: la persistencia y
// las llamadas al plugin twoFactor de Better Auth van en servicio-dos-factores.ts.
import { createHmac } from "node:crypto";
import { ErrorDeNegocio } from "../errores";
import { autorizar, type Actor, type Rol } from "./permisos";

export const DOS_FACTORES = {
  /** Nombre que muestra la app autenticadora junto al usuario. */
  emisor: "Aspire ERP",
  digitos: 6,
  periodoSegundos: 30,
  codigosRespaldo: 10,
  /** Regla 13.2.2 (Q3 aprobada): obligatorio para estos roles. */
  roles: ["admin", "contador", "gerente"] as const satisfies readonly Rol[],
} as const;

/** Si el rol obliga a usar 2FA (regla 13.2.2). */
export function exigeDosFactores(rol: Rol): boolean {
  return (DOS_FACTORES.roles as readonly Rol[]).includes(rol);
}

/**
 * Si al entrar debe configurar su app antes de cualquier otra pantalla (reglas 13.2.3 y 13.2.8).
 * Quien deja un rol que lo exige conserva su 2FA: el plugin lo sigue pidiendo al entrar, así que
 * aquí solo importa quien lo necesita y aún no lo tiene.
 */
export function debeConfigurarDosFactores(usuario: {
  rol: Rol;
  dosFactoresActivo: boolean;
}): boolean {
  return exigeDosFactores(usuario.rol) && !usuario.dosFactoresActivo;
}

export type TipoCodigo = "app" | "respaldo";

/**
 * Deja el código como lo espera el plugin, o `null` si no tiene la forma correcta (cuenta igual
 * como intento fallido). Código de la app: 6 dígitos (se toleran espacios, como «123 456»).
 * Código de respaldo: 10 letras o números, con o sin el guion del medio («AbC12-dE34f»).
 */
export function normalizarCodigo(texto: string, tipo: TipoCodigo): string | null {
  const limpio = texto.replace(/\s+/g, "");
  if (tipo === "app") return /^\d{6}$/.test(limpio) ? limpio : null;
  const m = /^([A-Za-z0-9]{5})-?([A-Za-z0-9]{5})$/.exec(limpio);
  return m ? `${m[1]}-${m[2]}` : null;
}

/**
 * La URI `otpauth://` que se muestra en el QR y la clave para escribir a mano. El plugin pone el
 * correo como cuenta (aquí suele ser el interno, que no dice nada); se cambia por el usuario. La
 * clave secreta no cambia. Nunca se registra ni se audita (regla 13.2.9).
 */
export function datosParaApp(
  uriDelPlugin: string,
  usuario: string,
): { uri: string; clave: string } {
  const original = new URL(uriDelPlugin);
  const clave = original.searchParams.get("secret");
  if (original.protocol !== "otpauth:" || !clave) {
    throw new Error("La URI del plugin no trae la clave de la app autenticadora.");
  }
  const params = new URLSearchParams({
    secret: clave,
    issuer: DOS_FACTORES.emisor,
    digits: String(DOS_FACTORES.digitos),
    period: String(DOS_FACTORES.periodoSegundos),
  });
  const etiqueta = `${encodeURIComponent(DOS_FACTORES.emisor)}:${encodeURIComponent(usuario)}`;
  return { uri: `otpauth://totp/${etiqueta}?${params.toString()}`, clave };
}

/**
 * Regla 13.2.7 y caso 2F-10: solo quien administra usuarios quita el 2FA de alguien, y nunca el
 * suyo propio desde la ficha (si lo perdió, se lo quita otro admin o el comando del servidor).
 */
export function validarQuitarDosFactores(quien: Actor, usuarioId: string): void {
  autorizar(quien, "usuarios.gestionar");
  if (quien.id === usuarioId) {
    throw new ErrorDeNegocio(
      "DOS_FACTORES_PROPIO",
      "No puedes quitar tu propio doble factor. Pídeselo a otro admin.",
    );
  }
}

// ── TOTP (RFC 6238) ─────────────────────────────────────────────────────────
// Lo mismo que calcula una app autenticadora a partir de la clave en Base32. El ERP no lo usa para
// verificar (lo hace el plugin); sirve a las pruebas, que actúan como el celular de la persona.

const ALFABETO_BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function aBase32(bytes: Uint8Array): string {
  let bits = 0;
  let valor = 0;
  let salida = "";
  for (const byte of bytes) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += ALFABETO_BASE32[(valor << (5 - bits)) & 31];
  return salida;
}

export function deBase32(texto: string): Uint8Array {
  const limpio = texto.replace(/[\s=]/g, "").toUpperCase();
  const bytes: number[] = [];
  let bits = 0;
  let valor = 0;
  for (const letra of limpio) {
    const indice = ALFABETO_BASE32.indexOf(letra);
    if (indice < 0) throw new Error("Clave Base32 inválida.");
    valor = (valor << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(bytes);
}

/** El código de 6 dígitos de la app para la clave `claveBase32` en el instante `ahora`. */
export function codigoTotp(
  claveBase32: string,
  ahora: Date = new Date(),
  digitos: number = DOS_FACTORES.digitos,
): string {
  const contador = Math.floor(ahora.getTime() / 1000 / DOS_FACTORES.periodoSegundos);
  const mensaje = Buffer.alloc(8);
  mensaje.writeBigUInt64BE(BigInt(contador));
  const firma = createHmac("sha1", deBase32(claveBase32)).update(mensaje).digest();
  const desplazamiento = firma[firma.length - 1]! & 15;
  const numero = firma.readUInt32BE(desplazamiento) & 0x7fffffff;
  return String(numero % 10 ** digitos).padStart(digitos, "0");
}
