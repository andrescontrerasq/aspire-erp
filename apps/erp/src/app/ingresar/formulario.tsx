"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Label } from "@aspire/ui/label";
import { useActionState } from "react";
import { ingresar, type EstadoIngreso } from "./acciones";

export function FormularioIngreso({ desde }: { desde: string }) {
  const [estado, accion, enviando] = useActionState<EstadoIngreso, FormData>(ingresar, {});

  return (
    <form action={accion} className="mt-8 space-y-5" noValidate>
      <input type="hidden" name="desde" value={desde} />
      <div className="space-y-2">
        <Label htmlFor="identificador">Usuario o correo</Label>
        <Input
          id="identificador"
          name="identificador"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          autoFocus
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="clave">Contraseña</Label>
        <Input id="clave" name="clave" type="password" autoComplete="current-password" required />
      </div>
      {estado.error && (
        <p
          role="alert"
          data-testid="mensaje-error"
          className="text-sm font-semibold text-destructive"
        >
          {estado.error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={enviando}>
        {enviando ? "Ingresando…" : "Ingresar"}
      </Button>
    </form>
  );
}
