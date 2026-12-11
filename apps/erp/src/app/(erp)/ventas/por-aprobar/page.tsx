import { listarPorAprobar, listarPorAprobarPedidos, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Refrescar } from "./refrescar";
import { TarjetaSolicitud } from "./tarjeta";
import { TarjetaSolicitudPedido } from "./tarjeta-pedido";

export const metadata: Metadata = { title: "Por aprobar" };

const hora = new Intl.DateTimeFormat("es-PE", { timeStyle: "short", timeZone: "America/Lima" });

// «Por aprobar» (docs/modulos/pos.md, secciones 5 y 12; entrega C2b; y docs/modulos/pedidos-
// mensaje.md, sección 15): lo que espera una respuesta. El admin ve las ventas bajo costo y los
// descuentos de la caja y de los pedidos; la encargada, solo los descuentos de los pedidos de su
// tienda o del central que ella puede aprobar. Pensada para el celular.
export default async function PaginaPorAprobar() {
  const { actor } = await requerirSesion();
  const deCaja =
    puedeEnAlgunLocal(actor, "ventas.aprobar_bajo_costo") && puedeEnAlgunLocal(actor, "costos.ver");
  if (!deCaja && !puedeEnAlgunLocal(actor, "ventas.aprobar")) return <SinPermiso />;
  const [solicitudes, pedidos] = await Promise.all([
    deCaja ? listarPorAprobar(actor) : Promise.resolve([]),
    listarPorAprobarPedidos(actor),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Refrescar cadaMs={10_000} />
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Por aprobar</h1>
      <p className="text-sm text-muted-foreground">
        {deCaja
          ? "Lo que una caja o un pedido por mensaje espera que apruebes: ventas bajo costo y descuentos sobre el tope. Lo de una caja vence a los 10 minutos y lo de un pedido, a las 3 horas. "
          : "Los descuentos de los pedidos por mensaje de tu tienda o del central que puedes aprobar. Cada solicitud espera hasta 3 horas. "}
        La lista se actualiza sola.
      </p>
      {solicitudes.length === 0 && pedidos.length === 0 ? (
        <p
          className="rounded-xl border bg-card p-8 text-center text-muted-foreground"
          data-testid="sin-solicitudes"
        >
          No hay nada por aprobar.
        </p>
      ) : (
        <div className="space-y-4">
          {pedidos.map((s) => (
            <TarjetaSolicitudPedido
              key={s.ids.join()}
              solicitud={{
                ids: s.ids,
                numero: s.numero,
                canal: s.canal,
                clienta: s.clienta,
                local: s.local,
                solicitante: s.solicitante,
                pedida: hora.format(s.fecha),
                vence: hora.format(s.venceEn),
                total: s.total,
                lineas: s.lineas,
              }}
            />
          ))}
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
