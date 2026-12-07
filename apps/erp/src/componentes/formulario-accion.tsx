"use client";

import { Button } from "@aspire/ui/button";
import { useActionState, useRef, useEffect, startTransition, type ReactNode } from "react";
import { Mensaje } from "@/componentes/mensaje";
import type { ResultadoAccion } from "@/servidor/acciones";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

type Accion = (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;

/**
 * Formulario que llama a una Server Action y muestra su resultado. Envía con `onSubmit`
 * (no con `action`), así React no vacía los campos si hay un error. `limpiar` vacía el
 * formulario solo cuando la acción salió bien (útil para "agregar" en listas).
 */
export function FormularioAccion({
  accion,
  boton,
  variante = "default",
  limpiar = false,
  tamano = "default",
  confirmar,
  className,
  children,
}: {
  accion: Accion;
  boton: string;
  variante?: "default" | "outline" | "destructive";
  limpiar?: boolean;
  /** "sm" para formularios dentro de tablas. */
  tamano?: "default" | "sm";
  /** Pregunta que se hace antes de enviar (para lo que mueve dinero o no se deshace). */
  confirmar?: string;
  className?: string;
  children?: ReactNode;
}) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState(accion, {});
  const formulario = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (limpiar && estado.ok) formulario.current?.reset();
  }, [estado, limpiar]);

  return (
    <form
      ref={formulario}
      noValidate
      className={className ?? "grid max-w-xl gap-4"}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmar && !window.confirm(confirmar)) return;
        const datos = new FormData(e.currentTarget);
        startTransition(() => enviar(datos));
      }}
    >
      {children}
      <Mensaje estado={estado} />
      <div>
        <Button type="submit" variant={variante} size={tamano} disabled={!lista || enviando}>
          {enviando ? "Guardando…" : boton}
        </Button>
      </div>
    </form>
  );
}
