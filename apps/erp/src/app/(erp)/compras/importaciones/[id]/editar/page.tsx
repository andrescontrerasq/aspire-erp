import { esErrorDeNegocio, obtenerImportacion, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionEditarImportacion } from "../../acciones";
import { CamposImportacion } from "../../campos-importacion";
import { lineasDeExpediente, opcionesImportacion } from "../../datos-formulario";

export const metadata: Metadata = { title: "Editar expediente de importación" };

export default async function PaginaEditarImportacion({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "importaciones.gestionar")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const e = await obtenerImportacion(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "IMPORTACION_NO_EXISTE") notFound();
    throw error;
  });
  if (e.estado !== "borrador") redirect(`/compras/importaciones/${e.id}`);
  const { proveedores, almacenes } = await opcionesImportacion(actor);

  return (
    <div className="space-y-6">
      <Link
        href={`/compras/importaciones/${e.id}`}
        className="text-sm text-aspire-indigo hover:underline"
      >
        ← Expediente {e.numero}
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Editar {e.numero}</h1>
      <Tarjeta>
        <FormularioAccion
          accion={accionEditarImportacion.bind(null, e.id)}
          boton="Guardar cambios"
          className="grid grid-cols-1 gap-4"
        >
          <CamposImportacion
            proveedores={proveedores}
            almacenes={almacenes}
            cabecera={{
              // El detalle trae el nombre del proveedor; la lista, su id.
              proveedorId:
                proveedores.find((p) => p.nombre.startsWith(`${e.proveedor} · `))?.id ?? "",
              moneda: e.moneda,
              incoterm: e.incoterm,
              almacenDestinoId: e.almacenDestinoId,
              fechaPedido: e.fechaPedido,
              fechaEmbarque: e.fechaEmbarque ?? "",
              fechaLlegada: e.fechaLlegada ?? "",
              observacion: e.observacion ?? "",
            }}
            lineasIniciales={lineasDeExpediente(e)}
          />
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
