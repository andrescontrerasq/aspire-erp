// Ingreso sin delatar qué cuentas existen (docs/modulos/acceso.md, sección 3; ADR 0003). Quien no
// puede entrar porque su cuenta no existe, está inactiva o venció recibe lo mismo que quien se
// equivoca de contraseña: el mismo mensaje, el mismo bloqueo a los 5 fallos y el mismo tiempo.
import { hashPassword } from "better-auth/crypto";
import { estaBloqueado, registrarFallo, type EstadoIntentos } from "./politicas";
import type { MotivoIngresoFallido, UsuarioParaIngreso } from "./servicio";
import { estaVigente } from "./vigencia";

export interface IntentosSinCuenta {
  bloqueado(identificador: string, ahora: Date): boolean;
  /** Suma un fallo. Devuelve si con este quedó bloqueado. */
  registrarFallo(identificador: string, ahora: Date): boolean;
}

/**
 * El bloqueo de 5 fallos para lo que se escribe y no es una cuenta que pueda entrar, con la misma
 * regla que la del usuario. En memoria del servidor: no hay fila donde guardarlo. Al pasar de
 * `maximo` identificadores olvida el que lleva más tiempo sin fallar, para no crecer sin límite.
 */
export function crearIntentosSinCuenta(maximo = 10_000): IntentosSinCuenta {
  const estados = new Map<string, EstadoIntentos>();
  return {
    bloqueado(identificador, ahora) {
      const estado = estados.get(identificador);
      return estado !== undefined && estaBloqueado(estado, ahora);
    },
    registrarFallo(identificador, ahora) {
      const previo = estados.get(identificador) ?? { intentosFallidos: 0, bloqueadoHasta: null };
      const { seBloqueo, ...estado } = registrarFallo(previo, ahora);
      estados.delete(identificador);
      estados.set(identificador, estado);
      if (estados.size > maximo) {
        const masViejo = estados.keys().next();
        if (!masViejo.done) estados.delete(masViejo.value);
      }
      return seBloqueo;
    },
  };
}

export type RevisionIngreso =
  | { puede: true; usuario: UsuarioParaIngreso }
  | { puede: false; motivo: MotivoIngresoFallido; bloqueado: boolean };

/**
 * Lo que se decide antes de comprobar la contraseña. Si la cuenta no puede entrar, gasta el mismo
 * tiempo que una comprobación real (un hash con el algoritmo de Better Auth): sin eso, responder
 * más rápido diría que el usuario no existe.
 */
export async function revisarIngreso(entrada: {
  usuario: UsuarioParaIngreso | null;
  /** Lo que se escribió, ya normalizado (`identificarCredencial`). */
  identificador: string;
  clave: string;
  ahora: Date;
  sinCuenta: IntentosSinCuenta;
  /** Solo para las pruebas. */
  hashDeRelleno?: (clave: string) => Promise<unknown>;
}): Promise<RevisionIngreso> {
  const { usuario, identificador, clave, ahora, sinCuenta } = entrada;
  if (usuario ? estaBloqueado(usuario, ahora) : sinCuenta.bloqueado(identificador, ahora)) {
    return { puede: false, motivo: "bloqueado", bloqueado: true };
  }
  const motivo = !usuario
    ? "credenciales"
    : !usuario.activo
      ? "inactivo"
      : !estaVigente(usuario.vigenteHasta, ahora)
        ? "vencido"
        : null;
  if (usuario && motivo === null) return { puede: true, usuario };
  if (sinCuenta.bloqueado(identificador, ahora)) {
    return { puede: false, motivo: "bloqueado", bloqueado: true };
  }
  // El fallo se suma antes de esperar el hash: dos intentos a la vez no cuentan como uno.
  const bloqueado = sinCuenta.registrarFallo(identificador, ahora);
  await (entrada.hashDeRelleno ?? hashPassword)(clave);
  return { puede: false, motivo: motivo ?? "credenciales", bloqueado };
}
