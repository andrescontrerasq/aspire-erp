// Liberación del expediente de importación (docs/modulos/importaciones.md, sección 4, IM-P6;
// alternativa elegida por Andrés el 2026-12-19). Funciones puras.
// - El monto es el FOB en soles al tipo de cambio del día en que se envía a liberación.
// - Hasta el segundo límite de la política (S/ 5,000.00): la misma tabla de compras.
// - Por encima: admin y gerente, en cualquier orden (2 liberaciones); operaciones no libera.
// - Creado por el admin y por encima del límite: solo el gerente (1 liberación).
// - Nadie libera lo suyo ni dos veces.
import type { Rol } from "../acceso";
import {
  nivelesRequeridos,
  validarLiberacion,
  type NivelesLiberacion,
  type PoliticaLiberacion,
  type QuienLibera,
} from "../compras";
import { aTexto, monto, multiplicar, redondear, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { EstadoImportacion, Moneda } from "./reglas";

/** `compras`: la tabla de compras · `gerencia`: admin y gerente (más de S/ 5,000). */
export type TramoLiberacion = "compras" | "gerencia";

/**
 * FOB en soles para liberar: la suma de los totales de línea en la moneda (cada uno a 2
 * decimales) por el tipo de cambio del día del envío, a 2 decimales (IM-37).
 */
export function montoParaLiberar(
  lineas: readonly { cantidad: number; fobUnitario: string }[],
  moneda: Moneda,
  tipoCambio: string | null,
): string {
  const enMoneda = sumar(
    ...lineas.map((l) => redondear(multiplicar(monto(String(l.cantidad)), monto(l.fobUnitario)))),
  );
  if (moneda === "PEN") return aTexto(enMoneda);
  if (tipoCambio === null || !/^\d+(\.\d{1,3})?$/.test(tipoCambio)) {
    throw new ErrorDeNegocio(
      "TIPO_CAMBIO_INVALIDO",
      "Escribe el tipo de cambio venta de SUNAT, con hasta 3 decimales.",
    );
  }
  return aTexto(redondear(multiplicar(enMoneda, monto(tipoCambio))));
}

/** Tramo y número de liberaciones; se fija al enviar a liberación. */
export function planDeLiberacion(
  fobSoles: string,
  politica: PoliticaLiberacion,
  creadoPorRol: Rol,
): { tramo: TramoLiberacion; niveles: NivelesLiberacion } {
  const niveles = nivelesRequeridos(fobSoles, politica);
  if (niveles < 3) return { tramo: "compras", niveles };
  return { tramo: "gerencia", niveles: creadoPorRol === "admin" ? 1 : 2 };
}

export interface ImportacionPorLiberar {
  estado: EstadoImportacion;
  creadoPor: string;
  creadoPorRol: Rol;
  tramo: TramoLiberacion;
  nivelesRequeridos: NivelesLiberacion;
  liberaciones: readonly { nivel: number; usuarioId: string; rol: Rol }[];
}

const GERENCIA: readonly Rol[] = ["admin", "gerente"];
const ROLES_QUE_LIBERAN: readonly Rol[] = ["operaciones", ...GERENCIA];

/** Verifica la liberación que toca; devuelve su nivel y si con ella el expediente queda emitido. */
export function validarLiberacionImportacion(
  expediente: ImportacionPorLiberar,
  quien: QuienLibera,
): { nivel: NivelesLiberacion; completa: boolean } {
  const nivel = expediente.liberaciones.length + 1;
  if (expediente.estado !== "por_liberar" || nivel > expediente.nivelesRequeridos) {
    throw new ErrorDeNegocio("NO_ESTA_POR_LIBERAR", "Este expediente no está por liberar.");
  }
  if (expediente.tramo === "compras") {
    return validarLiberacion(
      {
        estado: "por_liberar",
        creadoPor: expediente.creadoPor,
        creadoPorRol: expediente.creadoPorRol,
        nivelesRequeridos: expediente.nivelesRequeridos,
        liberaciones: expediente.liberaciones,
      },
      quien,
    );
  }

  if (!ROLES_QUE_LIBERAN.includes(quien.rol)) {
    throw new ErrorDeNegocio("ROL_NO_LIBERA", "Tu rol no libera compras.");
  }
  if (!GERENCIA.includes(quien.rol)) {
    throw new ErrorDeNegocio(
      "TRAMO_DE_GERENCIA",
      "Por encima de S/ 5,000 este expediente lo liberan el admin y el gerente.",
    );
  }
  if (quien.id === expediente.creadoPor) {
    throw new ErrorDeNegocio(
      "LIBERA_SU_PROPIA_COMPRA",
      "Quien registró el expediente no lo libera: lo hace otra persona.",
    );
  }
  if (expediente.liberaciones.some((l) => l.usuarioId === quien.id)) {
    throw new ErrorDeNegocio(
      "YA_LIBERO",
      "Ya liberaste este expediente. La siguiente liberación la da otra persona.",
    );
  }
  const soloGerente = expediente.creadoPorRol === "admin";
  const rolYaLibero = expediente.liberaciones.some((l) => l.rol === quien.rol);
  if ((soloGerente && quien.rol !== "gerente") || rolYaLibero) {
    throw new ErrorDeNegocio(
      "LIBERA_EL_OTRO_ROL",
      soloGerente
        ? "Este expediente lo creó el admin: lo libera el gerente."
        : `Esta liberación la da el ${quien.rol === "admin" ? "gerente" : "admin"}.`,
    );
  }
  return {
    nivel: nivel as NivelesLiberacion,
    completa: nivel === expediente.nivelesRequeridos,
  };
}
