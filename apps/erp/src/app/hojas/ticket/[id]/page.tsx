import { comparar, esErrorDeNegocio, leerTicket, monto, type Ticket } from "@aspire/core";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { svgCodigoComprobante } from "@/servidor/codigo-barras";
import { requerirSesion } from "@/servidor/sesion";
import { AccionesTicket } from "./imprimir";

export const metadata: Metadata = { title: "Ticket" };

/**
 * Rollo de 80 mm: unos 72 mm imprimibles, página del alto del contenido y sin márgenes.
 * Estático, pero va en un <style> con el nonce de la CSP porque `@page` no sale de Tailwind.
 */
const ESTILOS = `
@page { size: 80mm auto; margin: 0; }
.ticket {
  width: 72mm; margin: 0 auto; padding: 3mm 0 6mm; box-sizing: border-box;
  background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif;
  font-size: 8.5pt; line-height: 1.25;
}
.ticket .centro { text-align: center; }
.ticket .fuerte { font-weight: 700; }
.ticket .grande { font-size: 11pt; font-weight: 700; }
.ticket .separador { border-top: 1px dashed #000; margin: 2mm 0; }
.ticket .fila { display: flex; justify-content: space-between; gap: 2mm; }
.ticket .fila > :last-child { text-align: right; white-space: nowrap; }
.ticket .marca { border: 1.5px solid #000; padding: 1mm; margin: 2mm 0; text-align: center; font-weight: 700; }
.ticket .politica { font-size: 7pt; }
.ticket .politica li { margin-bottom: 0.8mm; }
.ticket .codigo { width: 52mm; margin: 2mm auto 1mm; }
.ticket .codigo svg { display: block; width: 100%; height: auto; }
@media screen {
  .ticket { box-shadow: 0 0 0 1px #d1d5db; padding: 4mm; width: 80mm; }
}
@media print {
  .no-imprimir { display: none !important; }
  html, body { margin: 0; padding: 0; background: #fff; }
}
`;

const NOMBRE_COMPROBANTE = { "01": "FACTURA ELECTRÓNICA", "03": "BOLETA DE VENTA ELECTRÓNICA" };
const NOMBRE_DOCUMENTO: Record<string, string> = {
  "1": "DNI",
  "4": "Carné de extranjería",
  "6": "RUC",
  "7": "Pasaporte",
};

const positivo = (valor: string) => comparar(monto(valor), monto("0")) > 0;

function Fila({
  izquierda,
  derecha,
  testId,
}: {
  izquierda: string;
  derecha: string;
  testId?: string;
}) {
  return (
    <div className="fila" data-testid={testId}>
      <span>{izquierda}</span>
      <span>{derecha}</span>
    </div>
  );
}

const numeroDe = (t: Ticket) => `${t.comprobante.serie}-${String(t.comprobante.correlativo)}`;

function VistaTicket({ t, codigo }: { t: Ticket; codigo: string }) {
  const numero = numeroDe(t);
  const efectivo = t.pagos.find((p) => p.medio === "efectivo");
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
      <p className="marca">SIN VALOR TRIBUTARIO</p>
      {t.anulada && <p className="marca">VENTA ANULADA</p>}
      <Fila izquierda="Fecha" derecha={formatoFechaHora(t.fecha)} />
      <Fila izquierda="Caja" derecha={t.cajaNombre} />
      <Fila izquierda="Cajero(a)" derecha={t.cobro} />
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
        </div>
      ))}
      <div className="separador" />
      {positivo(t.gravada) && <Fila izquierda="Op. gravada" derecha={formatoSoles(t.gravada)} />}
      {positivo(t.exonerada) && (
        <Fila izquierda="Op. exonerada" derecha={formatoSoles(t.exonerada)} />
      )}
      {positivo(t.inafecta) && <Fila izquierda="Op. inafecta" derecha={formatoSoles(t.inafecta)} />}
      <Fila izquierda="IGV 18 %" derecha={formatoSoles(t.igv)} />
      {positivo(t.descuento) && (
        <Fila izquierda="Descuentos" derecha={`−${formatoSoles(t.descuento)}`} />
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
      <div className="separador" />
      <p className="fuerte">Cambios y devoluciones</p>
      <ul className="politica">
        {t.politica.map((linea) => (
          <li key={linea}>{linea}</li>
        ))}
      </ul>
      <div className="separador" />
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
 * cobrar) abre la impresión sola. Lo autoriza `core` (`comprobantes.ver` en la tienda).
 */
export default async function HojaTicket({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ imprimir?: string | string[]; desde?: string | string[] }>;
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
  const desdeTurno = consulta.desde === "turno";
  const vuelto = ticket.pagos.find((p) => p.medio === "efectivo")?.vuelto ?? null;

  return (
    <main className="min-h-dvh bg-white">
      <style nonce={nonce}>{ESTILOS}</style>
      <div className="no-imprimir mx-auto flex max-w-xl flex-col items-center gap-4 p-6">
        <p className="text-sm text-muted-foreground" data-testid="venta-registrada">
          {desdeTurno ? "Ticket de la venta" : "Venta registrada"}: {ticket.comprobante.serie}-
          {String(ticket.comprobante.correlativo)} por {formatoSoles(ticket.total)}.
        </p>
        {!desdeTurno && vuelto && positivo(vuelto) && (
          <p
            className="font-display text-3xl font-bold text-aspire-azul"
            data-testid="vuelto-pantalla"
          >
            Vuelto {formatoSoles(vuelto)}
          </p>
        )}
        <AccionesTicket alAbrir={alAbrir} desdeTurno={desdeTurno} />
      </div>
      <VistaTicket t={ticket} codigo={svgCodigoComprobante(numeroDe(ticket))} />
    </main>
  );
}
