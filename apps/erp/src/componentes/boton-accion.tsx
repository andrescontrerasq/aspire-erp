"use client";

import { Button } from "@aspire/ui/button";
import { useActionState, type ReactNode } from "react";
import { Mensaje } from "@/componentes/mensaje";
import type { ResultadoAccion } from "@/servidor/acciones";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

/**
 * Un botón que ejecuta una acción del servidor y muestra su resultado. Con `confirmar`, pregunta
 * antes (para lo que no se deshace, como anular).
 */
export function BotonAccion({
  accion,
  variante,
  tamano = "default",
  confirmar,
  children,
}: {
  accion: (previo: ResultadoAccion) => Promise<ResultadoAccion>;
  variante: "default" | "outline" | "destructive";
  /** "sm" para acciones dentro de tablas. */
  tamano?: "default" | "sm";
  /** Pregunta que se muestra antes de ejecutar; si se cancela, no se hace nada. */
  confirmar?: string;
  children: ReactNode;
}) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState(accion, {});
  return (
    <form
      action={enviar}
      onSubmit={(e) => {
        if (confirmar && !window.confirm(confirmar)) e.preventDefault();
      }}
      className={tamano === "sm" ? "inline-flex flex-col gap-1" : "space-y-3"}
    >
      <Button type="submit" variant={variante} size={tamano} disabled={!lista || enviando}>
        {children}
      </Button>
      <Mensaje estado={estado} />
    </form>
  );
}
