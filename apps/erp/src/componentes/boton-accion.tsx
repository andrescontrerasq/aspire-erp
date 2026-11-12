"use client";

import { Button } from "@aspire/ui/button";
import { useActionState, type ReactNode } from "react";
import { Mensaje } from "@/componentes/mensaje";
import type { ResultadoAccion } from "@/servidor/acciones";

/** Un botón que ejecuta una acción del servidor y muestra su resultado. */
export function BotonAccion({
  accion,
  variante,
  tamano = "default",
  children,
}: {
  accion: (previo: ResultadoAccion) => Promise<ResultadoAccion>;
  variante: "default" | "outline" | "destructive";
  /** "sm" para acciones dentro de tablas. */
  tamano?: "default" | "sm";
  children: ReactNode;
}) {
  const [estado, enviar, enviando] = useActionState(accion, {});
  return (
    <form action={enviar} className={tamano === "sm" ? "inline-flex flex-col gap-1" : "space-y-3"}>
      <Button type="submit" variant={variante} size={tamano} disabled={enviando}>
        {children}
      </Button>
      <Mensaje estado={estado} />
    </form>
  );
}
