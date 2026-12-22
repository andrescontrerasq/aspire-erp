"use client";

import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, use, useId } from "react";

export interface ItemMenu {
  href: string;
  etiqueta: string;
}

export interface GrupoMenu {
  id: string;
  titulo: string;
  items: ItemMenu[];
}

/** Pendientes por enlace del menú (href → cantidad); llegan después, sin frenar la página. */
export type ContadoresMenu = Promise<Record<string, number>>;

/**
 * Con pocos enlaces (vendedora, ventas online) todos los módulos quedan abiertos: plegarlos solo
 * agrega clics. Con más, arranca abierto solo el módulo de la pantalla actual (ADR 0018).
 */
const MAXIMO_TODO_ABIERTO = 12;

function esActivo(ruta: string, href: string) {
  // El almacén de garantía tiene su enlace en Inventario: no enciende también «Garantías».
  if (href === "/garantias") return ruta === href || /^\/garantias\/(?!almacen)/.test(ruta);
  return href === "/" ? ruta === "/" : ruta.startsWith(href);
}

function Insignia({
  contadores,
  href,
  id,
}: {
  contadores: ContadoresMenu;
  href: string;
  id: string;
}) {
  const cantidad = use(contadores)[href] ?? 0;
  if (cantidad <= 0) return null;
  return (
    <>
      <span
        aria-hidden
        className="ml-auto min-w-6 rounded-full bg-aspire-verde px-2 py-0.5 text-center text-xs font-bold text-aspire-noche"
        data-testid={`pendientes-${href}`}
      >
        {cantidad > 99 ? "99+" : cantidad}
      </span>
      {/* `hidden`: fuera del nombre del enlace, pero `aria-describedby` lo lee igual. */}
      <span id={id} hidden>
        {cantidad === 1 ? "1 pendiente" : `${cantidad} pendientes`}
      </span>
    </>
  );
}

/** En un módulo plegado, cuántos pendientes hay dentro, para no tener que abrirlo. */
function InsigniaModulo({ contadores, hrefs }: { contadores: ContadoresMenu; hrefs: string[] }) {
  const valores = use(contadores);
  const cantidad = hrefs.reduce((n, h) => n + (valores[h] ?? 0), 0);
  if (cantidad <= 0) return null;
  return (
    <span
      className="rounded-full bg-aspire-verde px-2 py-0.5 text-[11px] font-bold normal-case tracking-normal text-aspire-noche group-open:hidden"
      title={cantidad === 1 ? "1 pendiente" : `${cantidad} pendientes`}
    >
      {cantidad > 99 ? "99+" : cantidad}
    </span>
  );
}

function Enlace({
  item,
  ruta,
  contadores,
  alNavegar,
}: {
  item: ItemMenu;
  ruta: string;
  contadores?: ContadoresMenu;
  alNavegar?: () => void;
}) {
  const activo = esActivo(ruta, item.href);
  // El número no entra en el nombre del enlace (las pruebas y los lectores lo buscan por su
  // nombre); va como descripción.
  const idDescripcion = useId();
  return (
    <Link
      href={item.href}
      onClick={alNavegar}
      aria-current={activo ? "page" : undefined}
      aria-describedby={contadores ? idDescripcion : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-3 py-2 font-medium transition-colors hover:bg-secondary",
        activo && "bg-secondary font-semibold text-aspire-azul",
      )}
    >
      {item.etiqueta}
      {contadores && (
        <Suspense fallback={null}>
          <Insignia contadores={contadores} href={item.href} id={idDescripcion} />
        </Suspense>
      )}
    </Link>
  );
}

// Los módulos se pliegan con `<details>`. Arranca abierto el que contiene la pantalla actual (o
// todos, si el rol tiene pocos enlaces); el resto queda plegado y quien abre uno lo conserva
// mientras navega. Un módulo sin pantallas permitidas no llega.
export function Menu({
  inicio,
  grupos,
  contadores,
  alNavegar,
}: {
  inicio: ItemMenu | null;
  grupos: GrupoMenu[];
  contadores?: ContadoresMenu;
  alNavegar?: () => void;
}) {
  const ruta = usePathname();
  const total = grupos.reduce((n, g) => n + g.items.length, 0);
  const todoAbierto = total <= MAXIMO_TODO_ABIERTO;
  return (
    <nav aria-label="Menú principal" className="flex flex-col gap-2 text-sm">
      {inicio && <Enlace item={inicio} ruta={ruta} alNavegar={alNavegar} />}
      {grupos.map((grupo) => {
        const contieneActivo = grupo.items.some((i) => esActivo(ruta, i.href));
        return (
          <details
            key={grupo.id}
            open={todoAbierto || contieneActivo}
            className="group"
            data-testid={`modulo-${grupo.id}`}
          >
            <summary
              className={cn(
                "flex cursor-pointer list-none items-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:bg-secondary [&::-webkit-details-marker]:hidden",
                contieneActivo && "text-aspire-azul",
              )}
            >
              <span className="flex-1">{grupo.titulo}</span>
              {contadores && (
                <Suspense fallback={null}>
                  <InsigniaModulo contadores={contadores} hrefs={grupo.items.map((i) => i.href)} />
                </Suspense>
              )}
              <span aria-hidden className="transition-transform group-open:rotate-90">
                ›
              </span>
            </summary>
            <div className="mt-1 ml-3 flex flex-col gap-1 border-l pl-2">
              {grupo.items.map((item) => (
                <Enlace
                  key={item.href}
                  item={item}
                  ruta={ruta}
                  contadores={contadores}
                  alNavegar={alNavegar}
                />
              ))}
            </div>
          </details>
        );
      })}
    </nav>
  );
}
