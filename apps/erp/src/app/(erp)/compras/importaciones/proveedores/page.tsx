import { listarProveedoresExterior, puedeEnAlgunLocal } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Mensaje } from "@/componentes/mensaje";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Proveedores del exterior" };

export default async function PaginaProveedoresExterior({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "importaciones.gestionar")) return <SinPermiso />;
  const proveedores = await listarProveedoresExterior(actor);
  const consulta = await searchParams;

  return (
    <div className="space-y-6">
      <Link href="/compras/importaciones" className="text-sm text-aspire-indigo hover:underline">
        ← Importaciones
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Proveedores del exterior
        </h1>
        <Link href="/compras/importaciones/proveedores/nuevo" className={variantesBoton()}>
          Nuevo proveedor
        </Link>
      </div>
      {consulta.creado === "1" && <Mensaje estado={{ ok: "Proveedor del exterior registrado." }} />}
      <p className="max-w-2xl text-sm text-muted-foreground">
        Fábricas y mayoristas del exterior: no tienen RUC, se identifican por su país y, si lo
        tienen, su identificador fiscal. Los proveedores locales están en «Proveedores».
      </p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">País</th>
              <th className="px-4 py-3 font-semibold">Identificador fiscal</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {proveedores.map((p) => (
              <tr
                key={p.id}
                className="border-b last:border-0"
                data-testid={`proveedor-exterior-${p.razonSocial}`}
              >
                <td className="px-4 py-3 font-medium">{p.razonSocial}</td>
                <td className="px-4 py-3">{p.pais}</td>
                <td className="px-4 py-3">{p.identificadorFiscal ?? "—"}</td>
                <td className="px-4 py-3">{p.activo ? "Activo" : "Desactivado"}</td>
              </tr>
            ))}
            {proveedores.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                  Aún no hay proveedores del exterior.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
