import { puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionRegistrarGuiaDeSunat } from "../acciones";
import { CamposTraslado } from "../campos-traslado";
import { EncabezadoGuia, leerFormulario } from "../pagina-formulario";

export const metadata: Metadata = { title: "Registrar guía hecha en SUNAT" };

export default async function PaginaRegistrarGuia({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "guias.registrar_sunat")) return <SinPermiso />;
  const datos = await leerFormulario(actor, (await params).id);
  if (!datos) return <SinPermiso />;
  return (
    <div className="max-w-4xl space-y-6">
      <EncabezadoGuia actor={actor} datos={datos} titulo="Registrar guía hecha en SUNAT">
        Para cuando la guía se emitió en el portal de SUNAT con clave SOL. Escribe los mismos datos
        que declaraste allá: el ERP no la envía, solo la registra.
      </EncabezadoGuia>
      <FormularioAccion
        accion={accionRegistrarGuiaDeSunat.bind(null, datos.transferenciaId)}
        boton="Registrar guía"
        className="space-y-6"
      >
        <Tarjeta titulo="La guía de SUNAT">
          <div className="grid gap-4 sm:grid-cols-3">
            <Campo id="serie" etiqueta="Serie" ayuda="Por ejemplo EG07.">
              <Input
                id="serie"
                name="serie"
                maxLength={4}
                autoCapitalize="characters"
                autoComplete="off"
              />
            </Campo>
            <Campo id="correlativo" etiqueta="Número">
              <Input id="correlativo" name="correlativo" inputMode="numeric" maxLength={8} />
            </Campo>
            <Campo id="fechaEmision" etiqueta="Fecha de emisión">
              <Input
                id="fechaEmision"
                name="fechaEmision"
                type="date"
                defaultValue={datos.hoy}
                max={datos.hoy}
              />
            </Campo>
          </div>
        </Tarjeta>
        <CamposTraslado datos={datos} />
        <label className="flex items-start gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            name="confirmaAceptada"
            value="1"
            className="mt-0.5 size-4 accent-aspire-azul"
          />
          Revisé en el portal que SUNAT muestra esta guía como aceptada.
        </label>
      </FormularioAccion>
    </div>
  );
}
