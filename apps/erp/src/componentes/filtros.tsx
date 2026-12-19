"use client";

import { cn } from "@aspire/ui/utils";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

// Parámetros de la URL que no son filtros: no cuentan como «activos».
const NO_SON_FILTROS = new Set(["pagina", "orden", "dir"]);

/**
 * Formulario GET de filtros de una lista. En el celular se pliega tras un botón «Filtros» que
 * dice cuántos hay puestos, para que la lista se vea sin bajar (revisión de diseño D5,
 * 2026-12-19). En escritorio se ve siempre, igual que antes.
 */
export function Filtros({ children, className }: { children: ReactNode; className?: string }) {
  const parametros = useSearchParams();
  const activos = [...parametros.entries()].filter(
    ([clave, valor]) => !NO_SON_FILTROS.has(clave) && valor.trim() !== "",
  ).length;
  const [abierto, setAbierto] = useState(false);
  return (
    <div className="space-y-3">
      <button
        type="button"
        aria-expanded={abierto}
        aria-controls="filtros-lista"
        onClick={() => {
          setAbierto((a) => !a);
        }}
        className="flex min-h-11 w-full items-center justify-between rounded-lg border bg-card px-4 text-sm font-semibold md:hidden"
      >
        <span>
          Filtros
          {activos > 0 && (
            <span className="ml-2 rounded-full bg-aspire-azul px-2 py-0.5 text-xs text-white">
              {activos}
            </span>
          )}
        </span>
        <span aria-hidden>{abierto ? "▲" : "▼"}</span>
      </button>
      <form
        id="filtros-lista"
        aria-label="Filtros"
        className={cn(
          "flex flex-wrap items-end gap-3",
          "max-md:flex-col max-md:items-stretch max-md:[&_input]:w-full max-md:[&_select]:w-full",
          !abierto && "max-md:hidden",
          className,
        )}
      >
        {children}
      </form>
    </div>
  );
}
