// Registro rápido del cliente en la caja (docs/modulos/pos.md, sección 5, y punto 38 de la
// revisión). Ley 29733: solo lo necesario; teléfono, correo y marketing son opcionales.
// Sin base de datos: el navegador también lo usa para avisar antes de enviar.
import { z } from "zod";
import { esRucValido } from "../maestros/validaciones";
import type { TipoDocumentoIdentidad } from "../ventas/comprobante";

/** Los documentos con que se registra un cliente (VARIOS, el `0`, ya existe y es único). */
export const TIPOS_DOCUMENTO_CLIENTE = ["1", "4", "6", "7"] as const;
export type TipoDocumentoCliente = (typeof TIPOS_DOCUMENTO_CLIENTE)[number];

/** Más largo que esto no es un documento peruano ni un pasaporte. */
export const MAX_NUMERO_DOCUMENTO = 12;

/**
 * Qué documento es, por la forma del número: 8 dígitos es DNI y 11 es RUC. Cualquier otro
 * (carné de extranjería o pasaporte) lo elige la vendedora: devuelve `null`.
 */
export function tipoDocumentoProbable(numero: string): TipoDocumentoCliente | null {
  const n = numero.trim();
  if (/^\d{8}$/.test(n)) return "1";
  if (/^\d{11}$/.test(n)) return "6";
  return null;
}

/** El problema del número para ese tipo de documento, o `null` si está bien. */
export function problemaDocumento(tipo: TipoDocumentoIdentidad, numero: string): string | null {
  const n = numero.trim().toUpperCase();
  switch (tipo) {
    case "0":
      return "Elige el tipo de documento.";
    case "1":
      return /^\d{8}$/.test(n) ? null : "El DNI tiene 8 dígitos.";
    case "6":
      return esRucValido(n) ? null : "El RUC no es válido (revisa los 11 dígitos).";
    case "4":
    case "7":
      return /^[A-Z0-9]{4,12}$/.test(n)
        ? null
        : `El ${tipo === "4" ? "carné de extranjería" : "pasaporte"} lleva de 4 a 12 letras o números, sin espacios.`;
  }
}

/** Texto opcional: se recorta y, si queda vacío, se guarda como nulo. */
const opcional = (maximo: number) =>
  z
    .string()
    .trim()
    .max(maximo)
    .nullish()
    .transform((v) => (v === null || v === undefined || v === "" ? null : v));

export const esquemaClienteRapido = z
  .object({
    tipoDocumento: z.enum(TIPOS_DOCUMENTO_CLIENTE, "Elige el tipo de documento."),
    numeroDocumento: z
      .string()
      .trim()
      .toUpperCase()
      .max(MAX_NUMERO_DOCUMENTO + 3),
    /** Nombre o razón social; los espacios repetidos se juntan. */
    nombre: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, " "))
      .pipe(z.string().min(2, "Escribe el nombre o la razón social.").max(200)),
    /** Obligatoria con RUC: va en la factura. */
    direccion: opcional(300),
    telefono: opcional(30).refine(
      (v) => v === null || /^[0-9+ ()-]{6,30}$/.test(v),
      "El teléfono solo lleva números, espacios y + ( ) -.",
    ),
    email: opcional(200).refine(
      (v) => v === null || z.email().safeParse(v).success,
      "El correo no es válido.",
    ),
    /** Solo si el cliente lo pide: se guarda la fecha del consentimiento. */
    aceptaMarketing: z.boolean().default(false),
  })
  .superRefine((d, ctx) => {
    const problema = problemaDocumento(d.tipoDocumento, d.numeroDocumento);
    if (problema) ctx.addIssue({ code: "custom", message: problema, path: ["numeroDocumento"] });
    if (d.tipoDocumento === "6" && d.direccion === null) {
      ctx.addIssue({
        code: "custom",
        message: "Con RUC, escribe la dirección fiscal: va en la factura.",
        path: ["direccion"],
      });
    }
  });
export type DatosClienteRapido = z.input<typeof esquemaClienteRapido>;
