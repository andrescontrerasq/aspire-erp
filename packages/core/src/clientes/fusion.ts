// Fusión de fichas duplicadas (docs/modulos/clientes.md, sección 13; aprobada por Andrés el
// 2026-12-16). Reglas puras: el servicio de la entrega 8.1b las llama y la función de la base
// (0050) vuelve a comprobar los bloqueos con las dos fichas bloqueadas. Datos personales (Ley 29733).
import { ErrorDeNegocio } from "../errores";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";

/** Lo que las reglas necesitan de cada ficha. */
export interface FichaParaFusion {
  id: string;
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  activo: boolean;
  /** La ficha que la recibió, si ya fue absorbida (F15). */
  fusionadaEnId: string | null;
  /** Ventas a su nombre (F2). */
  compras: number;
  creadoEn: Date;
  /** La cuenta web vinculada viva («Mis compras»), si la hay. */
  vinculoWeb: string | null;
  telefono: string | null;
  correo: string | null;
  direccion: string | null;
}

/** Algo abierto que impide unir (F6). `referencia` es lo que lee el admin para cerrarlo. */
export interface PendienteDeFusion {
  tipo: "pedido_mensaje" | "pedido_web" | "canje" | "aprobacion";
  referencia: string;
}

export const MOTIVO_FUSION_MIN = 5;
export const MOTIVO_FUSION_MAX = 300;

function esVarios(f: FichaParaFusion): boolean {
  return f.tipoDocumento === "0";
}

function esEmpresa(f: FichaParaFusion): boolean {
  return f.tipoDocumento === "6" && f.numeroDocumento.startsWith("20");
}

/** F8: un DNI y el RUC 10 que lo lleva (10 + los 8 dígitos del DNI + dígito verificador). */
function sonDniYSuRuc(a: FichaParaFusion, b: FichaParaFusion): boolean {
  const par = (dni: FichaParaFusion, ruc: FichaParaFusion) =>
    dni.tipoDocumento === "1" &&
    ruc.tipoDocumento === "6" &&
    ruc.numeroDocumento.startsWith("10") &&
    ruc.numeroDocumento.slice(2, 10) === dni.numeroDocumento;
  return par(a, b) || par(b, a);
}

/** Bloqueos de la fusión (F4 a F9). El permiso (F1) lo revisa el servicio. */
export function validarFusion(datos: {
  origen: FichaParaFusion;
  destino: FichaParaFusion;
  pendientes: readonly PendienteDeFusion[];
}): void {
  const { origen, destino, pendientes } = datos;
  if (esVarios(origen) || esVarios(destino)) {
    throw new ErrorDeNegocio("CLIENTE_VARIOS", "El cliente VARIOS no se une con otra ficha.");
  }
  if (origen.id === destino.id) {
    throw new ErrorDeNegocio("MISMA_FICHA", "Elige dos fichas distintas.");
  }
  if (origen.fusionadaEnId !== null || destino.fusionadaEnId !== null) {
    throw new ErrorDeNegocio(
      "CLIENTE_YA_FUSIONADO",
      "Una de las fichas ya se unió a otra: usa la ficha que la recibió.",
    );
  }
  if (!destino.activo) {
    throw new ErrorDeNegocio(
      "CLIENTE_INACTIVO",
      "La ficha que queda está desactivada: reactívala antes de unir.",
    );
  }
  if (esEmpresa(origen) !== esEmpresa(destino)) {
    throw new ErrorDeNegocio(
      "PERSONA_Y_EMPRESA",
      "Una empresa (RUC 20) solo se une con otra empresa.",
    );
  }
  if (sonDniYSuRuc(origen, destino)) {
    throw new ErrorDeNegocio(
      "DNI_Y_SU_RUC",
      "El DNI y su RUC 10 no se unen: los dos siguen recibiendo comprobantes.",
    );
  }
  if (origen.vinculoWeb && destino.vinculoWeb && origen.vinculoWeb !== destino.vinculoWeb) {
    throw new ErrorDeNegocio(
      "VINCULOS_WEB_DISTINTOS",
      "Las dos fichas están vinculadas a cuentas web distintas: quita uno de los vínculos primero.",
    );
  }
  if (pendientes.length > 0) {
    throw new ErrorDeNegocio(
      "CLIENTE_CON_PENDIENTES",
      `Cierra primero lo que está abierto: ${pendientes.map((p) => p.referencia).join("; ")}.`,
    );
  }
}

/** F2: la de más compras; si empatan, la más antigua. Devuelve su id. */
export function fichaQueQuedaPropuesta(a: FichaParaFusion, b: FichaParaFusion): string {
  if (a.compras !== b.compras) return a.compras > b.compras ? a.id : b.id;
  return a.creadoEn.getTime() <= b.creadoEn.getTime() ? a.id : b.id;
}

export type CampoContactoFusion = "telefono" | "correo" | "direccion";
const CAMPOS_CONTACTO: readonly CampoContactoFusion[] = ["telefono", "correo", "direccion"];

/**
 * F13: el contacto con que queda la ficha. Por defecto, el de la que queda; si está vacío, el de la
 * absorbida. `cambian` son los campos que dejan fila en el historial de contacto (regla 22).
 */
export function datosDeContactoFusion(datos: {
  destino: Pick<FichaParaFusion, CampoContactoFusion>;
  origen: Pick<FichaParaFusion, CampoContactoFusion>;
  elecciones?: Partial<Record<CampoContactoFusion, "destino" | "origen">>;
}): { datos: Record<CampoContactoFusion, string | null>; cambian: CampoContactoFusion[] } {
  const resultado = { telefono: null, correo: null, direccion: null } as Record<
    CampoContactoFusion,
    string | null
  >;
  const cambian: CampoContactoFusion[] = [];
  for (const campo of CAMPOS_CONTACTO) {
    const elegido =
      datos.elecciones?.[campo] ?? (datos.destino[campo] === null ? "origen" : "destino");
    const valor = elegido === "origen" ? datos.origen[campo] : datos.destino[campo];
    resultado[campo] = valor;
    if (valor !== datos.destino[campo]) cambian.push(campo);
  }
  return { datos: resultado, cambian };
}

export interface CuentaPuntosFusion {
  inscrita: boolean;
  /** Saldo de la cuenta (suma de sus movimientos). */
  saldo: number;
}

/**
 * F11 y FU-P4. `mover_cuenta`: la cuenta de la absorbida pasa a la que queda. `mover_movimientos`:
 * sus movimientos pasan, con sus fechas, a la cuenta de la que queda. `retiro` (≤ 0): si la que
 * queda estaba retirada, el saldo positivo que llega se pierde (como PP-2); una deuda pasa igual.
 */
export function planPuntosFusion(datos: {
  origen: CuentaPuntosFusion | null;
  destino: CuentaPuntosFusion | null;
}): { accion: "ninguna" | "mover_cuenta" | "mover_movimientos"; retiro: number } {
  if (!datos.origen) return { accion: "ninguna", retiro: 0 };
  if (!datos.destino) return { accion: "mover_cuenta", retiro: 0 };
  const retiro = !datos.destino.inscrita && datos.origen.saldo > 0 ? -datos.origen.saldo : 0;
  return { accion: "mover_movimientos", retiro };
}

/** F12: qué pasa con el vínculo web de la absorbida (dos cuentas distintas ya se rechazaron). */
export function planVinculoFusion(datos: {
  origen: string | null;
  destino: string | null;
}): "ninguno" | "mover" | "cerrar_origen" {
  if (!datos.origen) return "ninguno";
  return datos.destino ? "cerrar_origen" : "mover";
}

/** F20: el motivo, sin espacios de sobra, de 5 a 300 caracteres. */
export function validarMotivoFusion(motivo: string): string {
  const limpio = motivo.replace(/\s+/g, " ").trim();
  if (limpio.length < MOTIVO_FUSION_MIN || limpio.length > MOTIVO_FUSION_MAX) {
    throw new ErrorDeNegocio(
      "MOTIVO_INVALIDO",
      `Escribe el motivo (de ${MOTIVO_FUSION_MIN} a ${MOTIVO_FUSION_MAX} caracteres).`,
    );
  }
  return limpio;
}
