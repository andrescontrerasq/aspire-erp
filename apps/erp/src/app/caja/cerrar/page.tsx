import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../estado";
import { PantallaCierre } from "./pantalla";

export const metadata: Metadata = { title: "Cerrar turno" };

// Cerrar turno (docs/modulos/pos.md, sección 12, pantalla 8): arqueo ciego, diferencias y
// reporte de cierre. Entrega C4a. Lo esperado no llega a esta página antes de cerrar.
export default async function PaginaCerrarTurno() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista" || !caja.estado.turno) redirect("/caja");
  if (!puedeEn(actor, "caja.abrir_cerrar", caja.estado.caja.localId)) return <SinPermiso />;

  return (
    <div className="space-y-6" data-pantalla="cierre">
      <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
        ← Caja
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Cerrar turno</h1>
      <PantallaCierre cajaId={caja.estado.caja.cajaId} />
    </div>
  );
}
