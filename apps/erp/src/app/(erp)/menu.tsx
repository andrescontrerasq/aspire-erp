"use client";

import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface ItemMenu {
  href: string;
  etiqueta: string;
}

export interface GrupoMenu {
  id: string;
  titulo: string;
  items: ItemMenu[];
}

function esActivo(ruta: string, href: string) {
  return href === "/" ? ruta === "/" : ruta.startsWith(href);
}

function Enlace({ item, ruta }: { item: ItemMenu; ruta: string }) {
  const activo = esActivo(ruta, item.href);
  return (
    <Link
      href={item.href}
      aria-current={activo ? "page" : undefined}
      className={cn(
        "block rounded-md px-3 py-2 font-medium transition-colors hover:bg-secondary",
        activo && "bg-secondary font-semibold text-aspire-azul",
      )}
    >
      {item.etiqueta}
    </Link>
  );
}

// Los módulos se pliegan con `<details>`; arrancan abiertos y quien los pliega lo conserva
// mientras navega (el layout no se vuelve a montar). Un módulo sin pantallas permitidas no llega.
export function Menu({ inicio, grupos }: { inicio: ItemMenu | null; grupos: GrupoMenu[] }) {
  const ruta = usePathname();
  return (
    <nav aria-label="Menú principal" className="flex flex-col gap-2 text-sm">
      {inicio && <Enlace item={inicio} ruta={ruta} />}
      {grupos.map((grupo) => {
        const contieneActivo = grupo.items.some((i) => esActivo(ruta, i.href));
        return (
          <details key={grupo.id} open className="group" data-testid={`modulo-${grupo.id}`}>
            <summary
              className={cn(
                "flex cursor-pointer list-none items-center justify-between rounded-md px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:bg-secondary [&::-webkit-details-marker]:hidden",
                contieneActivo && "text-aspire-azul",
              )}
            >
              {grupo.titulo}
              <span aria-hidden className="transition-transform group-open:rotate-90">
                ›
              </span>
            </summary>
            <div className="mt-1 flex flex-col gap-1 border-l pl-2 ml-3">
              {grupo.items.map((item) => (
                <Enlace key={item.href} item={item} ruta={ruta} />
              ))}
            </div>
          </details>
        );
      })}
    </nav>
  );
}
