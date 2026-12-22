import { puedeEnAlgunLocal, type ImportacionDetalle } from "@aspire/core";
import type { obtenerSesionActual } from "@/servidor/sesion";

type ActorDeSesion = NonNullable<Awaited<ReturnType<typeof obtenerSesionActual>>>["actor"];

/** Cuántas liberaciones vigentes (de la ronda actual) lleva el expediente. */
export function liberacionesVigentes(e: ImportacionDetalle): number {
  return e.liberaciones.filter((l) => l.ronda === e.ronda && l.decision === "liberada").length;
}

/**
 * Si mostrarle a quien mira el botón de liberar. Es comodidad de pantalla: `liberarImportacion`
 * verifica rol, tramo, separación de funciones y liberaciones previas en el servidor. Con el
 * nombre se adivina «lo creé yo» o «ya liberé»; si coincide por casualidad, `core` rechaza igual.
 */
export function leTocaLiberar(actor: ActorDeSesion, e: ImportacionDetalle): boolean {
  if (e.estado !== "por_liberar" || !puedeEnAlgunLocal(actor, "compras.liberar")) return false;
  if (e.creadoPor === actor.nombre) return false;
  const yaLibero = e.liberaciones.some(
    (l) => l.ronda === e.ronda && l.decision === "liberada" && l.usuario === actor.nombre,
  );
  if (yaLibero) return false;
  // Por encima de S/ 5,000 solo libera gerencia (IM-P6).
  return e.tramoLiberacion !== "gerencia" || actor.rol === "admin" || actor.rol === "gerente";
}
