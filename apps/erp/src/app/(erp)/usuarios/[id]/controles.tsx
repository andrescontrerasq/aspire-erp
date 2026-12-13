"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useActionState } from "react";
import { Campo } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import type { ResultadoAccion } from "@/servidor/acciones";

export function FormularioRestablecer({
  accion,
}: {
  accion: (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;
}) {
  const [estado, enviar, enviando] = useActionState(accion, {});
  return (
    <form action={enviar} className="grid max-w-xl gap-4" noValidate>
      <Campo
        id="claveTemporal"
        etiqueta="Contraseña temporal"
        ayuda="Al menos 10 caracteres. Cierra sus sesiones y deberá cambiarla al entrar."
      >
        <Input
          id="claveTemporal"
          name="claveTemporal"
          type="password"
          autoComplete="new-password"
          required
        />
      </Campo>
      <Mensaje estado={estado} />
      <div>
        <Button type="submit" variant="outline" disabled={enviando}>
          Restablecer contraseña
        </Button>
      </div>
    </form>
  );
}

export function FormularioQuitarDosFactores({
  accion,
}: {
  accion: (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;
}) {
  const [estado, enviar, enviando] = useActionState(accion, {});
  return (
    <form action={enviar} className="grid max-w-sm gap-4" noValidate>
      <Campo
        id="pin-quitar-2fa"
        etiqueta="Tu PIN de aprobación"
        ayuda="Para confirmar que eres tú."
      >
        <Input
          id="pin-quitar-2fa"
          name="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          required
        />
      </Campo>
      <Mensaje estado={estado} />
      <div>
        <Button type="submit" variant="destructive" disabled={enviando}>
          Quitar 2FA
        </Button>
      </div>
    </form>
  );
}
