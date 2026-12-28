import { listarBolsasParaVender, listarQuienesAtienden } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../estado";
import { PantallaVenta } from "./pantalla";

export const metadata: Metadata = { title: "Vender" };

// Pantalla de venta (docs/modulos/pos.md, secciones 5, 6 y 12): carrito a pantalla completa con
// el foco en el lector, pensada para la laptop de caja. C2a vender y cobrar, C2b descuentos y
// aprobaciones, C2c cliente, factura y pago con nota de crédito.
export default async function PaginaVender({
  searchParams,
}: {
  searchParams: Promise<{ nota?: string | string[] }>;
}) {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista") redirect("/caja");
  const { estado, token } = caja;
  if (!puedeEn(actor, "ventas.vender", estado.caja.localId)) return <SinPermiso />;

  if (!estado.turno || estado.turno.deOtroDia) {
    return (
      <Tarjeta titulo={estado.turno ? "Turno de otro día" : "Caja cerrada"}>
        <p className="text-sm text-muted-foreground" data-testid="venta-sin-turno">
          {estado.turno
            ? "Este turno se abrió otro día: la encargada tiene que cerrarlo y abrir uno nuevo para vender."
            : "La encargada tiene que abrir la caja para empezar a vender."}
        </p>
        <Link href="/caja" className={`${variantesBoton({ variant: "outline" })} mt-4`}>
          Volver a la caja
        </Link>
      </Tarjeta>
    );
  }

  const [atienden, bolsas] = await Promise.all([
    listarQuienesAtienden(actor, token),
    listarBolsasParaVender(actor, token),
  ]);
  const { nota } = await searchParams;
  return (
    <div data-pantalla="venta">
      <PantallaVenta
        atienden={atienden}
        bolsas={bolsas}
        usuarioId={actor.id}
        cajaId={estado.caja.cajaId}
        notaInicial={typeof nota === "string" ? nota.slice(0, 20) : null}
      />
    </div>
  );
}
