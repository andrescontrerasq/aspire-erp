"use client";

import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Campo } from "@/componentes/campos";

/**
 * Cómo se cierra un cobro «a revisar» (docs/modulos/pago-web.md, 12.4): ya se devolvió, con el
 * número de la devolución, o se atendió de otra forma. La nota interna va en las dos.
 */
export function CamposCierre({ cobroId }: { cobroId: string }) {
  const [resolucion, setResolucion] = useState<"devuelto" | "atendido" | null>(null);
  const opcion = (valor: "devuelto" | "atendido", texto: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="radio"
        name="resolucion"
        value={valor}
        checked={resolucion === valor}
        onChange={() => setResolucion(valor)}
      />
      {texto}
    </label>
  );
  return (
    <>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">¿Cómo terminó?</legend>
        {opcion("devuelto", "Ya devolví el dinero")}
        {opcion("atendido", "Lo atendí de otra forma")}
      </fieldset>
      {resolucion === "devuelto" && (
        <Campo id={`operacion-${cobroId}`} etiqueta="Número de la devolución">
          <Input id={`operacion-${cobroId}`} name="operacion" maxLength={60} />
        </Campo>
      )}
      <Campo
        id={`motivo-${cobroId}`}
        etiqueta="Qué se hizo"
        ayuda="Nota interna: no va en el correo. Sin datos de la clienta."
      >
        <Input id={`motivo-${cobroId}`} name="motivo" maxLength={300} />
      </Campo>
    </>
  );
}
