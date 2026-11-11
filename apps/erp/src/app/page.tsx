import { obtenerEstadoSistema } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Logo } from "@aspire/ui/logo";
import { cn } from "@aspire/ui/utils";

// Se revisa en cada visita, no en el build.
export const dynamic = "force-dynamic";

const formatoHora = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "America/Lima",
});

export default async function Inicio() {
  const estado = await obtenerEstadoSistema();
  const conectada = estado.baseDatos === "ok";

  if (!conectada) {
    console.error("[erp] base de datos no disponible:", estado.motivo);
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-secondary p-6">
      <section className="w-full max-w-md rounded-xl border bg-card p-8 shadow-sm">
        <h1 className="flex items-end gap-3">
          <Logo className="h-11" />{" "}
          <span className="font-display text-lg font-bold leading-none text-aspire-indigo">
            ERP
          </span>
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">Desafía los límites.</p>

        <dl className="mt-8 space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <dt>Base de datos</dt>
            <dd
              data-testid="estado-base-datos"
              className={cn(
                "rounded-full px-3 py-1 font-semibold",
                conectada
                  ? "bg-success text-success-foreground"
                  : "bg-destructive text-destructive-foreground",
              )}
            >
              {conectada ? "Conectada" : "Sin conexión"}
            </dd>
          </div>
          <div className="flex items-center justify-between text-muted-foreground">
            <dt>Revisado</dt>
            <dd>{formatoHora.format(estado.revisadoEn)}</dd>
          </div>
        </dl>

        <form className="mt-8">
          <Button type="submit" className="w-full">
            Volver a revisar
          </Button>
        </form>
      </section>
    </main>
  );
}
