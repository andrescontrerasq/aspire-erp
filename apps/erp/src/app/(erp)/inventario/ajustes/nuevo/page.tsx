import { almacenesParaAjustar, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { nombreAlmacen } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { FormularioAjuste } from "./formulario";

export const metadata: Metadata = { title: "Nuevo ajuste" };

export default async function PaginaNuevoAjuste() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "inventario.ajustar")) return <SinPermiso />;
  const almacenes = await almacenesParaAjustar(actor);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/inventario/ajustes" className="hover:underline">
            Ajustes
          </Link>{" "}
          / Nuevo
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo ajuste</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Mermas, productos dañados, robos y otras correcciones. Los conteos se hacen con una toma
          de inventario.
        </p>
      </div>
      <FormularioAjuste
        almacenes={almacenes.map((a) => ({ id: a.id, nombre: nombreAlmacen(a) }))}
      />
    </div>
  );
}
