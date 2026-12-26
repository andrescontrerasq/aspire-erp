"use client";

import { Logo } from "@aspire/ui/logo";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BuscadorGeneral } from "./buscador-general";
import { Menu, type ContadoresMenu, type GrupoMenu, type ItemMenu } from "./menu";

/**
 * Menú del celular (revisión de diseño 2026-12-18, hallazgo 2): un botón ☰ abre un panel lateral
 * encima de la página, con la tienda y los módulos («Mi espacio» sigue bajo el nombre). Se cierra al elegir un enlace,
 * al tocar fuera o con Escape. Cerrado no se dibuja, así el menú de escritorio es el único.
 */
export function MenuMovil({
  inicio,
  grupos,
  contadores,
  selectorTienda,
}: {
  inicio: ItemMenu;
  grupos: GrupoMenu[];
  contadores: ContadoresMenu;
  selectorTienda: ReactNode;
}) {
  // Se guarda en qué ruta se abrió: al cambiar de página queda cerrado sin otro render.
  const ruta = usePathname();
  const [abiertoEn, setAbiertoEn] = useState<string | null>(null);
  const abierto = abiertoEn === ruta;
  const setAbierto = (valor: boolean) => setAbiertoEn(valor ? ruta : null);
  useEffect(() => {
    if (!abierto) return;
    const alTeclado = (e: KeyboardEvent) => e.key === "Escape" && setAbiertoEn(null);
    document.addEventListener("keydown", alTeclado);
    return () => document.removeEventListener("keydown", alTeclado);
  }, [abierto]);
  const cerrar = () => setAbierto(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        aria-expanded={abierto}
        aria-controls="menu-movil"
        className="rounded-md border px-3 py-1.5 text-sm font-semibold md:hidden"
      >
        <span aria-hidden>☰</span> Menú
      </button>
      {abierto && (
        <div className="fixed inset-0 z-40 md:hidden" id="menu-movil">
          <button
            type="button"
            aria-label="Cerrar el menú"
            className="absolute inset-0 bg-aspire-noche/40"
            onClick={cerrar}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Menú"
            className="absolute inset-y-0 left-0 flex w-[85%] max-w-xs flex-col gap-4 overflow-y-auto bg-card p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <Logo className="h-6" />
              <button
                type="button"
                onClick={cerrar}
                className="rounded-md px-2 py-1 text-lg"
                aria-label="Cerrar el menú"
              >
                ✕
              </button>
            </div>
            <BuscadorGeneral grupos={grupos} alNavegar={cerrar} />
            {selectorTienda}
            <Menu inicio={inicio} grupos={grupos} contadores={contadores} alNavegar={cerrar} />
          </div>
        </div>
      )}
    </>
  );
}
