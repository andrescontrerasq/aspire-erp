import {
  obtenerPedido,
  esErrorDeNegocio,
  puedeEnAlgunLocal,
  textoDePagoDelPedido,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BotonAccion } from "@/componentes/boton-accion";
import { variantesBoton } from "@aspire/ui/button";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_CANAL_PEDIDO,
  NOMBRE_TIPO_COMPROBANTE,
  formatoFechaHora,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCancelarPedido, accionEnviarAPago } from "../acciones";
import { EstadoPedidoEtiqueta } from "../estado-pedido";
import { TiempoRestante } from "../tiempo-restante";
import { CopiarTexto } from "./copiar-texto";

export const metadata: Metadata = { title: "Pedido por mensaje" };

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

// Detalle de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 12; entrega C1a).
// Los botones dependen del estado y del permiso, pero `core` vuelve a verificar cada acción.
export default async function PaginaPedido({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.ver")) return <SinPermiso />;
  const { id } = await params;
  const crudo = await searchParams;
  const aviso = typeof crudo.aviso === "string" ? crudo.aviso.slice(0, 300) : null;

  let pedido;
  try {
    pedido = await obtenerPedido(actor, id);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "PEDIDO_NO_ENCONTRADO") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return <SinPermiso />;
    throw error;
  }
  const mensaje = await textoDePagoDelPedido(actor, id);

  const esPropio = pedido.atendidoPor === actor.id;
  const puedeCrear = puedeEnAlgunLocal(actor, "pedidos.crear");
  const puedeEnviar = puedeCrear && (actor.rol !== "ventas_online" || esPropio);
  const puedeCancelar = esPropio ? puedeCrear : puedeEnAlgunLocal(actor, "pedidos.cancelar");
  const sePuedeCancelar = ["nuevo", "esperando_pago", "vencido"].includes(pedido.estado);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/ventas/pedidos" className="hover:underline">
            Pedidos por mensaje
          </Link>{" "}
          / {pedido.numero}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-bold text-aspire-azul">{pedido.numero}</h1>
          <EstadoPedidoEtiqueta estado={pedido.estado} testId="estado-pedido" />
          {pedido.estado === "esperando_pago" && pedido.venceEn && (
            <TiempoRestante venceEn={pedido.venceEn.toISOString()} />
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {NOMBRE_CANAL_PEDIDO[pedido.canal]} · Atiende {pedido.atendidoPorNombre}
        </p>
      </div>

      {aviso && (
        <p
          className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          role="status"
          data-testid="aviso-pedido"
        >
          {aviso}
        </p>
      )}

      {pedido.estado === "nuevo" && puedeEnviar && (
        <Tarjeta titulo="Enviar a pago">
          <p className="mb-3 max-w-xl text-sm text-muted-foreground">
            Reserva el stock 3 horas y te da el mensaje para copiar en el chat. Después ya no se
            edita: para cambiar algo se cancela y se crea otro pedido.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            <BotonAccion accion={accionEnviarAPago.bind(null, pedido.id)} variante="default">
              Reservar y enviar a pago
            </BotonAccion>
            <Link
              href={`/ventas/pedidos/${pedido.id}/editar`}
              className={variantesBoton({ variant: "outline" })}
              data-testid="editar-pedido"
            >
              Editar
            </Link>
          </div>
        </Tarjeta>
      )}

      {mensaje && (
        <Tarjeta titulo="Mensaje para la cliente">
          <CopiarTexto texto={mensaje} />
        </Tarjeta>
      )}

      {pedido.estado === "vencido" && (
        <p
          className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800"
          data-testid="aviso-vencido"
        >
          La reserva venció y el stock se liberó. Si la cliente paga tarde, quien confirma los pagos
          puede reabrirlo.
        </p>
      )}
      {pedido.estado === "cancelado" && pedido.motivoCancelacion && (
        <p className="rounded-xl border bg-muted/40 p-3 text-sm" data-testid="motivo-cancelacion">
          Cancelado: {pedido.motivoCancelacion}
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Tarjeta titulo="Cliente y entrega">
          <dl className="grid gap-3">
            <Dato etiqueta="Cliente">
              {pedido.cliente
                ? `${pedido.cliente.nombre} (${pedido.cliente.numeroDocumento})`
                : "Sin elegir"}
            </Dato>
            <Dato etiqueta="Comprobante">{NOMBRE_TIPO_COMPROBANTE[pedido.tipoComprobante]}</Dato>
            <Dato etiqueta="Recibe">
              {pedido.nombre} · {pedido.telefono}
            </Dato>
            {pedido.entrega === "despacho" ? (
              <Dato etiqueta="Despacho">
                {pedido.direccion}, {pedido.distrito}
              </Dato>
            ) : (
              <Dato etiqueta="Recojo en">{pedido.localRecojoNombre}</Dato>
            )}
            <Dato etiqueta="Sale de">{pedido.almacenOrigenNombre}</Dato>
          </dl>
        </Tarjeta>

        <Tarjeta titulo="Historial">
          <ol className="space-y-2 text-sm" data-testid="historial">
            {pedido.historial.map((h, i) => (
              <li key={`${h.estado}-${String(i)}`} className="flex flex-wrap gap-x-2">
                <EstadoPedidoEtiqueta estado={h.estado} />
                <span className="text-muted-foreground">
                  {formatoFechaHora(h.fecha)} · {h.usuarioNombre ?? "Sistema"}
                </span>
              </li>
            ))}
          </ol>
        </Tarjeta>
      </div>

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
            <dd data-testid="total-productos">{formatoSoles(pedido.totales.productos)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Envío</dt>
            <dd data-testid="total-envio">{formatoSoles(pedido.totales.envio)}</dd>
          </div>
          <div className="flex justify-between border-t pt-1 text-base font-semibold">
            <dt>Total</dt>
            <dd data-testid="total-pedido">{formatoSoles(pedido.totales.total)}</dd>
          </div>
        </dl>
      </Tarjeta>

      {sePuedeCancelar && puedeCancelar && (
        <Tarjeta titulo="Cancelar el pedido">
          <FormularioAccion
            accion={accionCancelarPedido.bind(null, pedido.id)}
            boton="Cancelar pedido"
            variante="destructive"
          >
            <Campo
              id="motivo"
              etiqueta="Motivo"
              ayuda="Se guarda con tu nombre. Libera el stock reservado."
            >
              <textarea
                id="motivo"
                name="motivo"
                rows={2}
                maxLength={200}
                className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}
    </div>
  );
}
