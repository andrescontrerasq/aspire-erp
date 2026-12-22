"use client";

import { Input } from "@aspire/ui/input";
import { Campo, Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { accionRecibirCaso } from "../acciones";

export function FormularioRecibir({
  ventaLineaId,
  serie,
  maximo,
  tiendas,
  tiendaInicial,
  conExcepcion,
}: {
  ventaLineaId: string;
  serie: string | null;
  maximo: number;
  tiendas: { id: string; nombre: string }[];
  tiendaInicial: string;
  conExcepcion: boolean;
}) {
  return (
    <FormularioAccion
      accion={accionRecibirCaso}
      boton="Recibir y abrir el caso"
      className="grid max-w-xl gap-4"
    >
      <input type="hidden" name="ventaLineaId" value={ventaLineaId} />
      {serie && <input type="hidden" name="serie" value={serie} />}
      <Campo id="rg-tienda" etiqueta="Tienda que recibe">
        <Selector id="rg-tienda" name="localId" defaultValue={tiendaInicial}>
          {tiendaInicial === "" && <option value="">Elige la tienda</option>}
          {tiendas.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nombre}
            </option>
          ))}
        </Selector>
      </Campo>
      {!serie && (
        <Campo
          id="rg-cantidad"
          etiqueta="Unidades que trae"
          ayuda={`Se vendieron ${String(maximo)}.`}
        >
          <Input
            id="rg-cantidad"
            name="cantidad"
            type="number"
            min={1}
            max={maximo}
            defaultValue={1}
          />
        </Campo>
      )}
      {serie && <input type="hidden" name="cantidad" value="1" />}
      <Campo
        id="rg-falla"
        etiqueta="Falla"
        ayuda="Descríbela sin datos personales: no escribas contraseñas ni el PIN del equipo."
      >
        <textarea
          id="rg-falla"
          name="falla"
          rows={3}
          maxLength={500}
          className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
      </Campo>
      <Campo
        id="rg-accesorios"
        etiqueta="Accesorios y estado con que llega"
        ayuda="Caja, cargador, rayones…"
      >
        <Input id="rg-accesorios" name="accesorios" maxLength={500} />
      </Campo>
      <Campo
        id="rg-telefono"
        etiqueta="Teléfono de contacto"
        ayuda="Para avisarle cuando su producto esté listo."
      >
        <Input id="rg-telefono" name="telefono" inputMode="tel" maxLength={20} autoComplete="off" />
      </Campo>
      <fieldset className="space-y-3 rounded-md border p-3">
        <legend className="px-1 text-sm font-semibold">Solo si la venta fue sin cliente</legend>
        <Campo id="rg-nombre" etiqueta="Nombre del cliente">
          <Input id="rg-nombre" name="contactoNombre" maxLength={120} autoComplete="off" />
        </Campo>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="consentimiento" className="mt-0.5 size-4" />
          <span>
            El cliente acepta que usemos su nombre y teléfono{" "}
            <strong>solo para avisarle de su garantía</strong>.
          </span>
        </label>
      </fieldset>
      {conExcepcion && (
        <Campo
          id="rg-excepcion"
          etiqueta="Motivo de la excepción (admin)"
          ayuda="Queda auditado y Análisis lo separa."
        >
          <Input id="rg-excepcion" name="excepcionMotivo" maxLength={300} />
        </Campo>
      )}
    </FormularioAccion>
  );
}
