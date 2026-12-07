import { almacenesParaPedido, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarPedido } from "../acciones";
import { FormularioPedido } from "../formulario-pedido";

export const metadata: Metadata = { title: "Nuevo pedido por mensaje" };

// Nuevo pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 12; entrega C1b). Lo autoriza
// `core` (`pedidos.crear`); aquí solo se oculta la pantalla a quien no puede armar pedidos.
export default async function PaginaNuevoPedido() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.crear")) return <SinPermiso />;
  const { origenes, tiendas } = await almacenesParaPedido(actor);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/ventas/pedidos" className="hover:underline">
            Pedidos por mensaje
          </Link>{" "}
          / Nuevo
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Nuevo pedido</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          «Guardar» lo deja listo sin apartar stock. «Reservar y enviar a pago» aparta el stock 3
          horas y te da el mensaje para la cliente.
        </p>
      </div>
      <FormularioPedido
        accion={accionGuardarPedido.bind(null, null)}
        origenes={origenes}
        tiendas={tiendas}
      />
    </div>
  );
}
