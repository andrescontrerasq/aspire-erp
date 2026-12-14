import { exigeDosFactores, rutaDestinoSegura } from "@aspire/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requerirSesion } from "@/servidor/sesion";
import { AsistenteDosFactores } from "./asistente";

export const metadata: Metadata = { title: "Configurar doble factor" };

export default async function PaginaConfigurarDosFactores({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string | string[] }>;
}) {
  const destino = rutaDestinoSegura((await searchParams).desde);
  const { actor } = await requerirSesion({ permitirConfiguracion2fa: true });
  // En esta entrega solo lo configuran los roles que lo exigen (acceso.md, 13.2.2). Quien ya lo
  // tiene se queda: al confirmar, la página se vuelve a pintar y aún debe ver sus códigos.
  if (!exigeDosFactores(actor.rol) && !actor.dosFactoresActivo) redirect(destino);

  return (
    <main className="flex min-h-dvh items-start justify-center bg-secondary p-4 sm:items-center sm:p-6">
      <section className="w-full max-w-lg rounded-xl border bg-card p-6 shadow-sm sm:p-8">
        <h1 className="font-display text-xl font-bold text-aspire-indigo">
          Protege tu cuenta con tu celular
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Hola, {actor.nombre}. Tu rol puede ver y cambiar información delicada, así que además de
          tu contraseña vas a usar un código de tu celular cada vez que entres.
        </p>
        <AsistenteDosFactores destino={destino} yaActivo={actor.dosFactoresActivo} />
      </section>
    </main>
  );
}
