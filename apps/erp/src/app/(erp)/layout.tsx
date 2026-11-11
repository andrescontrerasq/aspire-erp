import { Button } from "@aspire/ui/button";
import { Logo } from "@aspire/ui/logo";
import type { ReactNode } from "react";
import { requerirSesion } from "@/servidor/sesion";
import { cerrarSesion } from "../acciones-sesion";

const NOMBRE_ROL = {
  admin: "Admin",
  operaciones: "Operaciones",
  encargada: "Encargada",
  vendedora: "Vendedora",
  contador: "Contador",
} as const;

// Estructura mínima; el menú según permisos llega con las pantallas (entrega D).
export default async function LayoutErp({ children }: { children: ReactNode }) {
  const { actor } = await requerirSesion();

  return (
    <div className="min-h-dvh bg-secondary">
      <header className="flex items-center justify-between border-b bg-card px-6 py-3">
        <Logo className="h-8" />
        <div className="flex items-center gap-4 text-sm">
          <span data-testid="usuario-actual">
            <span className="font-semibold">{actor.nombre}</span>{" "}
            <span className="text-muted-foreground">· {NOMBRE_ROL[actor.rol]}</span>
          </span>
          <form action={cerrarSesion}>
            <Button type="submit" variant="outline" size="sm">
              Cerrar sesión
            </Button>
          </form>
        </div>
      </header>
      {children}
    </div>
  );
}
