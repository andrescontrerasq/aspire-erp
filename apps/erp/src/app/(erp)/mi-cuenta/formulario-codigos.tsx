"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useActionState } from "react";
import { Campo } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { accionRegenerarCodigos, type EstadoRegenerar } from "./acciones";

export function FormularioCodigos() {
  const [estado, enviar, enviando] = useActionState<EstadoRegenerar, FormData>(
    accionRegenerarCodigos,
    {},
  );
  if (estado.codigosRespaldo) {
    return (
      <div className="space-y-3">
        <Mensaje estado={{ ok: "Códigos nuevos. Los anteriores ya no sirven." }} />
        <p className="text-sm text-muted-foreground">
          Guárdalos ahora en un lugar seguro: no se vuelven a mostrar.
        </p>
        <ol
          data-testid="codigos-respaldo"
          className="grid max-w-md grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-secondary/50 p-4 font-mono text-sm"
        >
          {estado.codigosRespaldo.map((c) => (
            <li key={c} className="select-all">
              {c}
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <form action={enviar} className="grid max-w-sm gap-4" noValidate>
      <Campo id="codigo" etiqueta="Código de tu app" ayuda="Los 6 números que muestra ahora.">
        <Input
          id="codigo"
          name="codigo"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          className="max-w-40 font-mono tracking-widest"
          required
        />
      </Campo>
      <Campo id="clave-codigos" etiqueta="Tu contraseña" ayuda="Para confirmar que eres tú.">
        <Input
          id="clave-codigos"
          name="clave"
          type="password"
          autoComplete="current-password"
          required
        />
      </Campo>
      <Mensaje estado={estado} />
      <div>
        <Button type="submit" variant="outline" disabled={enviando}>
          Generar 10 códigos nuevos
        </Button>
      </div>
    </form>
  );
}
