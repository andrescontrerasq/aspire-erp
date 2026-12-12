import { esErrorDeNegocio, obtenerPedidoWeb, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_TIPO_COMPROBANTE,
  NOMBRE_TIPO_DOCUMENTO_IDENTIDAD,
  formatoFechaHora,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { EstadoPedidoEtiqueta } from "../../estado-pedido";
import { TiempoRestante } from "../../tiempo-restante";

export const metadata: Metadata = { title: "Pedido web" };

const MOTIVO_ENVIO = {
  tarifa: "según la zona",
  monto: "gratis por monto",
  cupon: "gratis por cupón",
  recojo: "recojo en tienda",
} as const;

const MOTIVO_CANCELACION = {
  abandono: "la clienta no completó el pago",
  pago_rechazado: "la pasarela rechazó el pago",
  pago_tardio_sin_stock: "el pago llegó tarde y ya no había stock (se devolvió)",
  recojo_vencido: "no se recogió en 7 días",
  cancelado_erp: "se canceló desde el ERP",
} as const;

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

// Detalle de un pedido de la tienda web (docs/modulos/pedido-web.md, sección 8; entrega 4.2).
// Solo lectura en esta ola (PW9): la reserva vence sola en 30 minutos y el pago llega en la ola 5.
// `core` autoriza: la encargada y la vendedora, solo los de su tienda.
export default async function PaginaPedidoWeb({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.ver")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();

  let pedido;
  try {
    pedido = await obtenerPedidoWeb(actor, id.data);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_NO_ENCONTRADO") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return <SinPermiso />;
    throw error;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/ventas/pedidos" className="hover:underline">
            Pedidos
          </Link>{" "}
          / {pedido.numero}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-bold text-aspire-azul">{pedido.numero}</h1>
          <EstadoPedidoEtiqueta estado={pedido.estado} testId="estado-pedido" />
          {pedido.estado === "esperando_pago" && (
            <TiempoRestante venceEn={pedido.venceEn.toISOString()} />
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Web · creado el {formatoFechaHora(pedido.createdAt)}
        </p>
        <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-sm" data-testid="aviso-solo-lectura">
          Los pedidos de la tienda web no se editan desde aquí: la reserva vence sola si la clienta
          no paga, y el pago se confirma desde la tienda.
        </p>
      </div>

      <Tarjeta titulo="Cliente y entrega">
        <dl className="grid gap-4 sm:grid-cols-2">
          <Dato etiqueta="Cliente">{pedido.cliente.nombre}</Dato>
          <Dato etiqueta="Documento">
            {NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[
              pedido.cliente.tipoDocumento as keyof typeof NOMBRE_TIPO_DOCUMENTO_IDENTIDAD
            ] ?? pedido.cliente.tipoDocumento}{" "}
            {pedido.cliente.numeroDocumento}
          </Dato>
          <Dato etiqueta="Correo">{pedido.cliente.correo}</Dato>
          <Dato etiqueta="Teléfono">{pedido.cliente.telefono}</Dato>
          <Dato etiqueta="Comprobante">
            {NOMBRE_TIPO_COMPROBANTE[pedido.tipoComprobante]}
            {pedido.razonSocial ? ` · ${pedido.razonSocial}` : ""}
          </Dato>
          <Dato etiqueta="Sale de">{pedido.almacenOrigenNombre}</Dato>
          {pedido.entrega === "recojo" ? (
            <Dato etiqueta="Entrega">Recojo en {pedido.localRecojoNombre ?? "tienda"}</Dato>
          ) : (
            <Dato etiqueta="Despacho a">
              {pedido.direccion}
              {pedido.referencia ? ` (${pedido.referencia})` : ""}
              {pedido.destino ? ` · ${pedido.destino}` : ` · ubigeo ${pedido.ubigeo ?? ""}`}
            </Dato>
          )}
          <Dato etiqueta="Pedido en la tienda">
            <span className="font-mono text-xs">{pedido.pedidoTiendaId}</span>
          </Dato>
          {pedido.motivoCancelacion && (
            <Dato etiqueta="Cancelado">
              {MOTIVO_CANCELACION[pedido.motivoCancelacion]}
              {pedido.canceladoEn ? ` · ${formatoFechaHora(pedido.canceladoEn)}` : ""}
            </Dato>
          )}
        </dl>
      </Tarjeta>

      <Tarjeta titulo="Productos">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="lineas">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-semibold">Producto</th>
                <th className="py-2 pr-3 text-right font-semibold">Cant.</th>
                <th className="py-2 pr-3 text-right font-semibold">Precio</th>
                <th className="py-2 pr-3 text-right font-semibold">Descuento</th>
                <th className="py-2 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {pedido.lineas.map((l) => (
                <tr key={l.skuId} className="border-b last:border-0">
                  <td className="py-2 pr-3">{l.descripcion}</td>
                  <td className="py-2 pr-3 text-right">{l.cantidad}</td>
                  <td className="py-2 pr-3 text-right">{formatoSoles(l.precioUnitario)}</td>
                  <td className="py-2 pr-3 text-right">
                    {l.descuento === "0.00" ? "—" : formatoSoles(l.descuento)}
                    {l.descuento !== "0.00" && pedido.cupon && (
                      <span className="block text-xs text-aspire-indigo">
                        Cupón {pedido.cupon.codigo}
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-right font-medium">{formatoSoles(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="mt-4 ml-auto grid max-w-xs gap-1 text-sm">
          <div className="flex justify-between">
            <dt>Productos</dt>
            <dd data-testid="total-productos">{formatoSoles(pedido.totalProductos)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Envío ({MOTIVO_ENVIO[pedido.motivoEnvio]})</dt>
            <dd data-testid="total-envio">
              {pedido.descuentoEnvio !== "0.00" && (
                <span className="mr-2 text-xs text-muted-foreground line-through">
                  {formatoSoles(pedido.costoEnvio)}
                </span>
              )}
              {formatoSoles(pedido.envio)}
            </dd>
          </div>
          {pedido.cupon && (
            <div className="flex justify-between text-aspire-indigo">
              <dt>Cupón</dt>
              <dd data-testid="cupon-pedido">{pedido.cupon.codigo}</dd>
            </div>
          )}
          <div className="flex justify-between border-t pt-1 text-base font-semibold">
            <dt>Total</dt>
            <dd data-testid="total-pedido">{formatoSoles(pedido.total)}</dd>
          </div>
        </dl>
      </Tarjeta>
    </div>
  );
}
