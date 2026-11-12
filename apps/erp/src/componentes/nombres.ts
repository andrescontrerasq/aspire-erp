import type { Rol } from "@aspire/core";

export const NOMBRE_ROL: Record<Rol, string> = {
  admin: "Admin",
  operaciones: "Operaciones",
  encargada: "Encargada",
  vendedora: "Vendedora",
  contador: "Contador",
};

const fechaLima = new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeZone: "UTC" });
const fechaHoraLima = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Lima",
});

/** `YYYY-MM-DD` (fecha de calendario, sin hora) → "11 nov 2026". */
export function formatoFecha(fecha: string): string {
  return fechaLima.format(new Date(`${fecha}T00:00:00Z`));
}

/** Instante → fecha y hora en Lima. */
export function formatoFechaHora(fecha: Date): string {
  return fechaHoraLima.format(fecha);
}
