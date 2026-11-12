"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useActionState } from "react";
import { Campo } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { accionDefinirPin } from "./acciones";

export function FormularioPin({ tienePin }: { tienePin: boolean }) {
  const [estado, enviar, enviando] = useActionState(accionDefinirPin, {});
  return (
    <form action={enviar} className="grid max-w-sm gap-4" noValidate>
      <Campo id="pin" etiqueta={tienePin ? "PIN nuevo" : "PIN"} ayuda="6 dígitos.">
        <Input
          id="pin"
          name="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          required
        />
      </Campo>
      <Campo id="confirmacion" etiqueta="Repite el PIN">
        <Input
          id="confirmacion"
          name="confirmacion"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          required
        />
      </Campo>
      <Campo id="clave" etiqueta="Tu contraseña" ayuda="Para confirmar que eres tú.">
        <Input id="clave" name="clave" type="password" autoComplete="current-password" required />
      </Campo>
      <Mensaje estado={estado} />
      <div>
        <Button type="submit" disabled={enviando}>
          {tienePin ? "Cambiar PIN" : "Guardar PIN"}
        </Button>
      </div>
    </form>
  );
}
