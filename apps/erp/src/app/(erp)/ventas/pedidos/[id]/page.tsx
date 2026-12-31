import {
  aprobacionesFaltantes,
  avisoAprobacionesPedido,
  esErrorDeNegocio,
  listarAprobacionesPedido,
  MOTIVO_PAGO_TARDIO_SIN_PUNTOS,
  MOTIVO_PAGO_TARDIO_SIN_STOCK,
  MOTIVO_PAGO_TARDIO_TIENDA_DESACTIVADA,
  obtenerPedido,
  puedeEnAlgunLocal,
  puntosParaPedido,
  textoDePagoDelPedido,
} from "@aspire/core";
import { SeriesDeLineas } from "@/componentes/campo-series";
import { estadoEnCaja } from "@aspire/core/cliente";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BotonAccion } from "@/componentes/boton-accion";
import { Refrescar } from "@/componentes/refrescar";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { EstadoComprobante } from "@/componentes/estado-comprobante";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_CANAL_PEDIDO,
  NOMBRE_TIPO_COMPROBANTE,
  formatoFechaHora,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionCancelarPedido,
  accionCancelarPedidoPagado,
  accionConfirmarPago,
  accionDespacharPedido,
  accionEntregarRecojo,
  accionEnviarAPago,
  accionPedirAprobacion,
  accionReabrirYConfirmar,
} from "../acciones";
import { EstadoPedidoEtiqueta } from "../estado-pedido";
import { TiempoRestante } from "../tiempo-restante";
import { CopiarTexto } from "./copiar-texto";
import { MarcarAprobacionesVistas } from "./marcar-aprobaciones-vistas";
import { PuntosPedido } from "./puntos-pedido";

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
  const [mensaje, sinVer] = await Promise.all([
    textoDePagoDelPedido(actor, id),
    // Respuestas a lo que pidió quien abre el pedido y que aún no vio (entrega 2.3).
    avisoAprobacionesPedido(actor, { pedidos: [pedido.id] }),
  ]);
  // Las aprobaciones de descuento y bajo costo solo importan mientras el pedido es nuevo.
  const [solicitudes, faltantes] =
    pedido.estado === "nuevo"
      ? await Promise.all([listarAprobacionesPedido(actor, id), aprobacionesFaltantes(actor, id)])
      : [[], []];
  const faltaPedir = faltantes.some((f) => f.estado === "sin_pedir");
  // Los puntos del cliente mientras el pedido es nuevo (puntos.md, entrega 7.1d-c).
  const puntos = pedido.estado === "nuevo" ? await puntosParaPedido(actor, pedido.id) : null;

  const esPropio = pedido.atendidoPor === actor.id;
  const puedeCrear = puedeEnAlgunLocal(actor, "pedidos.crear");
  const puedeEnviar = puedeCrear && (actor.rol !== "ventas_online" || esPropio);
  const puedeCancelar = esPropio ? puedeCrear : puedeEnAlgunLocal(actor, "pedidos.cancelar");
  const sePuedeCancelar = ["nuevo", "esperando_pago", "vencido"].includes(pedido.estado);
  const ahora = new Date();
  const reservaVencida =
    pedido.estado === "vencido" ||
    (pedido.estado === "esperando_pago" &&
      pedido.venceEn !== null &&
      pedido.venceEn.getTime() <= ahora.getTime());
  // Quien atendió el chat no confirma su propio cobro (core lo vuelve a exigir).
  const puedeConfirmar =
    puedeEnAlgunLocal(actor, "pedidos.confirmar_pago") && pedido.atendidoPor !== actor.id;
  const puedeDespachar =
    puedeEnAlgunLocal(actor, "pedidos.despachar") &&
    pedido.estado === "pagado" &&
    pedido.entrega === "despacho";
  const puedeEntregar =
    puedeEnAlgunLocal(actor, "pedidos.entregar_recojo") &&
    pedido.estado === "pagado" &&
    pedido.entrega === "recojo";
  const puedeCancelarPagado =
    puedeEnAlgunLocal(actor, "pedidos.cancelar_pagado") && pedido.estado === "pagado";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {sinVer && <MarcarAprobacionesVistas pedidoId={pedido.id} />}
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
          {pedido.estado === "esperando_pago" && pedido.venceEn && (
            <TiempoRestante venceEn={pedido.venceEn.toISOString()} />
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {NOMBRE_CANAL_PEDIDO[pedido.canal]} · Atiende {pedido.atendidoPorNombre}
        </p>
        {(pedido.estado === "pagado" || pedido.estado === "despachado") && (
          <p className="mt-2 flex flex-wrap gap-2">
            <Link
              href={`/hojas/despacho/${pedido.id}`}
              target="_blank"
              className={variantesBoton({ variant: "outline", size: "sm" })}
              data-testid="hoja-despacho"
            >
              {pedido.entrega === "recojo" ? "Constancia de recojo" : "Hoja de despacho"}
            </Link>
            {pedido.comprobante?.ventaId && (
              <a
                href={`/hojas/ticket/${pedido.comprobante.ventaId}?pedido=${pedido.id}`}
                className={variantesBoton({ variant: "outline", size: "sm" })}
                data-testid="ver-comprobante"
              >
                {pedido.comprobante.tipo === "01" ? "Ver factura" : "Ver boleta"}
              </a>
            )}
          </p>
        )}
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

      {pedido.estado === "nuevo" && (solicitudes.length > 0 || faltantes.length > 0) && (
        <Tarjeta titulo="Aprobaciones">
          {faltantes.some((f) => f.estado === "pendiente") && <Refrescar cadaMs={10_000} />}
          <p className="mb-3 max-w-xl text-sm text-muted-foreground">
            Un descuento sobre el tope o una venta bajo costo necesita que lo apruebe una encargada
            o el admin antes de reservar. Vale mientras no cambies la línea.
          </p>
          <ul className="mb-3 space-y-2 text-sm" data-testid="aprobaciones-pedido">
            {solicitudes.map((a) => {
              const linea = pedido.lineas.find((l) => l.skuId === a.skuId);
              return (
                <li
                  key={a.id}
                  className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border p-2"
                  data-testid={`aprobacion-${a.estado}`}
                >
                  <span>
                    <span className="font-semibold">{linea?.descripcion ?? "Producto"}</span>{" "}
                    <span className="text-muted-foreground">
                      {a.tipo === "venta_bajo_costo" ? "Bajo costo" : "Descuento sobre el tope"}
                    </span>
                  </span>
                  <span className="text-right">
                    {a.estado === "aprobada" && !a.vale && (
                      <span className="font-semibold text-amber-800">
                        Ya no vale: se editó la línea
                      </span>
                    )}
                    {a.estado === "aprobada" && a.vale && (
                      <span className="font-semibold text-emerald-700">
                        Aprobada por {a.aprobadoPorNombre}
                      </span>
                    )}
                    {a.estado === "pendiente" && (
                      <span className="font-semibold text-amber-800">Esperando respuesta</span>
                    )}
                    {a.estado === "rechazada" && (
                      <span className="font-semibold text-destructive">
                        Rechazada por {a.aprobadoPorNombre}
                        {a.motivo ? `: ${a.motivo}` : ""}
                      </span>
                    )}
                    {a.estado === "vencida" && (
                      <span className="font-semibold text-muted-foreground">Venció</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {puedeEnviar && faltaPedir && (
            <div data-testid="pedir-aprobacion">
              <BotonAccion accion={accionPedirAprobacion.bind(null, pedido.id)} variante="outline">
                Pedir aprobación
              </BotonAccion>
            </div>
          )}
          {puedeEnviar && !faltaPedir && faltantes.length > 0 && (
            <p className="text-sm font-semibold text-amber-800" data-testid="esperando-aprobacion">
              Esperando que respondan. La página se actualiza sola.
            </p>
          )}
        </Tarjeta>
      )}

      {puntos && (
        <PuntosPedido
          pedidoId={pedido.id}
          puntos={puntos}
          edita={puedeEnviar}
          inscribe={puedeEnAlgunLocal(actor, "puntos.inscribir")}
          canjea={puedeEnAlgunLocal(actor, "puntos.canjear")}
        />
      )}

      {pedido.estado === "nuevo" && puedeEnviar && (
        <Tarjeta titulo="Enviar a pago">
          <p className="mb-3 max-w-xl text-sm text-muted-foreground">
            Reserva el stock 3 horas y te da el mensaje para copiar en el chat. Después ya no se
            edita: para cambiar algo se cancela y se crea otro pedido.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            {faltantes.length > 0 ? (
              <Button type="button" disabled data-testid="enviar-bloqueado">
                Reservar y enviar a pago
              </Button>
            ) : (
              <BotonAccion accion={accionEnviarAPago.bind(null, pedido.id)} variante="default">
                Reservar y enviar a pago
              </BotonAccion>
            )}
            <Link
              href={`/ventas/pedidos/${pedido.id}/editar`}
              className={variantesBoton({ variant: "outline" })}
              data-testid="editar-pedido"
            >
              Editar
            </Link>
          </div>
          {faltantes.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Primero hace falta la aprobación de lo que está arriba.
            </p>
          )}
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
          {pedido.motivoCancelacion === MOTIVO_PAGO_TARDIO_SIN_STOCK &&
            ". La cliente pagó tarde y el stock ya no alcanzaba: devuélvele el dinero fuera del ERP."}
          {pedido.motivoCancelacion === MOTIVO_PAGO_TARDIO_TIENDA_DESACTIVADA &&
            ". La cliente pagó tarde y la tienda ya estaba desactivada: devuélvele el dinero fuera del ERP."}
          {pedido.motivoCancelacion === MOTIVO_PAGO_TARDIO_SIN_PUNTOS &&
            ". La cliente pagó tarde y sus puntos ya no alcanzaban para el canje: devuélvele el dinero fuera del ERP."}
        </p>
      )}

      {(pedido.estado === "esperando_pago" || pedido.estado === "vencido") && puedeConfirmar && (
        <Tarjeta titulo={reservaVencida ? "Pago tardío" : "Confirmar el pago"}>
          <p className="mb-4 max-w-xl text-sm text-muted-foreground">
            {reservaVencida
              ? "La reserva venció. Se intenta reservar de nuevo: si alcanza, se confirma el pago; si no, el pedido se cancela y el dinero se devuelve fuera del ERP."
              : "Revisa el abono en la aplicación o el extracto de la cuenta de la empresa, no en la captura de la cliente. El monto debe ser exacto."}
          </p>
          <FormularioAccion
            accion={(reservaVencida ? accionReabrirYConfirmar : accionConfirmarPago).bind(
              null,
              pedido.id,
            )}
            boton={reservaVencida ? "Reabrir y confirmar" : "Confirmar pago"}
            confirmar={`¿Confirmas el pago de ${formatoSoles(pedido.totales.total)}? Se emite el comprobante y sale el stock.`}
          >
            <CamposDelPago total={pedido.totales.total} />
          </FormularioAccion>
        </Tarjeta>
      )}

      {puedeDespachar && (
        <Tarjeta titulo="Despachar">
          <FormularioAccion
            accion={accionDespacharPedido.bind(null, pedido.id)}
            boton="Marcar como despachado"
          >
            <Campo id="courier" etiqueta="Courier o motorizado">
              <Input id="courier" name="courier" maxLength={80} />
            </Campo>
            <Campo id="guia" etiqueta="Número de guía">
              <Input id="guia" name="guia" maxLength={80} />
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
            Márcalo cuando la cliente retire el pedido en {pedido.localRecojoNombre}.
          </p>
          {pedido.seriesPorAsignar.length > 0 ? (
            <FormularioAccion
              accion={accionEntregarRecojo.bind(null, pedido.id)}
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
            <BotonAccion accion={accionEntregarRecojo.bind(null, pedido.id)} variante="default">
              Marcar como entregado
            </BotonAccion>
          )}
        </Tarjeta>
      )}

      {(pedido.pago ?? pedido.comprobante ?? pedido.despacho) && (
        <div className="grid gap-6 md:grid-cols-2">
          {pedido.pago && (
            <Tarjeta titulo="Pago">
              <dl className="grid gap-3" data-testid="datos-pago">
                <Dato etiqueta="Medio">{pedido.pago.medio === "yape" ? "Yape" : "Plin"}</Dato>
                <Dato etiqueta="Número de operación">{pedido.pago.numeroOperacion}</Dato>
                <Dato etiqueta="Monto">{formatoSoles(pedido.pago.monto)}</Dato>
                <Dato etiqueta="Pagó">{formatoFechaHora(pedido.pago.pagadoEn)}</Dato>
                <Dato etiqueta="Confirmó">
                  {pedido.pago.confirmadoPorNombre ?? "Automático"} ·{" "}
                  {formatoFechaHora(pedido.pago.confirmadoEn)}
                </Dato>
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
        </div>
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
                    {l.descuentoMotivo === "cupon" && pedido.cupon && (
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
            <dd data-testid="total-productos">{formatoSoles(pedido.totales.productos)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Envío</dt>
            <dd data-testid="total-envio">
              {pedido.totales.descuentoEnvio !== "0.00" && (
                <span className="mr-2 text-xs text-muted-foreground line-through">
                  {formatoSoles(pedido.totales.envioBruto)}
                </span>
              )}
              {formatoSoles(pedido.totales.envio)}
            </dd>
          </div>
          {pedido.cupon && (
            <div className="flex justify-between text-aspire-indigo">
              <dt>Cupón</dt>
              <dd data-testid="cupon-pedido">{pedido.cupon.codigo}</dd>
            </div>
          )}
          {pedido.canjePuntos && (
            <div className="flex justify-between text-aspire-indigo">
              <dt>Canje de puntos ({pedido.canjePuntos.puntos.toLocaleString("es-PE")})</dt>
              <dd data-testid="canje-puntos-pedido">−{formatoSoles(pedido.canjePuntos.monto)}</dd>
            </div>
          )}
          <div className="flex justify-between border-t pt-1 text-base font-semibold">
            <dt>Total</dt>
            <dd data-testid="total-pedido">{formatoSoles(pedido.totales.total)}</dd>
          </div>
        </dl>
      </Tarjeta>

      {puedeCancelarPagado && (
        <Tarjeta titulo="Cancelar con reembolso">
          <p className="mb-4 max-w-xl text-sm text-muted-foreground">
            Para un pedido pagado que todavía no salió: se emite una nota de crédito que anula el
            comprobante y el stock vuelve al almacén. El dinero se devuelve a la cliente fuera del
            ERP, por Yape o Plin; aquí solo se anota.
          </p>
          <FormularioAccion
            accion={accionCancelarPedidoPagado.bind(null, pedido.id)}
            boton="Cancelar y emitir la nota de crédito"
            variante="destructive"
            confirmar="¿Cancelas el pedido pagado? Se emite una nota de crédito y no se deshace."
          >
            <Campo id="motivo-reembolso" etiqueta="Motivo">
              <Input id="motivo-reembolso" name="motivo" maxLength={200} />
            </Campo>
            <Campo id="medio-reembolso" etiqueta="Reembolso por">
              <Selector id="medio-reembolso" name="medio" defaultValue={pedido.pago?.medio}>
                <option value="yape">Yape</option>
                <option value="plin">Plin</option>
              </Selector>
            </Campo>
            <Campo id="operacion-reembolso" etiqueta="Número de operación del reembolso">
              <Input id="operacion-reembolso" name="numeroOperacion" maxLength={40} />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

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

/** Medio, número de operación, monto y fecha del pago que la persona leyó en la cuenta. */
function CamposDelPago({ total }: { total: string }) {
  return (
    <>
      <Campo id="medio" etiqueta="Medio">
        <Selector id="medio" name="medio" defaultValue="yape">
          <option value="yape">Yape</option>
          <option value="plin">Plin</option>
        </Selector>
      </Campo>
      <Campo id="numeroOperacion" etiqueta="Número de operación">
        <Input id="numeroOperacion" name="numeroOperacion" maxLength={40} />
      </Campo>
      <Campo id="monto" etiqueta="Monto pagado (S/)" ayuda="Debe ser igual al total del pedido.">
        <Input id="monto" name="monto" inputMode="decimal" defaultValue={total} maxLength={12} />
      </Campo>
      <Campo id="pagadoEn" etiqueta="Fecha y hora del pago" ayuda="Hora de Lima. Vacío = ahora.">
        <Input id="pagadoEn" name="pagadoEn" type="datetime-local" />
      </Campo>
    </>
  );
}
