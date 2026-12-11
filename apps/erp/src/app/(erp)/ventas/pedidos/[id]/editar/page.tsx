import {
  almacenesParaPedido,
  esErrorDeNegocio,
  obtenerPedido,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarPedido } from "../../acciones";
import { FormularioPedido } from "../../formulario-pedido";

export const metadata: Metadata = { title: "Editar pedido por mensaje" };

// Editar un pedido por mensaje mientras está `nuevo`. Uno enviado a pago ya no se edita: se cancela
// y se crea otro (pedidos-mensaje.md, sección 4).
export default async function PaginaEditarPedido({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.crear")) return <SinPermiso />;
  const { id } = await params;

  let pedido;
  try {
    pedido = await obtenerPedido(actor, id);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_NO_ENCONTRADO") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return <SinPermiso />;
    throw error;
  }
  if (pedido.estado !== "nuevo") {
    return (
      <section className="rounded-xl border bg-card p-8" data-testid="no-editable">
        <h1 className="font-display text-xl font-bold text-aspire-azul">No se puede editar</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Solo se edita un pedido nuevo. Para cambiar uno ya enviado a pago, cancélalo y crea otro.
        </p>
        <Link href={`/ventas/pedidos/${id}`} className="mt-4 inline-block text-sm underline">
          Volver al pedido
        </Link>
      </section>
    );
  }
  const { origenes, tiendas } = await almacenesParaPedido(actor);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/ventas/pedidos" className="hover:underline">
            Pedidos por mensaje
          </Link>{" "}
          /{" "}
          <Link href={`/ventas/pedidos/${id}`} className="hover:underline">
            {pedido.numero}
          </Link>{" "}
          / Editar
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Editar {pedido.numero}</h1>
      </div>
      <FormularioPedido
        accion={accionGuardarPedido.bind(null, id)}
        origenes={origenes}
        tiendas={tiendas}
        inicial={{
          canal: pedido.canal,
          cliente: pedido.cliente
            ? {
                id: pedido.cliente.id,
                tipoDocumento: null,
                numeroDocumento: pedido.cliente.numeroDocumento,
                nombre: pedido.cliente.nombre,
                direccion: null,
                telefono: null,
              }
            : null,
          tipoComprobante: pedido.tipoComprobante,
          entrega: pedido.entrega,
          almacenOrigenId: pedido.almacenOrigenId,
          localRecojoId: pedido.localRecojoId,
          nombre: pedido.nombre,
          telefono: pedido.telefono,
          direccion: pedido.direccion ?? "",
          distrito: pedido.distrito ?? "",
          costoEnvio: pedido.costoEnvio,
          cupon: pedido.cupon?.codigo ?? null,
          lineas: pedido.lineas.map((l) => {
            // El descuento del cupón no es manual: lo vuelve a calcular `core` con el cupón.
            const manual = l.descuento !== "0.00" && l.descuentoMotivo !== "cupon";
            return {
              skuId: l.skuId,
              codigoSku: l.codigoSku,
              descripcion: l.descripcion,
              cantidad: String(l.cantidad),
              descuentoTipo: manual ? "monto" : "",
              descuentoValor: manual ? l.descuento : "",
              motivo:
                manual && l.descuentoMotivo && l.descuentoMotivo !== "cupon"
                  ? l.descuentoMotivo
                  : "",
            };
          }),
        }}
      />
    </div>
  );
}
