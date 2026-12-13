"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Label } from "@aspire/ui/label";
import Link from "next/link";
import { useActionState, useState } from "react";
import { verificarCodigo, type EstadoCodigo } from "./acciones";

export function FormularioCodigo({ desde }: { desde: string }) {
  const [estado, accion, enviando] = useActionState<EstadoCodigo, FormData>(verificarCodigo, {});
  const [tipo, setTipo] = useState<"app" | "respaldo">("app");
  const conApp = tipo === "app";

  return (
    <form action={accion} className="mt-8 space-y-5" noValidate>
      <input type="hidden" name="desde" value={desde} />
      <input type="hidden" name="tipo" value={tipo} />
      <div>
        <h2 className="font-display text-base font-bold text-aspire-indigo">
          {conApp ? "Código de tu app autenticadora" : "Código de respaldo"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {conApp
            ? "Abre la app en tu celular y escribe los 6 números que muestra para Aspire ERP."
            : "Escribe uno de los 10 códigos que guardaste al configurar. Cada uno sirve una sola vez."}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="codigo">{conApp ? "Código de 6 dígitos" : "Código de respaldo"}</Label>
        <Input
          key={tipo}
          id="codigo"
          name="codigo"
          required
          autoFocus
          autoComplete={conApp ? "one-time-code" : "off"}
          autoCapitalize="none"
          spellCheck={false}
          inputMode={conApp ? "numeric" : "text"}
          maxLength={conApp ? 7 : 11}
          placeholder={conApp ? "123456" : "xxxxx-xxxxx"}
          className="font-mono text-lg tracking-widest"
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
      {estado.vencido ? (
        <Link href="/ingresar" className={variantesBoton({ className: "w-full" })}>
          Volver a ingresar
        </Link>
      ) : (
        <Button type="submit" className="w-full" disabled={enviando}>
          {enviando ? "Verificando…" : "Verificar"}
        </Button>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button
          type="button"
          className="font-medium text-aspire-indigo hover:underline"
          onClick={() => setTipo(conApp ? "respaldo" : "app")}
        >
          {conApp ? "Usar un código de respaldo" : "Usar el código de la app"}
        </button>
        <Link href="/ingresar" className="text-muted-foreground hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
