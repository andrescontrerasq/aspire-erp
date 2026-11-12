import { listarLocalesAsignables, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearUsuario } from "../acciones";
import { FormularioUsuario } from "../formulario-usuario";

export const metadata: Metadata = { title: "Nuevo usuario" };

export default async function PaginaNuevoUsuario() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "usuarios.gestionar")) return <SinPermiso />;
  const locales = await listarLocalesAsignables(actor);

  return (
    <div className="space-y-6">
      <Link href="/usuarios" className="text-sm text-aspire-indigo hover:underline">
        ← Usuarios
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo usuario</h1>
      <Tarjeta>
        <FormularioUsuario accion={accionCrearUsuario} locales={locales} nuevo />
      </Tarjeta>
    </div>
  );
}
