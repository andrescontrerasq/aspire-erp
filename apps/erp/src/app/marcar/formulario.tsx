"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Label } from "@aspire/ui/label";
import { useState, useTransition } from "react";
import { accionMarcar, type MarcaHecha } from "./acciones";

const horaLima = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  hour: "2-digit",
  minute: "2-digit",
});

type Modo = "usuario" | "documento";

export function FormularioMarca() {
  const [modo, setModo] = useState<Modo>("usuario");
  const [usuario, setUsuario] = useState("");
  const [clave, setClave] = useState("");
  const [pinNuevo, setPinNuevo] = useState("");
  const [previa, setPrevia] = useState<MarcaHecha | null>(null);
  const [hecha, setHecha] = useState<MarcaHecha | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();

  const datos = (confirmar: boolean) =>
    modo === "usuario"
      ? { usuario, clave, confirmar }
      : { numeroDocumento: usuario, pin: clave, pinNuevo: pinNuevo || null, confirmar };

  function limpiar() {
    setUsuario("");
    setClave("");
    setPinNuevo("");
    setPrevia(null);
  }

  function enviar(confirmar: boolean) {
    setError(null);
    iniciar(async () => {
      const r = await accionMarcar(datos(confirmar));
      if (!r.ok) {
        setError(r.error);
        if (!confirmar) setPrevia(null);
        return;
      }
      if (r.datos.guardada) {
        setHecha(r.datos);
        limpiar();
      } else setPrevia(r.datos);
    });
  }

  if (hecha) {
    return (
      <div className="mt-6 space-y-4" role="status" data-testid="marca-hecha">
        <p className="text-lg font-semibold text-aspire-azul">
          {hecha.tipo === "entrada" ? "Entrada" : "Salida"} marcada a las{" "}
          {horaLima.format(new Date(hecha.hora))}
        </p>
        <p className="text-sm text-muted-foreground">
          {hecha.nombres} · {hecha.local}
        </p>
        <Button className="w-full" onClick={() => setHecha(null)}>
          Marcar otra persona
        </Button>
      </div>
    );
  }

  return (
    <form
      className="mt-6 space-y-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        enviar(previa !== null);
      }}
    >
      <div className="flex gap-2 text-sm" role="radiogroup" aria-label="Cómo marco">
        {(
          [
            ["usuario", "Con mi usuario"],
            ["documento", "Con mi DNI y PIN"],
          ] as const
        ).map(([m, texto]) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={modo === m}
            onClick={() => {
              setModo(m);
              limpiar();
              setError(null);
            }}
            className={`rounded-full border px-3 py-1 ${modo === m ? "border-aspire-azul bg-aspire-azul text-white" : ""}`}
          >
            {texto}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        <Label htmlFor="marca-usuario">{modo === "usuario" ? "Usuario" : "DNI o carné"}</Label>
        <Input
          id="marca-usuario"
          value={usuario}
          onChange={(e) => {
            setUsuario(e.target.value);
            setPrevia(null);
          }}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="marca-clave">{modo === "usuario" ? "Contraseña" : "PIN"}</Label>
        <Input
          id="marca-clave"
          type="password"
          inputMode={modo === "usuario" ? undefined : "numeric"}
          value={clave}
          onChange={(e) => {
            setClave(e.target.value);
            setPrevia(null);
          }}
          autoComplete="off"
        />
      </div>
      {previa?.debeCambiarPin && (
        <div className="space-y-2">
          <Label htmlFor="marca-pin-nuevo">
            Es tu primera marca: elige un PIN nuevo de 6 dígitos
          </Label>
          <Input
            id="marca-pin-nuevo"
            type="password"
            inputMode="numeric"
            value={pinNuevo}
            onChange={(e) => setPinNuevo(e.target.value)}
            autoComplete="off"
          />
        </div>
      )}
      {previa && (
        <p className="rounded-md bg-secondary p-3 text-sm" data-testid="marca-previa">
          <span className="font-semibold">{previa.nombres}</span>:{" "}
          {previa.tipo === "entrada" ? "entrada" : "salida"} a las{" "}
          {horaLima.format(new Date(previa.hora))} en {previa.local}. ¿Confirmas?
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive"
          data-testid="marca-error"
        >
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={enviando || !usuario || !clave}>
        {enviando ? "Un momento…" : previa ? `Confirmar ${previa.tipo}` : "Continuar"}
      </Button>
    </form>
  );
}
