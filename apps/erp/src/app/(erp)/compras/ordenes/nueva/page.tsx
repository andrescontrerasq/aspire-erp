import { puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearOrden } from "../acciones";
import { CamposOrden } from "../campos-orden";
import { opcionesOrden } from "../datos-formulario";

export const metadata: Metadata = { title: "Nueva orden de compra" };

export default async function PaginaNuevaOrden() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) return <SinPermiso />;
  const { proveedores, almacenes } = await opcionesOrden(actor);

  return (
    <div className="space-y-6">
      <Link href="/compras/ordenes" className="text-sm text-aspire-indigo hover:underline">
        ← Órdenes de compra
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Nueva orden de compra</h1>
      <Tarjeta>
        <p className="mb-5 max-w-3xl text-sm text-muted-foreground">
          Se guarda como borrador. Cuando esté lista, la envías a liberación: según su total la
          liberan una, dos o tres personas, y recién entonces queda emitida para enviarla al
          proveedor.
        </p>
        <FormularioAccion
          accion={accionCrearOrden}
          boton="Guardar borrador"
          className="grid grid-cols-1 gap-4"
        >
          <CamposOrden
            proveedores={proveedores}
            almacenes={almacenes}
            cabecera={{
              proveedorId: "",
              almacenDestinoId: almacenes[0]?.id ?? "",
              fecha: hoyLima(),
              conCreditoFiscal: true,
              observacion: "",
            }}
            lineasIniciales={[]}
          />
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
