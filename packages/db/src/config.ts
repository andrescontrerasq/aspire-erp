import { z } from "zod";

const esquemaEnv = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

/** Lee y valida la URL de la base de datos desde las variables de entorno. */
export function leerUrlBaseDatos(env: NodeJS.ProcessEnv = process.env): string {
  const resultado = esquemaEnv.safeParse(env);
  if (!resultado.success) {
    // No se incluye el valor recibido: puede contener la contraseña.
    throw new Error(
      "DATABASE_URL falta o no es una URL postgres:// válida. Copia .env.example a .env en la raíz.",
    );
  }
  return resultado.data.DATABASE_URL;
}
