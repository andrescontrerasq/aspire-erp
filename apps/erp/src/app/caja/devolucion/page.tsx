import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../estado";
import { PantallaDevolucion } from "./pantalla";

export const metadata: Metadata = { title: "Devolución" };

// Devolución con nota de crédito (docs/modulos/pos.md, secciones 9 y 12, pantalla 7; entrega
// C3b). Se hace en una caja de la tienda de la venta, con su turno abierto. La registra quien
// tiene `ventas.devolver`, o la vendedora con el PIN de la encargada (revisión, punto 42).
export default async function PaginaDevolucion() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista") redirect("/caja");
  const { estado } = caja;
  const { localId } = estado.caja;
  const devuelve = puedeEn(actor, "ventas.devolver", localId);
  if (!devuelve && !puedeEn(actor, "ventas.vender", localId)) return <SinPermiso />;

  if (!estado.turno || estado.turno.deOtroDia) {
    return (
      <Tarjeta titulo={estado.turno ? "Turno de otro día" : "Caja cerrada"}>
        <p className="text-sm text-muted-foreground" data-testid="devolucion-sin-turno">
          La devolución se registra con el turno del día abierto: la encargada tiene que abrirlo.
        </p>
        <Link href="/caja" className={`${variantesBoton({ variant: "outline" })} mt-4`}>
          Volver a la caja
        </Link>
      </Tarjeta>
    );
  }

  return (
    <div className="space-y-6">
      <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
        ← Caja
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Devolución</h1>
      <PantallaDevolucion conPin={!devuelve} usuarioId={actor.id} />
    </div>
  );
}
