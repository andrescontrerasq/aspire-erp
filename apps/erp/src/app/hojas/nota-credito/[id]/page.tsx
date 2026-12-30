import {
  comparar,
  esErrorDeNegocio,
  leerHojaNotaCredito,
  monto,
  type HojaNotaCredito,
} from "@aspire/core";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, NOMBRE_MEDIO_PAGO, ultimoDiaDeSaldo } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { svgCodigoComprobante, svgQrComprobante } from "@/servidor/codigo-barras";
import { requerirSesion } from "@/servidor/sesion";
import { ESTILOS_ROLLO, Fila, NOMBRE_DOCUMENTO } from "../../rollo";
import { AccionesNota } from "./imprimir";

export const metadata: Metadata = { title: "Nota de crédito" };

const NOMBRE_REFERENCIA = { "01": "Factura", "03": "Boleta" };
/** Catálogo SUNAT 09. */
const NOMBRE_MOTIVO_NOTA = {
  "01": "Anulación de la operación",
  "06": "Devolución total",
  "07": "Devolución por ítem",
};

const positivo = (valor: string) => comparar(monto(valor), monto("0")) > 0;

function VistaNota({ n, codigo, qr }: { n: HojaNotaCredito; codigo: string; qr: string | null }) {
  const valida = qr !== null && n.sunat.hash !== null;
  return (
    <article className="ticket" data-testid="nota-credito">
      <div className="centro">
        <p className="grande">{n.empresa?.nombreComercial ?? n.empresa?.razonSocial ?? "Aspire"}</p>
        {n.empresa && (
          <>
            <p>{n.empresa.razonSocial}</p>
            <p>RUC {n.empresa.ruc}</p>
            <p>{n.empresa.direccionFiscal}</p>
          </>
        )}
        <p>
          {n.local.nombre} · {n.local.direccion}
        </p>
      </div>
      <div className="separador" />
      <div className="centro">
        <p className="fuerte">NOTA DE CRÉDITO ELECTRÓNICA</p>
        <p className="grande" data-testid="nota-numero">
          {n.numero}
        </p>
      </div>
      {!valida && (
        <p className="marca" data-testid="nota-sin-valor">
          SIN VALOR TRIBUTARIO
        </p>
      )}
      <Fila izquierda="Fecha" derecha={formatoFechaHora(n.fecha)} />
      {n.cajaNombre && <Fila izquierda="Caja" derecha={n.cajaNombre} />}
      <Fila izquierda="Registró" derecha={n.registro} />
      <Fila
        izquierda="Modifica a"
        derecha={`${NOMBRE_REFERENCIA[n.referencia.tipo]} ${n.referencia.numero}`}
        testId="nota-referencia"
      />
      <Fila izquierda="Motivo" derecha={NOMBRE_MOTIVO_NOTA[n.motivoNota]} />
      {n.motivo === "falla" && <Fila izquierda="" derecha="Producto con falla" />}
      <div className="separador" />
      <p>
        <span className="fuerte">Cliente:</span> {n.cliente.nombre}
      </p>
      {n.cliente.tipoDocumento !== "0" && (
        <p>
          {NOMBRE_DOCUMENTO[n.cliente.tipoDocumento] ?? "Documento"} {n.cliente.numeroDocumento}
        </p>
      )}
      <div className="separador" />
      {n.lineas.map((l, i) => (
        <div key={i} className="mb-1" data-testid="nota-linea">
          <p>{l.descripcion}</p>
          <Fila izquierda={`${String(l.cantidad)} devuelta(s)`} derecha={formatoSoles(l.total)} />
        </div>
      ))}
      <div className="separador" />
      {positivo(n.gravada) && <Fila izquierda="Op. gravada" derecha={formatoSoles(n.gravada)} />}
      {positivo(n.exonerada) && (
        <Fila izquierda="Op. exonerada" derecha={formatoSoles(n.exonerada)} />
      )}
      {positivo(n.inafecta) && <Fila izquierda="Op. inafecta" derecha={formatoSoles(n.inafecta)} />}
      <Fila izquierda="IGV 18 %" derecha={formatoSoles(n.igv)} />
      <div className="fila grande" data-testid="nota-total">
        <span>TOTAL</span>
        <span>{formatoSoles(n.total)}</span>
      </div>
      <div className="separador" />
      {n.reembolso ? (
        <p className="centro" data-testid="nota-reembolso">
          Se devolvió {formatoSoles(n.reembolso.monto)} en{" "}
          {NOMBRE_MEDIO_PAGO[n.reembolso.medio].toLowerCase()}. No deja saldo.
        </p>
      ) : (
        n.saldo && (
          <>
            <p className="marca" data-testid="nota-saldo">
              SALDO {formatoSoles(n.total)} · VALE HASTA EL{" "}
              {ultimoDiaDeSaldo(n.saldo.venceEn).toUpperCase()}
            </p>
            <ul className="politica">
              <li>Se usa entero, en una sola compra de igual o mayor valor.</li>
              <li>Solo en {n.local.nombre}. No se devuelve en dinero.</li>
              <li>Quien la presente puede usarla: guárdala como dinero.</li>
            </ul>
            <div
              className="codigo"
              data-testid="nota-codigo"
              // SVG generado en el servidor por bwip-js a partir del número de la nota.
              dangerouslySetInnerHTML={{ __html: codigo }}
            />
            <p className="centro">Presenta esta nota al pagar.</p>
          </>
        )
      )}
      {valida && (
        <>
          <div className="separador" />
          <div
            className="qr"
            data-testid="nota-qr"
            // SVG generado en el servidor por bwip-js con la cadena que devolvió Nubefact.
            dangerouslySetInnerHTML={{ __html: qr }}
          />
          <p className="hash" data-testid="nota-hash">
            Hash: {n.sunat.hash}
          </p>
          <p className="centro">Representación impresa de la NOTA DE CRÉDITO ELECTRÓNICA.</p>
          {n.sunat.correo && (
            <p className="centro">
              {n.sunat.estado === "por_informar" ? "Te llegará a" : "Enviada a"} {n.sunat.correo}
            </p>
          )}
        </>
      )}
    </article>
  );
}

/** Reportes del ERP desde los que se abre la nota (`?desde=`). */
const VOLVER_A: Partial<Record<string, { href: string; etiqueta: string }>> = {
  saldos: { href: "/ventas/saldos-notas", etiqueta: "Saldos de notas de crédito" },
  devoluciones: { href: "/ventas/devoluciones", etiqueta: "Devoluciones" },
};

/**
 * Nota de crédito para la ticketera de 80 mm (pos.md, sección 9). Con `?imprimir=1` (recién
 * registrada) abre la impresión sola. Con `?desde=saldos` o `?desde=devoluciones` (desde un
 * reporte del ERP), vuelve a ese reporte. Lo autoriza `core` (`comprobantes.ver` en la tienda).
 */
export default async function HojaNotaCreditoPagina({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ imprimir?: string | string[]; desde?: string | string[] }>;
}) {
  const { actor } = await requerirSesion();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const nota = await leerHojaNotaCredito(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "NOTA_NO_ENCONTRADA") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  });
  if (!nota) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const consulta = await searchParams;
  const volverA = typeof consulta.desde === "string" ? (VOLVER_A[consulta.desde] ?? null) : null;
  const alAbrir = consulta.imprimir === "1" && !volverA;

  return (
    <main className="min-h-dvh bg-white">
      <style nonce={nonce}>{ESTILOS_ROLLO}</style>
      <div className="no-imprimir mx-auto flex max-w-2xl flex-col items-center gap-4 p-6">
        <p className="text-sm text-muted-foreground" data-testid="nota-registrada">
          Nota de crédito {nota.numero} por {formatoSoles(nota.total)}
          {nota.saldo?.usada ? " (ya se usó)." : "."}
        </p>
        <AccionesNota
          alAbrir={alAbrir}
          usarSaldo={nota.saldo?.vigente ? nota.numero : null}
          volverA={volverA}
        />
      </div>
      <VistaNota
        n={nota}
        codigo={svgCodigoComprobante(nota.numero)}
        qr={nota.sunat.qrCadena ? svgQrComprobante(nota.sunat.qrCadena) : null}
      />
    </main>
  );
}
