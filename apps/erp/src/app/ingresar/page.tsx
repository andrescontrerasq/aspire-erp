import { Logo } from "@aspire/ui/logo";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { obtenerSesionActual } from "@/servidor/sesion";
import { FormularioIngreso } from "./formulario";

export const metadata: Metadata = { title: "Ingresar" };

export default async function PaginaIngresar() {
  if (await obtenerSesionActual()) redirect("/");

  return (
    <main className="flex min-h-dvh items-center justify-center bg-secondary p-6">
      <section className="w-full max-w-sm rounded-xl border bg-card p-8 shadow-sm">
        <h1 className="flex items-end gap-3">
          <Logo className="h-11" />{" "}
          <span className="font-display text-lg font-bold leading-none text-aspire-indigo">
            ERP
          </span>
        </h1>
        <FormularioIngreso />
      </section>
    </main>
  );
}
