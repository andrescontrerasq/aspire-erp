import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearCupon } from "../acciones";
import { CUPON_VACIO, FormularioCupon } from "../formulario-cupon";
import { opcionesDeAlcance } from "../opciones";

export const metadata: Metadata = { title: "Nuevo cupón" };

export default async function PaginaNuevoCupon() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "cupones.gestionar")) return <SinPermiso />;
  const { categorias, marcas } = await opcionesDeAlcance(actor);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/ventas/cupones" className="text-sm text-aspire-indigo hover:underline">
        ← Cupones
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo cupón</h1>
      <Tarjeta>
        <FormularioCupon
          accion={accionCrearCupon}
          inicial={CUPON_VACIO}
          categorias={categorias}
          marcas={marcas}
          boton="Crear cupón"
        />
      </Tarjeta>
    </div>
  );
}
