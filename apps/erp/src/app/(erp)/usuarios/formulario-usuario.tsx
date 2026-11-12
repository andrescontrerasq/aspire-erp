"use client";

import { ROLES, ROLES_CON_LOCAL, type Rol } from "@aspire/core/cliente";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useActionState, useState } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { NOMBRE_ROL } from "@/componentes/nombres";
import type { ResultadoAccion } from "@/servidor/acciones";

export interface LocalOpcion {
  id: string;
  codigo: string;
  nombre: string;
}

export interface ValoresUsuario {
  nombre: string;
  usuario: string;
  email: string | null;
  rol: Rol;
  locales: string[];
  vigenteHasta: string | null;
}

export function FormularioUsuario({
  accion,
  locales,
  valores,
  nuevo,
}: {
  accion: (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;
  locales: LocalOpcion[];
  valores?: ValoresUsuario;
  nuevo: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(accion, {});
  // Tras un error se muestran de nuevo los datos enviados (salvo la contraseña).
  const enviados = estado.valores;
  const texto = (campo: string, inicial: string | null | undefined) =>
    enviados ? ((enviados[campo] as string | null | undefined) ?? "") : (inicial ?? "");
  const v = {
    nombre: texto("nombre", valores?.nombre),
    usuario: texto("usuario", valores?.usuario),
    email: texto("email", valores?.email),
    vigenteHasta: texto("vigenteHasta", valores?.vigenteHasta),
    locales: (enviados?.locales as string[] | undefined) ?? valores?.locales ?? [],
  };
  const [rol, setRol] = useState<Rol>(valores?.rol ?? "vendedora");
  const conLocal = ROLES_CON_LOCAL.includes(rol);

  return (
    <form action={enviar} className="grid max-w-xl gap-5" noValidate>
      <Campo id="nombre" etiqueta="Nombre completo">
        <Input id="nombre" name="nombre" defaultValue={v.nombre} required />
      </Campo>

      {nuevo ? (
        <Campo
          id="usuario"
          etiqueta="Usuario"
          ayuda="Con este nombre entra al ERP. Minúsculas, números, punto o guion bajo."
        >
          <Input
            id="usuario"
            name="usuario"
            defaultValue={v.usuario}
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </Campo>
      ) : (
        <p className="text-sm">
          Usuario: <span className="font-semibold">{valores?.usuario}</span>
        </p>
      )}

      <Campo id="email" etiqueta="Correo (opcional)" ayuda="También sirve para entrar.">
        <Input id="email" name="email" type="email" defaultValue={v.email} />
      </Campo>

      <Campo id="rol" etiqueta="Rol">
        <Selector id="rol" name="rol" value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {NOMBRE_ROL[r]}
            </option>
          ))}
        </Selector>
      </Campo>

      {conLocal ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Locales donde trabaja</legend>
          {locales.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="locales"
                value={l.id}
                defaultChecked={v.locales.includes(l.id)}
                className="size-4 accent-aspire-azul"
              />
              {l.nombre} <span className="text-muted-foreground">({l.codigo})</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">Este rol ve todos los locales.</p>
      )}

      <Campo
        id="vigenteHasta"
        etiqueta="Acceso hasta (opcional)"
        ayuda="Para temporales: después de esta fecha no puede entrar."
      >
        <Input id="vigenteHasta" name="vigenteHasta" type="date" defaultValue={v.vigenteHasta} />
      </Campo>

      {nuevo && (
        <Campo
          id="claveInicial"
          etiqueta="Contraseña inicial"
          ayuda="Al menos 10 caracteres. Deberá cambiarla en su primer ingreso."
        >
          <Input
            id="claveInicial"
            name="claveInicial"
            type="password"
            autoComplete="new-password"
            required
          />
        </Campo>
      )}

      <Mensaje estado={estado} />
      <div>
        <Button type="submit" disabled={enviando}>
          {enviando ? "Guardando…" : nuevo ? "Crear usuario" : "Guardar cambios"}
        </Button>
      </div>
    </form>
  );
}
