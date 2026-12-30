import { comparar, esErrorDeNegocio, leerTicket, monto, type Ticket } from "@aspire/core";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { svgCodigoComprobante, svgQrComprobante } from "@/servidor/codigo-barras";
import { requerirSesion } from "@/servidor/sesion";
import { ESTILOS_ROLLO, Fila, NOMBRE_DOCUMENTO } from "../../rollo";
import { AccionesTicket } from "./imprimir";

export const metadata: Metadata = { title: "Ticket" };

const NOMBRE_COMPROBANTE = { "01": "FACTURA ELECTRÓNICA", "03": "BOLETA DE VENTA ELECTRÓNICA" };

/**
 * Leyenda de la representación impresa. BORRADOR: el texto final se confirma con el contador
 * (facturacion.md, pregunta 12).
 */
const LEYENDA = {
  "01": "Representación impresa de la FACTURA ELECTRÓNICA.",
  "03": "Representación impresa de la BOLETA DE VENTA ELECTRÓNICA.",
};

const positivo = (valor: string) => comparar(monto(valor), monto("0")) > 0;

const numeroDe = (t: Ticket) => `${t.comprobante.serie}-${String(t.comprobante.correlativo)}`;

/**
 * Lo que el ticket dice de SUNAT bajo el número (facturacion.md, sección 8, E1). `por_informar`:
 * boleta que espera el resumen diario; sale con su QR y su hash (2026-12-30).
 */
function AvisoSunat({ t }: { t: Ticket }) {
  switch (t.sunat.estado) {
    case "aceptado":
    case "observado":
    case "por_dar_de_baja":
    case "por_informar":
      return null;
    case "en_proceso":
      return (
        <div className="marca" data-testid="ticket-en-proceso">
          <p>COMPROBANTE EN PROCESO</p>
          <p className="detalle">
            Válido como constancia de pago. El comprobante electrónico se emite en minutos.
          </p>
          {t.sunat.correo && <p className="detalle">Te llegará a {t.sunat.correo}</p>}
        </div>
      );
    case "rechazado":
      return (
        <div className="marca" data-testid="ticket-rechazado">
          <p>CONSTANCIA DE PAGO</p>
          <p className="detalle">Comprobante rechazado por SUNAT: la tienda lo regulariza.</p>
        </div>
      );
    case "de_baja":
      return (
        <div className="marca" data-testid="ticket-de-baja">
          <p>CONSTANCIA DE PAGO</p>
          <p className="detalle">Comprobante dado de baja ante SUNAT.</p>
        </div>
      );
  }
}

function VistaTicket({ t, codigo, qr }: { t: Ticket; codigo: string; qr: string | null }) {
  const numero = numeroDe(t);
  const efectivo = t.pagos.find((p) => p.medio === "efectivo");
  // La ley pide mostrar cuántas bolsas y cuánto impuesto (bolsas.md, sección 2).
  const bolsas = t.lineas.reduce(
    (suma, l) => (positivo(l.impuestoBolsas) ? suma + l.cantidad : suma),
    0,
  );
  return (
    <article className="ticket" data-testid="ticket">
      <div className="centro">
        <p className="grande">{t.empresa?.nombreComercial ?? t.empresa?.razonSocial ?? "Aspire"}</p>
        {t.empresa && (
          <>
            <p>{t.empresa.razonSocial}</p>
            <p>RUC {t.empresa.ruc}</p>
            <p>{t.empresa.direccionFiscal}</p>
          </>
        )}
        <p>
          {t.local.nombre} · {t.local.direccion}
        </p>
      </div>
      <div className="separador" />
      <div className="centro">
        <p className="fuerte">{NOMBRE_COMPROBANTE[t.comprobante.tipo]}</p>
        <p className="grande" data-testid="ticket-numero">
          {numero}
        </p>
      </div>
      <AvisoSunat t={t} />
      {t.anulada && <p className="marca">VENTA ANULADA</p>}
      <Fila izquierda="Fecha" derecha={formatoFechaHora(t.fecha)} />
      {t.cajaNombre !== null && (
        <>
          <Fila izquierda="Caja" derecha={t.cajaNombre} />
          <Fila izquierda="Cajero(a)" derecha={t.cobro} />
        </>
      )}
      <Fila izquierda="Atendió" derecha={t.atendio} testId="ticket-atendio" />
      <div className="separador" />
      <p>
        <span className="fuerte">Cliente:</span> {t.cliente.nombre}
      </p>
      {t.cliente.tipoDocumento !== "0" && (
        <p>
          {NOMBRE_DOCUMENTO[t.cliente.tipoDocumento] ?? "Documento"} {t.cliente.numeroDocumento}
        </p>
      )}
      {t.cliente.direccion && <p>{t.cliente.direccion}</p>}
      <div className="separador" />
      {t.lineas.map((l, i) => (
        <div key={i} className="mb-1" data-testid="ticket-linea">
          <p>{l.descripcion}</p>
          <Fila
            izquierda={`${String(l.cantidad)} × ${formatoSoles(l.precioUnitario)}`}
            derecha={formatoSoles(l.total)}
          />
          {positivo(l.descuento) && (
            <Fila izquierda="  Descuento" derecha={`−${formatoSoles(l.descuento)}`} />
          )}
          {l.series.length > 0 && (
            <p data-testid="ticket-linea-series">
              {l.series.length === 1 ? "Serie" : "Series"}: {l.series.join(", ")}
            </p>
          )}
          {positivo(l.impuestoBolsas) && (
            <p data-testid="ticket-linea-icbper">Incluye ICBPER {formatoSoles(l.impuestoBolsas)}</p>
          )}
        </div>
      ))}
      <div className="separador" />
      {positivo(t.gravada) && <Fila izquierda="Op. gravada" derecha={formatoSoles(t.gravada)} />}
      {positivo(t.exonerada) && (
        <Fila izquierda="Op. exonerada" derecha={formatoSoles(t.exonerada)} />
      )}
      {positivo(t.inafecta) && <Fila izquierda="Op. inafecta" derecha={formatoSoles(t.inafecta)} />}
      <Fila izquierda="IGV 18 %" derecha={formatoSoles(t.igv)} />
      {positivo(t.impuestoBolsas) && (
        <Fila
          izquierda={`ICBPER (${String(bolsas)} ${bolsas === 1 ? "bolsa" : "bolsas"})`}
          derecha={formatoSoles(t.impuestoBolsas)}
          testId="ticket-icbper"
        />
      )}
      {positivo(t.descuento) && (
        <Fila
          izquierda={t.cupon ? `Descuentos (cupón ${t.cupon})` : "Descuentos"}
          derecha={`−${formatoSoles(t.descuento)}`}
        />
      )}
      {t.canjePuntos && (
        <Fila
          izquierda={`Canje de puntos (${String(t.canjePuntos.puntos)})`}
          derecha={`−${formatoSoles(t.canjePuntos.monto)}`}
          testId="ticket-canje-puntos"
        />
      )}
      <div className="fila grande" data-testid="ticket-total">
        <span>TOTAL</span>
        <span>{formatoSoles(t.total)}</span>
      </div>
      <div className="separador" />
      {t.pagos.map((p, i) =>
        p.medio === "efectivo" ? (
          <Fila
            key={i}
            izquierda="Efectivo recibido"
            derecha={formatoSoles(p.recibido ?? p.monto)}
            testId="ticket-pago"
          />
        ) : (
          <Fila
            key={i}
            izquierda={`${NOMBRE_MEDIO_PAGO[p.medio]}${p.notaCredito ? ` ${p.notaCredito}` : ""}${p.numeroOperacion ? ` (op. ${p.numeroOperacion})` : ""}`}
            derecha={formatoSoles(p.monto)}
            testId="ticket-pago"
          />
        ),
      )}
      {efectivo?.vuelto && positivo(efectivo.vuelto) && (
        <Fila izquierda="Vuelto" derecha={formatoSoles(efectivo.vuelto)} testId="ticket-vuelto" />
      )}
      {t.puntosGanados && (
        <p data-testid="ticket-puntos-ganados">
          Ganaste {t.puntosGanados.puntos} puntos. Podrás usarlos desde el{" "}
          {formatoFechaHora(t.puntosGanados.disponibleDesde)}.
        </p>
      )}
      <div className="separador" />
      <p className="fuerte">Cambios y devoluciones</p>
      <ul className="politica">
        {t.politica.map((linea) => (
          <li key={linea}>{linea}</li>
        ))}
      </ul>
      <div className="separador" />
      {qr && t.sunat.hash && (
        <>
          <div
            className="qr"
            data-testid="ticket-qr"
            // SVG generado en el servidor por bwip-js con la cadena que devolvió Nubefact.
            dangerouslySetInnerHTML={{ __html: qr }}
          />
          <p className="hash" data-testid="ticket-hash">
            Hash: {t.sunat.hash}
          </p>
          <p className="centro">{LEYENDA[t.comprobante.tipo]}</p>
          {t.sunat.correo && (
            <p className="centro">
              {t.sunat.estado === "por_informar" ? "Te llegará a" : "Enviado a"} {t.sunat.correo}
            </p>
          )}
          <div className="separador" />
        </>
      )}
      <div
        className="codigo"
        data-testid="ticket-codigo"
        // SVG generado en el servidor por bwip-js a partir del número del comprobante.
        dangerouslySetInnerHTML={{ __html: codigo }}
      />
      <p className="centro">Para cambios, presenta este ticket.</p>
      <div className="separador" />
      <p className="centro fuerte">¡Gracias por tu compra!</p>
    </article>
  );
}

/**
 * Ticket de la venta para la ticketera de 80 mm (pos.md, sección 6). Con `?imprimir=1` (al
 * cobrar) abre la impresión sola. Lo autoriza `core` (`comprobantes.ver` en la tienda, o ver el
 * pedido por chat del que nació la venta).
 */
export default async function HojaTicket({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    imprimir?: string | string[];
    desde?: string | string[];
    pedido?: string | string[];
  }>;
}) {
  const { actor } = await requerirSesion();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const ticket = await leerTicket(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "VENTA_NO_EXISTE") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  });
  if (!ticket) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const consulta = await searchParams;
  const alAbrir = consulta.imprimir === "1";
  // Desde una lista (no al cobrar): sin vuelto ni avisos de caja y con el botón para volver.
  const pedido = z.uuid().safeParse(consulta.pedido);
  const volver = pedido.success
    ? { href: `/ventas/pedidos/${pedido.data}`, etiqueta: "Pedido", testId: "volver-pedido" }
    : consulta.desde === "turno"
      ? { href: "/caja/ventas", etiqueta: "Ventas del turno", testId: "volver-ventas-turno" }
      : consulta.desde === "comprobantes"
        ? { href: "/ventas/comprobantes", etiqueta: "Comprobantes", testId: "volver-comprobantes" }
        : null;
  const desdeLista = volver !== null;
  const vuelto = ticket.pagos.find((p) => p.medio === "efectivo")?.vuelto ?? null;

  return (
    <main className="min-h-dvh bg-white">
      <style nonce={nonce}>{ESTILOS_ROLLO}</style>
      <div className="no-imprimir mx-auto flex max-w-xl flex-col items-center gap-4 p-6">
        <p className="text-sm text-muted-foreground" data-testid="venta-registrada">
          {desdeLista ? "Ticket de la venta" : "Venta registrada"}: {ticket.comprobante.serie}-
          {String(ticket.comprobante.correlativo)} por {formatoSoles(ticket.total)}.
        </p>
        {!desdeLista && vuelto && positivo(vuelto) && (
          <p
            className="font-display text-3xl font-bold text-aspire-azul"
            data-testid="vuelto-pantalla"
          >
            Vuelto {formatoSoles(vuelto)}
          </p>
        )}
        {!desdeLista && ticket.sunat.estado === "en_proceso" && (
          <p
            className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="aviso-en-proceso"
          >
            Comprobante en proceso: reimprímelo desde «Ventas del turno» cuando esté aceptado.
          </p>
        )}
        <AccionesTicket alAbrir={alAbrir} volver={volver} />
      </div>
      <VistaTicket
        t={ticket}
        codigo={svgCodigoComprobante(numeroDe(ticket))}
        qr={ticket.sunat.qrCadena ? svgQrComprobante(ticket.sunat.qrCadena) : null}
      />
    </main>
  );
}
