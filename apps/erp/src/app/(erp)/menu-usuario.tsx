"use client";

import { Button } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Lo de cada persona, fuera de los módulos: su cuenta, su asistencia y su comisión. */
export const MI_ESPACIO = [
  { href: "/mi-cuenta", etiqueta: "Mi cuenta" },
  { href: "/personal/mi-asistencia", etiqueta: "Mi asistencia" },
  { href: "/personal/mi-comision", etiqueta: "Mi comisión" },
] as const;

/** Enlaces de «Mi espacio» y el botón para salir; los comparten el menú del nombre y el del celular. */
export function EnlacesMiEspacio({
  cerrarSesion,
  alNavegar,
}: {
  cerrarSesion: () => Promise<void>;
  alNavegar?: () => void;
}) {
  const ruta = usePathname();
  return (
    <div className="flex flex-col gap-1 text-sm">
      {MI_ESPACIO.map((e) => (
        <Link
          key={e.href}
          href={e.href}
          onClick={alNavegar}
          aria-current={ruta.startsWith(e.href) ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-2 font-medium hover:bg-secondary",
            ruta.startsWith(e.href) && "bg-secondary font-semibold text-aspire-azul",
          )}
        >
          {e.etiqueta}
        </Link>
      ))}
      <form action={cerrarSesion} className="mt-1 border-t pt-2">
        <Button type="submit" variant="outline" size="sm" className="w-full">
          Cerrar sesión
        </Button>
      </form>
    </div>
  );
}

/**
 * El nombre en el encabezado abre «Mi espacio» (revisión de diseño 2026-12-18, hallazgo 1).
 * Se cierra al navegar, al hacer clic fuera o con Escape.
 */
export function MenuUsuario({
  nombre,
  rol,
  cerrarSesion,
}: {
  nombre: string;
  rol: string;
  cerrarSesion: () => Promise<void>;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const ruta = usePathname();
  useEffect(() => {
    ref.current?.removeAttribute("open");
  }, [ruta]);
  useEffect(() => {
    const cerrar = (e: Event) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node)) {
        d.removeAttribute("open");
      }
    };
    document.addEventListener("click", cerrar);
    document.addEventListener("keydown", cerrar);
    return () => {
      document.removeEventListener("click", cerrar);
      document.removeEventListener("keydown", cerrar);
    };
  }, []);
  return (
    <details ref={ref} className="relative">
      <summary
        className="flex cursor-pointer list-none items-center gap-1 rounded-md px-2 py-1 hover:bg-secondary [&::-webkit-details-marker]:hidden"
        data-testid="usuario-actual"
      >
        <span className="max-w-32 truncate font-semibold sm:max-w-none">{nombre}</span>
        <span className="hidden text-muted-foreground sm:inline"> · {rol}</span>
        <span aria-hidden className="text-muted-foreground">
          ▾
        </span>
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-56 rounded-lg border bg-card p-2 shadow-lg">
        <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Mi espacio
        </p>
        <EnlacesMiEspacio cerrarSesion={cerrarSesion} />
      </div>
    </details>
  );
}
