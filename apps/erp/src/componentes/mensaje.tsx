import type { ResultadoAccion } from "@/servidor/acciones";

/** Mensaje de error u éxito de un formulario. */
export function Mensaje({ estado }: { estado: ResultadoAccion }) {
  if (estado.error) {
    return (
      <p
        role="alert"
        data-testid="mensaje-error"
        className="text-sm font-semibold text-destructive"
      >
        {estado.error}
      </p>
    );
  }
  if (estado.ok) {
    return (
      <p
        role="status"
        data-testid="mensaje-ok"
        className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
      >
        {estado.ok}
      </p>
    );
  }
  return null;
}
