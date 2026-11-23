import { listarVentasDelTurno } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../estado";
import { ListaVentas, type FilaVenta } from "./lista";

export const metadata: Metadata = { title: "Ventas del turno" };

const HORA = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

// Ventas del turno (docs/modulos/pos.md, sección 12, pantalla 5): lista del turno abierto de esta
// caja, ticket de nuevo, anular y corregir el medio de pago. Entrega C3a.
export default async function PaginaVentasDelTurno() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista") redirect("/caja");
  const { estado, token } = caja;
  const { localId } = estado.caja;
  if (!puedeEn(actor, "comprobantes.ver", localId)) return <SinPermiso />;

  const { turnoId, ventas } = await listarVentasDelTurno(actor, token);
  const filas: FilaVenta[] = ventas.map((v) => ({ ...v, hora: HORA.format(v.fecha) }));

  return (
    <div className="space-y-6" data-pantalla="ventas">
      <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
        ← Caja
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Ventas del turno</h1>
      {turnoId === null ? (
        <Tarjeta titulo="Caja cerrada">
          <p className="text-sm text-muted-foreground" data-testid="ventas-sin-turno">
            No hay un turno abierto en esta caja.
          </p>
        </Tarjeta>
      ) : (
        <ListaVentas
          filas={filas}
          puedeCorregir={puedeEn(actor, "ventas.vender", localId)}
          usuarioId={actor.id}
        />
      )}
    </div>
  );
}
