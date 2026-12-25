import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionEmitirGuia } from "../acciones";
import { CamposTraslado } from "../campos-traslado";
import { EncabezadoGuia, leerFormulario } from "../pagina-formulario";

export const metadata: Metadata = { title: "Emitir guía de remisión" };

export default async function PaginaEmitirGuia({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "guias.emitir")) return <SinPermiso />;
  const datos = await leerFormulario(actor, (await params).id);
  if (!datos) return <SinPermiso />;
  return (
    <div className="max-w-4xl space-y-6">
      <EncabezadoGuia actor={actor} datos={datos} titulo="Emitir guía de remisión">
        Las líneas salen de la transferencia. Al emitir, sus unidades quedan apartadas y la
        transferencia ya no se puede anular ni cambiar mientras la guía siga vigente.
      </EncabezadoGuia>
      <FormularioAccion
        accion={accionEmitirGuia.bind(null, datos.transferenciaId)}
        boton="Emitir guía"
        confirmar="¿Emitir la guía? Se envía a SUNAT y, una vez aceptada, solo se anula con clave SOL."
        className="space-y-6"
      >
        <CamposTraslado datos={datos} />
      </FormularioAccion>
    </div>
  );
}
