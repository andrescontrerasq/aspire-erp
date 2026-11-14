// Entradas del maestro de proveedores y de la política de liberación
// (docs/modulos/compras.md, secciones 3 y 5), validadas con Zod en el servidor.
import { z } from "zod";
import { comparar, monto } from "../dinero";
import { esRucValido } from "../maestros/validaciones";

/** Texto opcional: se recorta y, si queda vacío, se guarda como nulo. */
const opcional = (maximo: number) =>
  z
    .string()
    .trim()
    .max(maximo)
    .nullable()
    .transform((v) => (v === null || v === "" ? null : v));

export const esquemaProveedor = z.object({
  ruc: z.string().trim().refine(esRucValido, "El RUC no es válido."),
  razonSocial: z.string().trim().min(2, "Escribe la razón social.").max(200),
  contacto: opcional(120),
  telefono: opcional(30).refine(
    (v) => v === null || /^[0-9+ ()-]{6,30}$/.test(v),
    "El teléfono solo lleva números, espacios y + ( ) -.",
  ),
  email: opcional(200).refine(
    (v) => v === null || z.email().safeParse(v).success,
    "El correo no es válido.",
  ),
  direccion: opcional(300),
});
export type DatosProveedor = z.input<typeof esquemaProveedor>;

const FORMATO_MONTO = /^\d{1,10}(\.\d{1,2})?$/;
const montoPolitica = z
  .string()
  .trim()
  .regex(FORMATO_MONTO, "Escribe un monto en soles, con hasta 2 decimales.");
/** Zod evalúa los `refine` del objeto aunque un campo ya haya fallado: sin formato no se compara. */
const esMayor = (a: string, b: string) =>
  !FORMATO_MONTO.test(a) || !FORMATO_MONTO.test(b) || comparar(monto(a), monto(b)) > 0;

/** Hasta qué total (con IGV) alcanza con 1 liberación y hasta cuál con 2. */
export const esquemaPoliticaLiberacion = z
  .object({ limiteNivel1: montoPolitica, limiteNivel2: montoPolitica })
  .refine((p) => esMayor(p.limiteNivel1, "0"), {
    message: "El primer monto debe ser mayor que cero.",
    path: ["limiteNivel1"],
  })
  .refine((p) => esMayor(p.limiteNivel2, p.limiteNivel1), {
    message: "El segundo monto debe ser mayor que el primero.",
    path: ["limiteNivel2"],
  });
