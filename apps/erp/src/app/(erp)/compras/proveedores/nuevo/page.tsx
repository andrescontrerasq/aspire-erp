import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearProveedor } from "../acciones";
import { CamposProveedor } from "../campos-proveedor";

export const metadata: Metadata = { title: "Nuevo proveedor" };

export default async function PaginaNuevoProveedor() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "proveedores.gestionar")) return <SinPermiso />;

  return (
    <div className="space-y-6">
      <Link href="/compras/proveedores" className="text-sm text-aspire-indigo hover:underline">
        ← Proveedores
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo proveedor</h1>
      <Tarjeta>
        <FormularioAccion accion={accionCrearProveedor} boton="Crear proveedor">
          <CamposProveedor />
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
