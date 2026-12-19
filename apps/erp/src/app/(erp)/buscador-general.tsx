"use client";

import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { useId, useState } from "react";
import type { GrupoMenu } from "./menu";

const MAX_PAGINAS = 6;

/** Minúsculas y sin tildes, para que «credito» encuentre «crédito». */
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

/**
 * Buscador general (revisión de diseño D5, 2026-12-19). Mientras se escribe sugiere las
 * pantallas del menú de la persona («kardex», «turnos»…); con Enter busca productos, clientes y
 * comprobantes en /buscar. Solo sugiere lo que su menú ya le muestra: el permiso lo decide el
 * servidor al armar `grupos`.
 */
export function BuscadorGeneral({
  grupos,
  className,
  alNavegar,
}: {
  grupos: GrupoMenu[];
  className?: string;
  alNavegar?: () => void;
}) {
  const id = useId();
  const [texto, setTexto] = useState("");
  const [abierto, setAbierto] = useState(false);
  const q = normalizar(texto);
  const paginas =
    q.length < 2
      ? []
      : grupos
          .flatMap((g) => g.items.map((i) => ({ ...i, modulo: g.titulo })))
          .filter((i) => normalizar(i.etiqueta).includes(q) || normalizar(i.modulo).includes(q))
          .slice(0, MAX_PAGINAS);
  const mostrar = abierto && q.length >= 2;

  return (
    <form
      action="/buscar"
      role="search"
      className={cn("relative", className)}
      // No se cierra el menú del celular aquí: quitaría el formulario antes de que se envíe. Al
      // cambiar de página se cierra solo.
      onSubmit={() => {
        setAbierto(false);
      }}
    >
      <label htmlFor={`${id}-q`} className="sr-only">
        Búsqueda general
      </label>
      <Input
        id={`${id}-q`}
        name="q"
        type="search"
        value={texto}
        maxLength={80}
        autoComplete="off"
        placeholder="Buscar producto, cliente o pantalla"
        aria-controls={`${id}-lista`}
        aria-expanded={mostrar}
        onChange={(e) => {
          setTexto(e.currentTarget.value);
          setAbierto(true);
        }}
        onFocus={() => {
          setAbierto(true);
        }}
        onBlur={() => {
          setAbierto(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setAbierto(false);
        }}
      />
      {mostrar && (
        <div
          id={`${id}-lista`}
          // Sin esto, el campo pierde el foco y la lista se cierra antes de que llegue el clic.
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          className="absolute inset-x-0 top-full z-30 mt-1 rounded-lg border bg-card p-1 text-sm shadow-lg"
        >
          {paginas.length > 0 && (
            <>
              <p className="px-3 pt-2 pb-1 text-xs font-semibold uppercase text-muted-foreground">
                Ir a
              </p>
              <ul>
                {paginas.map((p) => (
                  <li key={p.href}>
                    <Link
                      href={p.href}
                      className="flex justify-between gap-3 rounded-md px-3 py-2 hover:bg-secondary"
                      onClick={() => {
                        setAbierto(false);
                        setTexto("");
                        alNavegar?.();
                      }}
                    >
                      <span className="font-semibold">{p.etiqueta}</span>
                      <span className="text-muted-foreground">{p.modulo}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            type="submit"
            className="w-full rounded-md px-3 py-2 text-left text-aspire-indigo hover:bg-secondary"
          >
            Buscar «{texto.trim()}» en productos y clientes
          </button>
        </div>
      )}
    </form>
  );
}
