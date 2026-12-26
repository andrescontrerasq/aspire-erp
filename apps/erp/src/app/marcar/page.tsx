import { equipoDeMarcacion } from "@aspire/core";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import Link from "next/link";
import { tokenEquipo } from "@/servidor/caja";
import { FormularioMarca } from "./formulario";

export const metadata: Metadata = { title: "Marcar asistencia" };

// trabajador.md, 5.2: se marca solo en un equipo de caja vinculado, con las propias credenciales.
// No abre sesión ni cierra la de quien está en la caja.
export default async function PaginaMarcar() {
  const equipo = await equipoDeMarcacion(await tokenEquipo());
  return (
    <main className="flex min-h-dvh items-center justify-center bg-secondary p-6">
      <section className="w-full max-w-md rounded-xl border bg-card p-8 shadow-sm">
        <h1 className="flex items-end gap-3">
          <Logo className="h-10" />{" "}
          <span className="font-display text-lg font-bold leading-none text-aspire-indigo">
            Marcar asistencia
          </span>
        </h1>
        {equipo ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground" data-testid="marcar-tienda">
              {equipo.local} · {equipo.caja}
            </p>
            <FormularioMarca />
          </>
        ) : (
          <p
            className="mt-6 text-sm font-semibold text-destructive"
            data-testid="marcar-sin-equipo"
          >
            Este equipo no está vinculado a una caja de la tienda: aquí no se puede marcar.
          </p>
        )}
        <p className="mt-6 text-center text-sm">
          <Link href="/caja" className="text-aspire-azul underline">
            Volver a la caja
          </Link>
        </p>
      </section>
    </main>
  );
}
