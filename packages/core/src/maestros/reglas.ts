import { z } from "zod";
import {
  TIPOS_DOCUMENTO_SERIE,
  esRucValido,
  esSerieValida,
  type TipoDocumentoSerie,
} from "./validaciones";

// Entradas de maestros (docs/modulos/acceso.md, sección 6), validadas con Zod en el servidor.

const ubigeo = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "El ubigeo tiene 6 dígitos.");
const textoObligatorio = (mensaje: string) => z.string().trim().min(2, mensaje).max(200);

export const esquemaEmpresa = z.object({
  ruc: z.string().trim().refine(esRucValido, "El RUC no es válido."),
  razonSocial: textoObligatorio("Escribe la razón social."),
  nombreComercial: z.string().trim().max(200).nullable(),
  direccionFiscal: textoObligatorio("Escribe la dirección fiscal."),
  ubigeo,
});
export type DatosEmpresa = z.infer<typeof esquemaEmpresa>;

const numeroDePago = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .pipe(
    z
      .string()
      .regex(/^9\d{8}$/, "Escribe 9 dígitos que empiecen en 9.")
      .nullable(),
  );

/** Las cuentas de la empresa donde pagan los pedidos por chat (pedidos-mensaje.md, sección 6). */
export const esquemaCuentasDePago = z.object({
  yape: numeroDePago,
  plin: numeroDePago,
});
export type CuentasDePago = z.infer<typeof esquemaCuentasDePago>;

export const esquemaDatosLocal = z.object({
  nombre: textoObligatorio("Escribe el nombre del local."),
  direccion: textoObligatorio("Escribe la dirección."),
  ubigeo,
  /** Texto libre, solo en una tienda (recojo-tienda.md, 2.2). Sin el campo, no se cambia. */
  horarioAtencion: z
    .string()
    .trim()
    .max(200, "El horario tiene hasta 200 caracteres.")
    .transform((v) => (v === "" ? null : v))
    .nullish(),
});
export type DatosLocal = z.infer<typeof esquemaDatosLocal>;

export const CANALES_LOCAL_VIRTUAL = ["chat", "web"] as const;
export type CanalLocalVirtual = (typeof CANALES_LOCAL_VIRTUAL)[number];

const esquemaLocalBase = esquemaDatosLocal.extend({
  codigo: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,10}$/, "El código tiene de 2 a 10 letras o números."),
  tipo: z.enum(["tienda", "almacen", "virtual"]),
  /** Solo en un local virtual: por dónde vende (pedidos-mensaje.md, 17.1). */
  canalVirtual: z.enum(CANALES_LOCAL_VIRTUAL).nullish(),
  codigoEstablecimientoSunat: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "El código de establecimiento SUNAT tiene 4 dígitos."),
});
export const esquemaLocal = esquemaLocalBase.superRefine((d, ctx) => {
  if ((d.tipo === "virtual") !== Boolean(d.canalVirtual)) {
    ctx.addIssue({
      code: "custom",
      path: ["canalVirtual"],
      message: "Solo un local virtual vende por chat o por la web.",
    });
  }
});
export type NuevoLocal = z.infer<typeof esquemaLocal>;

export const esquemaCaja = z.object({
  nombre: z.string().trim().min(1, "Escribe el nombre de la caja.").max(50),
});

const PISTA_SERIE: Record<TipoDocumentoSerie, string> = {
  "01": "La serie de factura empieza con F (por ejemplo F001).",
  "03": "La serie de boleta empieza con B (por ejemplo B001).",
  "07": "La serie de nota de crédito empieza con F o B, según el documento que corrige.",
  "09": "La serie de guía de remisión empieza con T (por ejemplo T001).",
};

export const esquemaSerie = z
  .object({
    tipoDocumento: z.enum(TIPOS_DOCUMENTO_SERIE),
    serie: z.string().trim().toUpperCase(),
  })
  .superRefine((d, ctx) => {
    if (!esSerieValida(d.tipoDocumento, d.serie)) {
      ctx.addIssue({ code: "custom", path: ["serie"], message: PISTA_SERIE[d.tipoDocumento] });
    }
  });

/**
 * Factura, boleta y nota de crédito se emiten en una caja (el POS), o en el propio local si es
 * virtual, que no tiene caja ni almacén (pedidos-mensaje.md, 17.1). La guía de remisión es del
 * local. Devuelve el motivo si no corresponde, o `null` si está bien.
 */
export function validarDestinoSerie(
  tipo: TipoDocumentoSerie,
  conCaja: boolean,
  tipoLocal: "tienda" | "almacen" | "virtual",
): string | null {
  if (tipoLocal === "virtual") {
    if (tipo === "09") return "Un local virtual no tiene almacén: no lleva serie de guías.";
    return conCaja ? "La serie de un local virtual no lleva caja." : null;
  }
  if (tipo === "09") return conCaja ? "La serie de guías es del local, no de una caja." : null;
  return conCaja ? null : "Elige la caja donde se emitirá esta serie.";
}
