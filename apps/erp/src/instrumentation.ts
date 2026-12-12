// Un solo lugar del ERP donde se limpian los errores antes de la consola (pedido-web.md, regla 13
// y PW-45): un error de Drizzle o de PostgreSQL trae los parámetros de la consulta (DNI, teléfono,
// dirección de una clienta). Next.js imprime los errores del servidor con su causa completa; con
// esto, todo `Error` que llega a `console.*` se escribe solo con su código, tabla y restricción.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { instalarConsolaSegura } = await import("@aspire/core/registro");
    instalarConsolaSegura();
  }
}
