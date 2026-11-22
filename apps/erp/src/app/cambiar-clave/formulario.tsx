"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Label } from "@aspire/ui/label";
import { useActionState } from "react";
import { cambiarClave, type EstadoCambioClave } from "./acciones";

export function FormularioCambioClave({ desde }: { desde: string }) {
  const [estado, accion, enviando] = useActionState<EstadoCambioClave, FormData>(cambiarClave, {});

  return (
    <form action={accion} className="mt-6 space-y-5" noValidate>
      <input type="hidden" name="desde" value={desde} />
      <div className="space-y-2">
        <Label htmlFor="actual">Contraseña actual</Label>
        <Input id="actual" name="actual" type="password" autoComplete="current-password" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="nueva">Contraseña nueva</Label>
        <Input id="nueva" name="nueva" type="password" autoComplete="new-password" required />
        <p className="text-xs text-muted-foreground">Al menos 10 caracteres.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirmacion">Repite la contraseña nueva</Label>
        <Input
          id="confirmacion"
          name="confirmacion"
          type="password"
          autoComplete="new-password"
          required
        />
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
        {enviando ? "Guardando…" : "Cambiar contraseña"}
      </Button>
    </form>
  );
}
