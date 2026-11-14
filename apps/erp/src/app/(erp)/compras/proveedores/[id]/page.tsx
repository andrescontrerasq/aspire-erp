import { esErrorDeNegocio, obtenerProveedor, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionEditarProveedor, accionEstadoProveedor } from "../acciones";
import { CamposProveedor } from "../campos-proveedor";

export const metadata: Metadata = { title: "Proveedor" };

export default async function PaginaProveedor({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "proveedores.gestionar")) return <SinPermiso />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const proveedor = await obtenerProveedor(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "PROVEEDOR_NO_EXISTE") notFound();
    throw error;
  });
  const creado = (await searchParams).creado === "1";

  return (
    <div className="space-y-6">
      <Link href="/compras/proveedores" className="text-sm text-aspire-indigo hover:underline">
        ← Proveedores
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {proveedor.razonSocial}{" "}
        <span className="text-base font-semibold text-muted-foreground">RUC {proveedor.ruc}</span>
        {!proveedor.activo && (
          <span className="ml-3 align-middle text-sm font-semibold text-destructive">Inactivo</span>
        )}
      </h1>
      {creado && <Mensaje estado={{ ok: "Proveedor creado." }} />}

      <Tarjeta titulo="Datos">
        <FormularioAccion
          accion={accionEditarProveedor.bind(null, proveedor.id)}
          boton="Guardar cambios"
        >
          <CamposProveedor proveedor={proveedor} />
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="Estado">
        <p className="mb-4 max-w-xl text-sm text-muted-foreground">
          {proveedor.activo
            ? "Un proveedor inactivo no admite órdenes de compra nuevas. Sus órdenes, recepciones y facturas anteriores no cambian."
            : "Reactivarlo permite volver a hacerle órdenes de compra."}
        </p>
        <BotonAccion
          accion={accionEstadoProveedor.bind(null, proveedor.id, !proveedor.activo)}
          variante={proveedor.activo ? "destructive" : "default"}
        >
          {proveedor.activo ? "Desactivar proveedor" : "Reactivar proveedor"}
        </BotonAccion>
      </Tarjeta>
    </div>
  );
}
