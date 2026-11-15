import { esErrorDeNegocio, obtenerOrden, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionEditarOrden } from "../../acciones";
import { CamposOrden } from "../../campos-orden";
import { lineasDeOrden, opcionesOrden } from "../../datos-formulario";

export const metadata: Metadata = { title: "Editar orden de compra" };

export default async function PaginaEditarOrden({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const orden = await obtenerOrden(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "ORDEN_NO_EXISTE") notFound();
    throw error;
  });
  // Solo quien la creó edita, y solo en borrador (lo vuelve a verificar `core` al guardar).
  if (orden.estado !== "borrador" || orden.creadoPorId !== actor.id) {
    redirect(`/compras/ordenes/${orden.id}`);
  }
  const { proveedores, almacenes } = await opcionesOrden(actor);

  return (
    <div className="space-y-6">
      <Link
        href={`/compras/ordenes/${orden.id}`}
        className="text-sm text-aspire-indigo hover:underline"
      >
        ← Orden {orden.numero}
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        Editar orden {orden.numero}
      </h1>
      <Tarjeta>
        <FormularioAccion
          accion={accionEditarOrden.bind(null, orden.id)}
          boton="Guardar borrador"
          className="grid grid-cols-1 gap-4"
        >
          <CamposOrden
            proveedores={proveedores}
            almacenes={almacenes}
            cabecera={{
              proveedorId: orden.proveedorId,
              almacenDestinoId: orden.almacenDestinoId,
              fecha: orden.fecha,
              conCreditoFiscal: orden.conCreditoFiscal,
              observacion: orden.observacion ?? "",
            }}
            lineasIniciales={lineasDeOrden(orden)}
          />
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
