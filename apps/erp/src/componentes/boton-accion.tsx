"use client";

import { Button } from "@aspire/ui/button";
import { useActionState, type ReactNode } from "react";
import { Mensaje } from "@/componentes/mensaje";
import type { ResultadoAccion } from "@/servidor/acciones";

/** Un botón que ejecuta una acción del servidor y muestra su resultado. */
export function BotonAccion({
  accion,
  variante,
  children,
}: {
  accion: (previo: ResultadoAccion) => Promise<ResultadoAccion>;
  variante: "default" | "outline" | "destructive";
  children: ReactNode;
}) {
  const [estado, enviar, enviando] = useActionState(accion, {});
  return (
    <form action={enviar} className="space-y-3">
      <Button type="submit" variant={variante} disabled={enviando}>
        {children}
      </Button>
      <Mensaje estado={estado} />
    </form>
  );
}
