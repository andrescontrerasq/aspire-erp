import { codigosDeLocales, miAsistencia } from "@aspire/core";
import type { Metadata } from "next";
import { requerirSesion } from "@/servidor/sesion";
import { ResumenDelMes, SelectorMes, TablaDias } from "../componentes";
import { mesDe, rangoDelMes } from "../fechas";

export const metadata: Metadata = { title: "Mi asistencia" };

// Cada trabajador consulta sus marcas, correcciones y su resumen del mes (trabajador.md,
// sección 8: derecho a consultar su registro). Solo la suya.
export default async function PaginaMiAsistencia({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const mes = mesDe((await searchParams).mes);
  const [asistencia, codigos] = await Promise.all([
    miAsistencia(actor, rangoDelMes(mes)),
    codigosDeLocales(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Mi asistencia</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Tus marcas y el resumen del mes. Si olvidaste marcar o algo no cuadra, pídele a tu
          encargada que lo corrija (hasta el día 5 del mes siguiente).
        </p>
      </div>
      {asistencia ? (
        <>
          <SelectorMes mes={mes} ruta={(m) => `/personal/mi-asistencia?mes=${m}`} />
          <ResumenDelMes r={asistencia.resumen} />
          <TablaDias asistencia={asistencia} codigos={codigos} />
        </>
      ) : (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          Tu usuario no tiene ficha de trabajador: la crea el admin en Personal → Trabajadores.
        </p>
      )}
    </div>
  );
}
