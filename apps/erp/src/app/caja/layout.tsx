import { Button } from "@aspire/ui/button";
import { Logo } from "@aspire/ui/logo";
import Link from "next/link";
import type { ReactNode } from "react";
import { requerirSesion } from "@/servidor/sesion";
import { cerrarSesion } from "../acciones-sesion";
import { estadoDeEstaCaja } from "./estado";
import { EstadoTurnoCabecera } from "./estado-turno";

// Pantallas de la caja (docs/modulos/pos.md, sección 12): sin el menú del ERP, con la caja, el
// usuario y el turno siempre a la vista. Pensadas para la laptop del mostrador.
export default async function LayoutCaja({ children }: { children: ReactNode }) {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);

  return (
    <div className="flex min-h-dvh flex-col bg-secondary">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-aspire-azul px-4 py-3 text-white md:px-6">
        <div className="flex items-center gap-4">
          <Link href="/caja" aria-label="Inicio de la caja">
            <Logo tono="blanco" className="h-7" />
          </Link>
          {caja.tipo === "lista" && (
            <div className="text-sm leading-tight" data-testid="caja-actual">
              <p className="font-semibold">
                {caja.estado.caja.localNombre} · {caja.estado.caja.cajaNombre}
              </p>
              <EstadoTurnoCabecera
                inicial={
                  caja.estado.turno
                    ? caja.estado.turno.deOtroDia
                      ? "Turno de otro día"
                      : "Turno abierto"
                    : "Caja cerrada"
                }
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span data-testid="usuario-actual" className="font-semibold">
            {actor.nombre}
          </span>
          <Link href="/" className="underline-offset-4 hover:underline">
            Ir al ERP
          </Link>
          <form action={cerrarSesion}>
            <Button
              type="submit"
              variant="outline"
              size="sm"
              className="border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white"
            >
              Cerrar sesión
            </Button>
          </form>
        </div>
      </header>
      {/* La venta usa todo el ancho de la laptop y la lista de ventas, uno mayor; las demás, una
          columna. */}
      <main className="mx-auto w-full max-w-4xl flex-1 p-4 has-[[data-pantalla=ventas]]:max-w-6xl has-[[data-pantalla=venta]]:max-w-none md:p-6">
        {children}
      </main>
    </div>
  );
}
