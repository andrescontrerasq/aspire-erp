import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearCliente } from "../acciones";
import { FormularioCliente } from "../formulario-cliente";

export const metadata: Metadata = { title: "Nuevo cliente" };

export default async function PaginaNuevoCliente() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "clientes.editar")) return <SinPermiso />;

  return (
    <div className="space-y-6">
      <Link href="/clientes" className="text-sm text-aspire-indigo hover:underline">
        ← Clientes
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo cliente</h1>
      <Tarjeta>
        <FormularioCliente accion={accionCrearCliente} nuevo editaDocumento />
      </Tarjeta>
    </div>
  );
}
