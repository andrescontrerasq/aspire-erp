"use client";

import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface ItemMenu {
  href: string;
  etiqueta: string;
}

export function Menu({ items }: { items: ItemMenu[] }) {
  const ruta = usePathname();
  return (
    <nav aria-label="Menú principal" className="flex flex-col gap-1 text-sm">
      {items.map((item) => {
        const activo = item.href === "/" ? ruta === "/" : ruta.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={activo ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-2 font-medium transition-colors hover:bg-secondary",
              activo && "bg-secondary font-semibold text-aspire-azul",
            )}
          >
            {item.etiqueta}
          </Link>
        );
      })}
    </nav>
  );
}
