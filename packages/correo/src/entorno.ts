// Elige el proveedor según el entorno: el worker usa el mismo en local, CI y producción.
// `CORREO=archivo` (por defecto) escribe en `CORREO_CARPETA`; `CORREO=resend` exige la llave y
// el remitente. Mientras no esté el dominio verificado, todo va a archivo (C7).
import { z } from "zod";
import { crearProveedorArchivo } from "./archivo";
import { crearProveedorResend } from "./resend";
import type { ProveedorCorreo } from "./tipos";

export type ModoCorreo = "archivo" | "resend";

const vacioAUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const esquema = z.discriminatedUnion("CORREO", [
  z.object({
    CORREO: z.literal("archivo"),
    CORREO_CARPETA: z.preprocess(vacioAUndefined, z.string().trim().optional()),
  }),
  z.object({
    CORREO: z.literal("resend"),
    RESEND_API_KEY: z.string().trim().min(1, "RESEND_API_KEY falta"),
    CORREO_REMITENTE: z.string().trim().min(3, "CORREO_REMITENTE falta"),
    CORREO_RESPONDER_A: z.preprocess(vacioAUndefined, z.string().trim().optional()),
  }),
]);

export function proveedorCorreoDesdeEntorno(env: Readonly<Record<string, string | undefined>>): {
  proveedor: ProveedorCorreo;
  modo: ModoCorreo;
} {
  const modo = env.CORREO?.trim() || "archivo";
  const r = esquema.safeParse({ ...env, CORREO: modo });
  if (!r.success) {
    // Solo los nombres de las variables, nunca sus valores (la llave es un secreto).
    const campos = [...new Set(r.error.issues.map((i) => i.path.join(".") || "CORREO"))];
    throw new Error(`Configuración de correo inválida: revisa ${campos.join(", ")}.`);
  }
  if (r.data.CORREO === "archivo") {
    return {
      proveedor: crearProveedorArchivo({ carpeta: r.data.CORREO_CARPETA }),
      modo: "archivo",
    };
  }
  return {
    proveedor: crearProveedorResend({
      apiKey: r.data.RESEND_API_KEY,
      remitente: r.data.CORREO_REMITENTE,
      responderA: r.data.CORREO_RESPONDER_A,
    }),
    modo: "resend",
  };
}
