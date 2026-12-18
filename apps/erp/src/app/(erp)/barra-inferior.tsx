"use client";

import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ItemMenu } from "./menu";

/**
 * Accesos fijos abajo en el celular para quien trabaja todo el día con él (vendedora y ventas
 * online; revisión de diseño 2026-12-18, hallazgo 2). En escritorio no se muestra.
 */
export function BarraInferior({ accesos }: { accesos: ItemMenu[] }) {
  const ruta = usePathname();
  if (accesos.length === 0) return null;
  return (
    <nav
      aria-label="Accesos rápidos"
      className="fixed inset-x-0 bottom-0 z-30 grid border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      style={{ gridTemplateColumns: `repeat(${accesos.length}, minmax(0, 1fr))` }}
    >
      {accesos.map((a) => {
        const activo = a.href === "/" ? ruta === "/" : ruta.startsWith(a.href);
        return (
          <Link
            key={a.href}
            href={a.href}
            aria-current={activo ? "page" : undefined}
            className={cn(
              "px-1 py-3 text-center text-xs font-semibold text-muted-foreground",
              activo && "bg-secondary text-aspire-azul",
            )}
          >
            {a.etiqueta}
          </Link>
        );
      })}
    </nav>
  );
}
