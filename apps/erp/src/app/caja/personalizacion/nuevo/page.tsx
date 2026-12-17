import { fechaPrometidaPorDefecto, listarTarifas } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Tarjeta } from "@/componentes/campos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../../estado";
import { FormularioPedido } from "./formulario";

export const metadata: Metadata = { title: "Nuevo pedido de personalización" };

// Registrar un pedido de personalización en la caja y cobrar el adelanto (personalizacion.md,
// 4, 5 y 6.2). Todo se vuelve a calcular y validar en `core` al cobrar.
export default async function PaginaNuevoPedidoPersonalizacion() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista") redirect("/caja");
  const { estado } = caja;
  if (!puedeEn(actor, "personalizacion.registrar", estado.caja.localId)) return <SinPermiso />;
  if (!estado.turno || estado.turno.deOtroDia) {
    return (
      <Tarjeta titulo="Caja sin turno para cobrar">
        <p className="text-sm text-muted-foreground">
          El adelanto se cobra con el turno del día abierto.
        </p>
        <Link href="/caja" className={`${variantesBoton({ variant: "outline" })} mt-4`}>
          Volver a la caja
        </Link>
      </Tarjeta>
    );
  }
  const tarifas = await listarTarifas();
  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        Nuevo pedido de personalización
      </h1>
      <FormularioPedido
        tarifas={tarifas.map((t) => ({ id: t.id, nombre: t.nombre, precio: t.precio }))}
        fechaPorDefecto={fechaPrometidaPorDefecto(new Date())}
      />
    </div>
  );
}
