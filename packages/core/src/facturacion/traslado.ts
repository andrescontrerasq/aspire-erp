// Datos del traslado de la guía de remisión (facturacion.md, sección 7).
import { ErrorDeNegocio } from "../errores";
import { esRucValido } from "../maestros/validaciones";
import type { FechaLima } from "./tipos";

export type DatosTraslado = {
  pesoBrutoKg: string;
  fechaTraslado: FechaLima;
} & (
  | {
      modalidad: "privada";
      conductor: { dni: string; nombre: string; licencia: string } | null;
      placa: string | null;
    }
  | { modalidad: "publica"; transportista: { ruc: string; razonSocial: string } | null }
);

/** Positivo, hasta 3 decimales (gramos). */
const FORMATO_PESO = /^\d+(\.\d{1,3})?$/;

/** «abc-123» → «ABC123». */
export function normalizarPlaca(placa: string): string {
  return placa.replace(/[\s-]/g, "").toUpperCase();
}

function falla(codigo: string, mensaje: string): never {
  throw new ErrorDeNegocio(codigo, mensaje);
}

/** Lanza `ErrorDeNegocio` si falta un dato del traslado o no es válido. */
export function validarTraslado(datos: DatosTraslado, hoy: FechaLima): void {
  if (!FORMATO_PESO.test(datos.pesoBrutoKg) || /^[0.]+$/.test(datos.pesoBrutoKg)) {
    falla("PESO_INVALIDO", `El peso bruto «${datos.pesoBrutoKg}» debe ser mayor que cero (en kg).`);
  }
  if (datos.fechaTraslado < hoy) {
    falla("FECHA_TRASLADO_PASADA", "La fecha del traslado no puede ser anterior a hoy.");
  }

  if (datos.modalidad === "publica") {
    const { transportista } = datos;
    if (!transportista?.razonSocial.trim()) {
      falla("TRANSPORTISTA_REQUERIDO", "Elige el transportista (courier o empresa de transporte).");
    }
    if (!esRucValido(transportista.ruc.trim())) {
      falla(
        "RUC_TRANSPORTISTA_INVALIDO",
        `El RUC del transportista (${transportista.ruc}) no es válido.`,
      );
    }
    return;
  }

  const { conductor } = datos;
  if (!conductor?.nombre.trim()) {
    falla("CONDUCTOR_REQUERIDO", "Elige quién maneja.");
  }
  if (!/^\d{8}$/.test(conductor.dni.trim())) {
    falla("DNI_CONDUCTOR_INVALIDO", "El DNI del conductor debe tener 8 dígitos.");
  }
  if (!conductor.licencia.trim()) {
    falla("LICENCIA_REQUERIDA", "Falta la licencia de conducir.");
  }
  if (datos.placa === null || !/^[A-Z0-9]{6}$/.test(normalizarPlaca(datos.placa))) {
    falla("PLACA_INVALIDA", "La placa debe tener 6 letras o números (por ejemplo, ABC-123).");
  }
}
