import { listarMovimientosDelTurno } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionMovimientoCaja } from "../acciones";
import { estadoDeEstaCaja, puedeEn } from "../estado";

export const metadata: Metadata = { title: "Movimientos de caja" };

export default async function PaginaMovimientos() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista" || !caja.estado.turno) redirect("/caja");
  if (!puedeEn(actor, "caja.movimientos", caja.estado.caja.localId)) return <SinPermiso />;
  const movimientos = await listarMovimientosDelTurno(actor, caja.token);

  return (
    <div className="space-y-6">
      <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
        ← Caja
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Movimientos de caja</h1>

      <Tarjeta titulo="Registrar">
        <FormularioAccion
          accion={accionMovimientoCaja}
          boton="Registrar"
          limpiar
          className="grid gap-4"
        >
          <div className="grid gap-4 sm:grid-cols-[auto_auto_1fr] sm:items-end">
            <Campo id="tipo" etiqueta="Tipo">
              <Selector id="tipo" name="tipo" defaultValue="egreso" className="sm:w-72">
                <option value="egreso">Sale efectivo (pago menor u otro)</option>
                <option value="boveda">Sale efectivo a la bóveda</option>
                <option value="ingreso">Entra efectivo (sencillo)</option>
              </Selector>
            </Campo>
            <Campo id="monto" etiqueta="Monto (S/)">
              <Input id="monto" name="monto" inputMode="decimal" className="sm:w-32" />
            </Campo>
            <Campo id="motivo" etiqueta="Motivo">
              <Input
                id="motivo"
                name="motivo"
                maxLength={300}
                placeholder="Taxi, útiles, retiro…"
              />
            </Campo>
          </div>
        </FormularioAccion>
      </Tarjeta>

      <Tarjeta titulo="En este turno">
        {movimientos.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="sin-movimientos">
            Todavía no hay movimientos.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-semibold">Hora</th>
                  <th className="py-2 pr-4 font-semibold">Tipo</th>
                  <th className="py-2 pr-4 text-right font-semibold">Monto</th>
                  <th className="py-2 pr-4 font-semibold">Motivo</th>
                  <th className="py-2 font-semibold">Registró</th>
                </tr>
              </thead>
              <tbody>
                {movimientos.map((m) => (
                  <tr key={m.id} className="border-b last:border-0" data-testid="movimiento">
                    <td className="py-2 pr-4 whitespace-nowrap">{formatoFechaHora(m.fecha)}</td>
                    <td className="py-2 pr-4">
                      {m.tipo === "ingreso" ? "Entra" : m.aBoveda ? "A bóveda" : "Sale"}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">
                      {m.tipo === "egreso" ? "−" : ""}
                      {formatoSoles(m.monto)}
                    </td>
                    <td className="py-2 pr-4">{m.motivo}</td>
                    <td className="py-2">{m.usuario}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Tarjeta>
    </div>
  );
}
