import { obtenerEmpresa, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarEmpresa } from "../acciones";

export const metadata: Metadata = { title: "Empresa" };

export default async function PaginaEmpresa() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;
  const empresa = await obtenerEmpresa(actor);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Empresa</h1>
      <Tarjeta>
        <p className="mb-5 max-w-xl text-sm text-muted-foreground">
          Estos datos salen en las boletas, facturas y guías. Revísalos con el contador antes de
          emitir.
        </p>
        <FormularioAccion accion={accionGuardarEmpresa} boton="Guardar">
          <Campo id="ruc" etiqueta="RUC">
            <Input
              id="ruc"
              name="ruc"
              inputMode="numeric"
              maxLength={11}
              defaultValue={empresa?.ruc}
            />
          </Campo>
          <Campo id="razonSocial" etiqueta="Razón social">
            <Input id="razonSocial" name="razonSocial" defaultValue={empresa?.razonSocial} />
          </Campo>
          <Campo id="nombreComercial" etiqueta="Nombre comercial (opcional)">
            <Input
              id="nombreComercial"
              name="nombreComercial"
              defaultValue={empresa?.nombreComercial ?? ""}
            />
          </Campo>
          <Campo id="direccionFiscal" etiqueta="Dirección fiscal">
            <Input
              id="direccionFiscal"
              name="direccionFiscal"
              defaultValue={empresa?.direccionFiscal}
            />
          </Campo>
          <Campo id="ubigeo" etiqueta="Ubigeo" ayuda="6 dígitos (INEI). Lima Cercado: 150101.">
            <Input
              id="ubigeo"
              name="ubigeo"
              inputMode="numeric"
              maxLength={6}
              defaultValue={empresa?.ubigeo}
            />
          </Campo>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
