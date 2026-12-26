import { puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearProveedorExterior } from "../../acciones";

export const metadata: Metadata = { title: "Nuevo proveedor del exterior" };

export default async function PaginaNuevoProveedorExterior() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "importaciones.gestionar")) return <SinPermiso />;

  return (
    <div className="space-y-6">
      <Link
        href="/compras/importaciones/proveedores"
        className="text-sm text-aspire-indigo hover:underline"
      >
        ← Proveedores del exterior
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        Nuevo proveedor del exterior
      </h1>
      <Tarjeta>
        <FormularioAccion accion={accionCrearProveedorExterior} boton="Crear proveedor">
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
            <Campo id="razonSocial" etiqueta="Razón social">
              <Input id="razonSocial" name="razonSocial" maxLength={200} />
            </Campo>
            <Campo id="pais" etiqueta="País" ayuda="Código de 2 letras: CN, US, PA…">
              <Input id="pais" name="pais" maxLength={2} autoCapitalize="characters" />
            </Campo>
          </div>
          <Campo
            id="identificadorFiscal"
            etiqueta="Identificador fiscal (opcional)"
            ayuda="El número de registro de la empresa en su país, si lo tienen."
          >
            <Input id="identificadorFiscal" name="identificadorFiscal" maxLength={40} />
          </Campo>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="contacto" etiqueta="Contacto (opcional)">
              <Input id="contacto" name="contacto" maxLength={120} />
            </Campo>
            <Campo id="telefono" etiqueta="Teléfono (opcional)">
              <Input id="telefono" name="telefono" type="tel" inputMode="tel" maxLength={30} />
            </Campo>
          </div>
          <Campo id="email" etiqueta="Correo (opcional)">
            <Input id="email" name="email" type="email" inputMode="email" maxLength={200} />
          </Campo>
          <Campo id="direccion" etiqueta="Dirección (opcional)">
            <Input id="direccion" name="direccion" maxLength={300} />
          </Campo>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
