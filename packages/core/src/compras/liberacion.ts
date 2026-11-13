// Liberación de compras por monto (docs/modulos/compras.md, sección 5). Funciones puras.
// La matriz de permisos dice qué roles liberan (`compras.liberar`); aquí está qué nivel da
// cada uno y en qué orden.
import type { Rol } from "../acceso";
import { comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { EstadoOrden, EstadoRecepcion } from "./orden";

/** Hasta qué total (con IGV, inclusive) alcanza con 1 liberación y hasta cuál con 2. */
export interface PoliticaLiberacion {
  limiteNivel1: string;
  limiteNivel2: string;
}

export type NivelesLiberacion = 1 | 2 | 3;

const CERO = monto("0");

/** Cuántas liberaciones necesita una compra según su total con IGV. */
export function nivelesRequeridos(total: string, politica: PoliticaLiberacion): NivelesLiberacion {
  const limite1 = monto(politica.limiteNivel1);
  const limite2 = monto(politica.limiteNivel2);
  if (comparar(limite1, CERO) <= 0 || comparar(limite2, limite1) <= 0) {
    throw new ErrorDeNegocio(
      "POLITICA_INVALIDA",
      "Los montos de liberación deben ser mayores que cero y el segundo mayor que el primero.",
    );
  }
  const valor = monto(total);
  if (comparar(valor, CERO) <= 0) {
    throw new ErrorDeNegocio("TOTAL_INVALIDO", "El total de la compra debe ser mayor que cero.");
  }
  if (comparar(valor, limite1) <= 0) return 1;
  return comparar(valor, limite2) <= 0 ? 2 : 3;
}

export interface QuienLibera {
  id: string;
  rol: Rol;
}

/** Una orden de compra o una recepción sin orden, vista por la liberación. */
export interface CompraPorLiberar {
  estado: EstadoOrden | EstadoRecepcion;
  creadoPor: string;
  creadoPorRol: Rol;
  /** Fijado al enviarse a liberación: un cambio de montos posterior no lo altera. */
  nivelesRequeridos: NivelesLiberacion;
  liberaciones: readonly { nivel: number; usuarioId: string }[];
}

const GERENCIA: readonly Rol[] = ["admin", "gerente"];
const ROLES_QUE_LIBERAN: readonly Rol[] = ["operaciones", ...GERENCIA];

/**
 * Verifica que la persona pueda dar la liberación que toca. Devuelve el nivel que da y si con
 * ella la compra queda liberada.
 * - La 1.ª es de operaciones; gerencia la da solo si la compra la creó alguien de operaciones.
 * - La 2.ª y la 3.ª son de gerencia (admin o gerente), personas distintas.
 * - Nadie libera lo que creó ni libera dos veces.
 */
export function validarLiberacion(
  compra: CompraPorLiberar,
  quien: QuienLibera,
): { nivel: NivelesLiberacion; completa: boolean } {
  const nivel = compra.liberaciones.length + 1;
  if (compra.estado !== "por_liberar" || nivel > compra.nivelesRequeridos) {
    throw new ErrorDeNegocio("NO_ESTA_POR_LIBERAR", "Esta compra no está por liberar.");
  }
  if (!ROLES_QUE_LIBERAN.includes(quien.rol)) {
    throw new ErrorDeNegocio("ROL_NO_LIBERA", "Tu rol no libera compras.");
  }
  if (quien.id === compra.creadoPor) {
    throw new ErrorDeNegocio(
      "LIBERA_SU_PROPIA_COMPRA",
      "Quien registró la compra no la libera: lo hace otra persona.",
    );
  }
  if (compra.liberaciones.some((l) => l.usuarioId === quien.id)) {
    throw new ErrorDeNegocio(
      "YA_LIBERO",
      "Ya liberaste esta compra. La siguiente liberación la da otra persona.",
    );
  }
  const esGerencia = GERENCIA.includes(quien.rol);
  if (nivel === 1 && esGerencia && compra.creadoPorRol !== "operaciones") {
    throw new ErrorDeNegocio("NIVEL_ES_DE_OPERACIONES", "La primera liberación la da operaciones.");
  }
  if (nivel > 1 && !esGerencia) {
    throw new ErrorDeNegocio(
      "NIVEL_ES_DE_GERENCIA",
      "Esta liberación la da gerencia (admin o gerente).",
    );
  }
  return { nivel: nivel as NivelesLiberacion, completa: nivel === compra.nivelesRequeridos };
}

/** Rechaza quien podría dar la liberación que toca, siempre con motivo. */
export function validarRechazo(compra: CompraPorLiberar, quien: QuienLibera, motivo: string): void {
  validarLiberacion(compra, quien);
  if (motivo.trim().length === 0) {
    throw new ErrorDeNegocio("MOTIVO_OBLIGATORIO", "Escribe el motivo del rechazo.");
  }
}
