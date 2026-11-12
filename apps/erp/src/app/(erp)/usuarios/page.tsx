import { ROLES, listarUsuarios, puedeEnAlgunLocal } from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { NOMBRE_ROL, formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Usuarios" };

const esquemaFiltros = z.object({
  rol: z.enum(ROLES).optional().catch(undefined),
  estado: z.enum(["activos", "inactivos"]).optional().catch(undefined),
});

export default async function PaginaUsuarios({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "usuarios.ver")) return <SinPermiso />;

  const filtros = esquemaFiltros.parse(await searchParams);
  const usuarios = await listarUsuarios(actor, filtros);
  const gestiona = puedeEnAlgunLocal(actor, "usuarios.gestionar");
  const ahora = new Date();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Usuarios</h1>
        {gestiona && (
          <Link href="/usuarios/nuevo" className={variantesBoton()}>
            Nuevo usuario
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Rol</span>
          <Selector name="rol" defaultValue={filtros.rol ?? ""} className="w-44">
            <option value="">Todos</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {NOMBRE_ROL[r]}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-44">
            <option value="">Todos</option>
            <option value="activos">Activos</option>
            <option value="inactivos">Inactivos</option>
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 font-semibold">Usuario</th>
              <th className="px-4 py-3 font-semibold">Rol</th>
              <th className="px-4 py-3 font-semibold">Locales</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {usuarios.map((u) => {
              const bloqueado = u.bloqueadoHasta !== null && u.bloqueadoHasta > ahora;
              return (
                <tr key={u.id} className="border-b last:border-0" data-testid={`fila-${u.usuario}`}>
                  <td className="px-4 py-3 font-medium">
                    {gestiona ? (
                      <Link
                        href={`/usuarios/${u.id}`}
                        className="text-aspire-indigo hover:underline"
                      >
                        {u.nombre}
                      </Link>
                    ) : (
                      u.nombre
                    )}
                  </td>
                  <td className="px-4 py-3">{u.usuario}</td>
                  <td className="px-4 py-3">{NOMBRE_ROL[u.rol]}</td>
                  <td className="px-4 py-3">
                    {u.locales.length ? u.locales.map((l) => l.codigo).join(", ") : "Todos"}
                  </td>
                  <td className="px-4 py-3">
                    {!u.activo
                      ? "Inactivo"
                      : bloqueado
                        ? "Bloqueado"
                        : u.vigenteHasta
                          ? `Hasta ${formatoFecha(u.vigenteHasta)}`
                          : "Activo"}
                  </td>
                </tr>
              );
            })}
            {usuarios.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  No hay usuarios con esos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
