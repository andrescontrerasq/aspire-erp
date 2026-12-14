import { rutaDestinoSegura, usuarioDelReto } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { obtenerAuth } from "@/servidor/auth";
import { obtenerSesionActual } from "@/servidor/sesion";
import { FormularioCodigo } from "./formulario";

export const metadata: Metadata = { title: "Código de verificación" };

export default async function PaginaCodigo({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string | string[] }>;
}) {
  const destino = rutaDestinoSegura((await searchParams).desde);
  if (await obtenerSesionActual()) redirect(destino);
  const pendiente = await usuarioDelReto(obtenerAuth(), await headers());

  return (
    <main className="flex min-h-dvh items-center justify-center bg-secondary p-6">
      <section className="w-full max-w-sm rounded-xl border bg-card p-8 shadow-sm">
        <h1 className="flex items-end gap-3">
          <Logo className="h-11" />{" "}
          <span className="font-display text-lg font-bold leading-none text-aspire-indigo">
            ERP
          </span>
        </h1>
        {pendiente ? (
          <FormularioCodigo desde={destino} />
        ) : (
          <div className="mt-8 space-y-5">
            <p role="alert" data-testid="mensaje-error" className="text-sm font-semibold">
              Tu ingreso venció. Vuelve a escribir tu usuario y contraseña.
            </p>
            <Link href="/ingresar" className={variantesBoton({ className: "w-full" })}>
              Volver a ingresar
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
