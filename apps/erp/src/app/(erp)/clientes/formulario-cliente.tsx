"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useActionState } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import type { ResultadoAccion } from "@/servidor/acciones";

const TIPOS = ["1", "6", "4", "7"] as const;

export interface ValoresCliente {
  tipoDocumento: string;
  numeroDocumento: string;
  nombre: string;
  direccion: string | null;
  telefono: string | null;
  email: string | null;
}

/**
 * Alta y edición de la ficha. En el alta se piden también los consentimientos (marketing y
 * fecha de nacimiento: solo si el cliente lo acepta). En la edición el documento solo lo toca
 * el admin (`editaDocumento`); el servidor lo vuelve a exigir.
 */
export function FormularioCliente({
  accion,
  valores,
  nuevo,
  editaDocumento,
}: {
  accion: (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;
  valores?: ValoresCliente;
  nuevo: boolean;
  editaDocumento: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(accion, {});
  // Tras un error o un aviso se muestran de nuevo los datos enviados.
  const enviados = estado.valores;
  const t = (campo: keyof ValoresCliente, vacio = "") =>
    enviados ? ((enviados[campo] as string | null | undefined) ?? "") : (valores?.[campo] ?? vacio);
  const avisos = (enviados?.avisos as string[] | undefined) ?? [];

  return (
    <form action={enviar} className="grid max-w-xl gap-5" noValidate>
      {nuevo || editaDocumento ? (
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Campo id="tipoDocumento" etiqueta="Documento">
            <Selector
              id="tipoDocumento"
              name="tipoDocumento"
              defaultValue={t("tipoDocumento", "1")}
            >
              {TIPOS.map((x) => (
                <option key={x} value={x}>
                  {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[x]}
                </option>
              ))}
            </Selector>
          </Campo>
          <Campo
            id="numeroDocumento"
            etiqueta="Número"
            ayuda={
              nuevo
                ? undefined
                : "Si el cliente ya tiene ventas o pedidos, el documento no se puede cambiar."
            }
          >
            <Input
              id="numeroDocumento"
              name="numeroDocumento"
              defaultValue={t("numeroDocumento")}
              autoComplete="off"
              required
            />
          </Campo>
        </div>
      ) : (
        <p className="text-sm">
          {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[(valores?.tipoDocumento ?? "1") as "1"]}{" "}
          <span className="font-semibold">{valores?.numeroDocumento}</span>
          <span className="block text-xs text-muted-foreground">
            Solo el administrador corrige el documento.
          </span>
        </p>
      )}

      <Campo id="nombre" etiqueta="Nombre o razón social">
        <Input id="nombre" name="nombre" defaultValue={t("nombre")} required />
      </Campo>
      <Campo id="direccion" etiqueta="Dirección" ayuda="Con RUC es obligatoria: va en la factura.">
        <Input id="direccion" name="direccion" defaultValue={t("direccion")} />
      </Campo>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="telefono" etiqueta="Teléfono (opcional)">
          <Input id="telefono" name="telefono" type="tel" defaultValue={t("telefono")} />
        </Campo>
        <Campo id="email" etiqueta="Correo (opcional)">
          <Input id="email" name="email" type="email" defaultValue={t("email")} />
        </Campo>
      </div>

      {nuevo && (
        <fieldset className="space-y-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-semibold">Solo si el cliente lo acepta</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="aceptaMarketing"
              defaultChecked={enviados?.aceptaMarketing === "on"}
              className="mt-0.5 size-4 accent-aspire-azul"
            />
            El cliente acepta recibir promociones y novedades.
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="consienteFechaNacimiento"
              defaultChecked={enviados?.consienteFechaNacimiento === "on"}
              className="mt-0.5 size-4 accent-aspire-azul"
            />
            El cliente acepta que guardemos su fecha de nacimiento.
          </label>
          <Campo id="fechaNacimiento" etiqueta="Fecha de nacimiento">
            <Input
              id="fechaNacimiento"
              name="fechaNacimiento"
              type="date"
              defaultValue={t("fechaNacimiento" as keyof ValoresCliente)}
            />
          </Campo>
        </fieldset>
      )}

      {avisos.length > 0 && (
        <div
          role="status"
          data-testid="aviso-duplicado"
          className="space-y-2 rounded-md border border-aspire-indigo bg-aspire-lavanda p-3 text-sm"
        >
          <p className="font-semibold">Puede que este cliente ya esté registrado:</p>
          <ul className="list-disc pl-5">
            {avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p>Si es otra persona, guarda de todos modos.</p>
        </div>
      )}

      <Mensaje estado={estado} />
      <div className="flex flex-wrap gap-3">
        {avisos.length > 0 ? (
          <>
            <Button type="submit" name="confirmarDuplicados" value="1" disabled={enviando}>
              Guardar de todos modos
            </Button>
          </>
        ) : (
          <Button type="submit" disabled={enviando}>
            {enviando ? "Guardando…" : nuevo ? "Crear cliente" : "Guardar cambios"}
          </Button>
        )}
      </div>
    </form>
  );
}
