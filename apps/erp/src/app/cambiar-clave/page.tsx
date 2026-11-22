import { rutaDestinoSegura } from "@aspire/core";
import type { Metadata } from "next";
import { requerirSesion } from "@/servidor/sesion";
import { FormularioCambioClave } from "./formulario";

export const metadata: Metadata = { title: "Cambiar contraseña" };

export default async function PaginaCambiarClave({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string | string[] }>;
}) {
  const { desde } = await searchParams;
  const { actor } = await requerirSesion({ permitirCambioPendiente: true });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-secondary p-6">
      <section className="w-full max-w-sm rounded-xl border bg-card p-8 shadow-sm">
        <h1 className="font-display text-xl font-bold text-aspire-indigo">Cambia tu contraseña</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {actor.debeCambiarClave
            ? `Hola, ${actor.nombre}. Antes de continuar, elige una contraseña propia.`
            : "Elige una contraseña nueva."}
        </p>
        <FormularioCambioClave desde={rutaDestinoSegura(desde)} />
      </section>
    </main>
  );
}
