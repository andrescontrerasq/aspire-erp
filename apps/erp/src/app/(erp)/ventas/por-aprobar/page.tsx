import { listarPorAprobar, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Refrescar } from "./refrescar";
import { TarjetaSolicitud } from "./tarjeta";

export const metadata: Metadata = { title: "Por aprobar" };

const hora = new Intl.DateTimeFormat("es-PE", { timeStyle: "short", timeZone: "America/Lima" });

// «Por aprobar» (docs/modulos/pos.md, secciones 5 y 12; entrega C2b): las ventas bajo costo y
// los descuentos que solo aprueba el admin, mientras la caja espera. Pensada para el celular.
export default async function PaginaPorAprobar() {
  const { actor } = await requerirSesion();
  if (
    !puedeEnAlgunLocal(actor, "ventas.aprobar_bajo_costo") ||
    !puedeEnAlgunLocal(actor, "costos.ver")
  ) {
    return <SinPermiso />;
  }
  const solicitudes = await listarPorAprobar(actor);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Refrescar cadaMs={10_000} />
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Por aprobar</h1>
      <p className="text-sm text-muted-foreground">
        Lo que una caja espera que apruebes: ventas bajo costo y descuentos sobre el tope. Cada
        solicitud vence a los 10 minutos. La lista se actualiza sola.
      </p>
      {solicitudes.length === 0 ? (
        <p
          className="rounded-xl border bg-card p-8 text-center text-muted-foreground"
          data-testid="sin-solicitudes"
        >
          No hay nada por aprobar.
        </p>
      ) : (
        <div className="space-y-4">
          {solicitudes.map((s) => (
            <TarjetaSolicitud
              key={s.ids.join()}
              solicitud={{
                ids: s.ids,
                local: s.local,
                caja: s.caja,
                solicitante: s.solicitante,
                pedida: hora.format(s.fecha),
                vence: hora.format(s.venceEn),
                total: s.total,
                lineas: s.lineas,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
