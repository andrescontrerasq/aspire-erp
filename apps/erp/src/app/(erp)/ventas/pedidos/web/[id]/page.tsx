import {
  esErrorDeNegocio,
  localesPermitidos,
  obtenerPedidoWeb,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { SeriesDeLineas } from "@/componentes/campo-series";
import { estadoEnCaja } from "@aspire/core/cliente";
import { Input } from "@aspire/ui/input";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { EstadoComprobante } from "@/componentes/estado-comprobante";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_TIPO_COMPROBANTE,
  NOMBRE_TIPO_DOCUMENTO_IDENTIDAD,
  formatoFechaHora,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { EstadoPedidoEtiqueta } from "../../estado-pedido";
import {
  accionCancelarPedidoWebPagado,
  accionDespacharPedidoWeb,
  accionEntregarRecojoWeb,
} from "./acciones";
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
// Mientras espera el pago es de solo lectura (PW9): la reserva vence sola en 30 minutos. Ya pagado
// se despacha, se entrega el recojo o se cancela (docs/modulos/pago-web.md, 5.3; entrega 5.2b).
// Los botones salen según el permiso, pero cada acción la verifica `core` en el servidor.
// `core` autoriza la lectura: la encargada y la vendedora, solo los de su tienda.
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

  const ahora = new Date();
  const enLocal = (
    accion: "pedidos.despachar_tienda" | "pedidos.entregar_recojo",
    id: string | null,
  ) => {
    const locales = localesPermitidos(actor, accion, ahora);
    return locales === "todos" || (id !== null && locales.includes(id));
  };
  // Como `core`: de una tienda lo despacha su gente; del central, `pedidos.despachar`.
  const puedeDespachar =
    pedido.estado === "pagado" &&
    pedido.entrega === "despacho" &&
    (pedido.origen.tipoLocal === "tienda"
      ? enLocal("pedidos.despachar_tienda", pedido.origen.localId)
      : puedeEnAlgunLocal(actor, "pedidos.despachar", ahora));
  const puedeEntregar =
    pedido.estado === "pagado" &&
    pedido.entrega === "recojo" &&
    enLocal("pedidos.entregar_recojo", pedido.localRecojoId);
  const puedeCancelarPagado =
    pedido.estado === "pagado" && puedeEnAlgunLocal(actor, "pedidos.cancelar_pagado", ahora);
  const pagadoOSalio = pedido.estado === "pagado" || pedido.estado === "despachado";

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
        {pagadoOSalio ? (
          <p className="mt-2">
            <Link
              href={`/hojas/despacho-web/${pedido.id}`}
              target="_blank"
              className={variantesBoton({ variant: "outline", size: "sm" })}
              data-testid="hoja-despacho"
            >
              {pedido.entrega === "recojo" ? "Constancia de recojo" : "Hoja de despacho"}
            </Link>
          </p>
        ) : (
          <p
            className="mt-2 rounded-lg bg-muted px-3 py-2 text-sm"
            data-testid="aviso-solo-lectura"
          >
            Los pedidos de la tienda web no se editan desde aquí: la reserva vence sola si la
            clienta no paga, y el pago se confirma desde la tienda.
          </p>
        )}
      </div>

      {puedeDespachar && (
        <Tarjeta titulo="Despachar">
          <p className="mb-4 max-w-xl text-sm text-muted-foreground">
            Anota el courier o motorizado y su guía. La clienta recibe un correo con ellos.
          </p>
          <FormularioAccion
            accion={accionDespacharPedidoWeb.bind(null, pedido.id)}
            boton="Marcar como despachado"
          >
            <Campo id="courier" etiqueta="Courier o motorizado">
              <Input id="courier" name="courier" maxLength={80} />
            </Campo>
            <Campo id="guia" etiqueta="Número de guía">
              <Input id="guia" name="guia" maxLength={60} />
            </Campo>
            {pedido.seriesPorAsignar.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm">Escanea la serie de cada unidad que va en el paquete.</p>
                <SeriesDeLineas
                  lineas={pedido.seriesPorAsignar.map((l) => ({
                    skuId: l.skuId,
                    etiqueta: l.codigoSku,
                    cantidad: l.cantidad,
                  }))}
                />
              </div>
            )}
          </FormularioAccion>
        </Tarjeta>
      )}

      {puedeEntregar && (
        <Tarjeta titulo="Entregar el recojo">
          <p className="mb-3 max-w-xl text-sm text-muted-foreground">
            Márcalo cuando la clienta retire el pedido en {pedido.localRecojoNombre}.
          </p>
          {pedido.seriesPorAsignar.length > 0 ? (
            <FormularioAccion
              accion={accionEntregarRecojoWeb.bind(null, pedido.id)}
              boton="Marcar como entregado"
              className="space-y-4"
            >
              <p className="text-sm">Escanea la serie de cada unidad que se entrega.</p>
              <SeriesDeLineas
                lineas={pedido.seriesPorAsignar.map((l) => ({
                  skuId: l.skuId,
                  etiqueta: l.codigoSku,
                  cantidad: l.cantidad,
                }))}
              />
            </FormularioAccion>
          ) : (
            <BotonAccion accion={accionEntregarRecojoWeb.bind(null, pedido.id)} variante="default">
              Marcar como entregado
            </BotonAccion>
          )}
        </Tarjeta>
      )}

      {(pedido.pago ?? pedido.comprobante ?? pedido.despacho ?? pedido.recojo) && (
        <div className="grid gap-6 md:grid-cols-2">
          {pedido.pago && (
            <Tarjeta titulo="Pago">
              <dl className="grid gap-3" data-testid="datos-pago">
                <Dato etiqueta="Medio">Tarjeta, por la pasarela</Dato>
                <Dato etiqueta="Monto">{formatoSoles(pedido.total)}</Dato>
                <Dato etiqueta="Pagó">{formatoFechaHora(pedido.pago.pagadoEn)}</Dato>
              </dl>
            </Tarjeta>
          )}
          {pedido.comprobante && (
            <Tarjeta titulo="Comprobante">
              <dl className="grid gap-3" data-testid="datos-comprobante">
                <Dato etiqueta={NOMBRE_TIPO_COMPROBANTE[pedido.comprobante.tipo]}>
                  <span data-testid="numero-comprobante">{pedido.comprobante.numero}</span>{" "}
                  <EstadoComprobante
                    estado={estadoEnCaja(
                      pedido.comprobante.estadoSunat,
                      pedido.comprobante.porDarDeBaja,
                    )}
                  />
                </Dato>
                {pedido.comprobante.notasDeCredito.map((n) => (
                  <Dato key={n.id} etiqueta="Nota de crédito">
                    <span data-testid="numero-nota-credito">{n.numero}</span>{" "}
                    <EstadoComprobante estado={estadoEnCaja(n.estadoSunat, n.porDarDeBaja)} />
                  </Dato>
                ))}
              </dl>
            </Tarjeta>
          )}
          {pedido.despacho && (
            <Tarjeta titulo={pedido.entrega === "recojo" ? "Entrega del recojo" : "Despacho"}>
              <dl className="grid gap-3" data-testid="datos-despacho">
                {pedido.despacho.courier && (
                  <Dato etiqueta="Courier o motorizado">{pedido.despacho.courier}</Dato>
                )}
                {pedido.despacho.guia && (
                  <Dato etiqueta="Número de guía">{pedido.despacho.guia}</Dato>
                )}
                <Dato etiqueta="Salió">
                  {formatoFechaHora(pedido.despacho.despachadoEn)} ·{" "}
                  {pedido.despacho.despachadoPorNombre ?? "—"}
                </Dato>
              </dl>
            </Tarjeta>
          )}
          {pedido.recojo && pedido.estado === "pagado" && (
            <Tarjeta titulo="Plazo del recojo">
              <dl className="grid gap-3" data-testid="plazo-recojo">
                <Dato etiqueta="Fecha límite">
                  <span data-testid="recojo-cancela-en">
                    {formatoFechaHora(pedido.recojo.cancelaEn)}
                  </span>
                </Dato>
                <Dato etiqueta="Recordatorio a la clienta">
                  {pedido.recojo.recordatorioEnviadoEn
                    ? `Enviado el ${formatoFechaHora(pedido.recojo.recordatorioEnviadoEn)}`
                    : `Sale el ${formatoFechaHora(pedido.recojo.recordatorioEn)}`}
                </Dato>
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                Si no lo recoge, a esa hora el pedido se cancela solo: se emite la nota de crédito,
                el stock vuelve y el dinero se devuelve a su tarjeta.
              </p>
            </Tarjeta>
          )}
        </div>
      )}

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

      {puedeCancelarPagado && (
        <Tarjeta titulo="Cancelar pedido pagado">
          <p className="mb-4 max-w-xl text-sm text-muted-foreground" data-testid="explica-cancelar">
            Solo mientras el pedido no haya salido. Se emite una nota de crédito por el total (el
            comprobante queda anulado), el stock vuelve al almacén de salida y la pasarela devuelve
            el dinero a la tarjeta de la clienta; ese reembolso puede tardar hasta 15 días en verse.
            No se deshace.
          </p>
          <FormularioAccion
            accion={accionCancelarPedidoWebPagado.bind(null, pedido.id)}
            boton="Cancelar y devolver el dinero"
            variante="destructive"
            confirmar="¿Cancelas el pedido pagado? Se emite una nota de crédito, el stock vuelve y se devuelve el dinero a la tarjeta de la clienta. No se deshace."
          >
            <Campo
              id="motivo-cancelacion"
              etiqueta="Motivo"
              ayuda="Obligatorio. Queda en la auditoría con tu nombre."
            >
              <Input id="motivo-cancelacion" name="motivo" maxLength={300} />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}
    </div>
  );
}
