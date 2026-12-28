import { esErrorDeNegocio, leerComprobante, TEXTO_DETENCION } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { EstadoComprobante, NOMBRE_TIPO } from "@/componentes/estado-comprobante";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Reintentar } from "./reintentar";

export const metadata: Metadata = { title: "Comprobante" };

const NOMBRE_OPERACION = {
  emitir: "Emitir",
  consultar: "Consultar",
  baja: "Dar de baja",
  consultar_baja: "Consultar la baja",
} as const;

const NOMBRE_ORIGEN = { caja: "Caja", worker: "Automático", manual: "Manual" } as const;

/** Solo enlaces de Nubefact por https; cualquier otra cosa no se muestra como enlace. */
const esEnlaceSeguro = (url: string | null): url is string =>
  url !== null && /^https:\/\//i.test(url);

function Dato({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{titulo}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

// Detalle de un comprobante (docs/modulos/facturacion.md, sección 8, E2): sus datos, cada intento
// ante Nubefact y, para admin y contador, «Reintentar». Lo autoriza `core`.
export default async function PaginaComprobante({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  const { id } = await params;
  const c = await leerComprobante(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "COMPROBANTE_NO_EXISTE") notFound();
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  });
  if (!c) return <SinPermiso />;

  const enlaces = [
    { nombre: "PDF", url: c.enlaces.pdf },
    { nombre: "XML", url: c.enlaces.xml },
    { nombre: "CDR", url: c.enlaces.cdr },
  ].filter((e): e is { nombre: string; url: string } => esEnlaceSeguro(e.url));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <Link href="/ventas/comprobantes" className="text-sm text-aspire-azul hover:underline">
          ← Comprobantes
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-bold text-aspire-azul" data-testid="titulo">
            {NOMBRE_TIPO[c.tipo]} {c.numero}
          </h1>
          <EstadoComprobante estado={c.estado} />
        </div>
      </div>

      {c.detenido && (
        <div
          className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900"
          data-testid="aviso-detenido"
        >
          <p className="font-semibold">El envío está detenido</p>
          <p>{TEXTO_DETENCION[c.detenido]}</p>
          <p className="mt-1 text-red-800">
            El sistema ya no lo intenta solo: hace falta un reintento manual.
          </p>
        </div>
      )}

      <section className="rounded-xl border bg-card p-4">
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <Dato titulo="Fecha de emisión">{formatoFecha(c.fechaEmision)}</Dato>
          <Dato titulo="Tienda">{c.tienda}</Dato>
          <Dato titulo="Cliente">
            {c.cliente.nombre}
            {c.cliente.tipoDocumento !== "0" && (
              <span className="block text-xs text-muted-foreground">
                {c.cliente.numeroDocumento}
              </span>
            )}
          </Dato>
          <Dato titulo="Total">{formatoSoles(c.total)}</Dato>
          <Dato titulo="Op. gravada">{formatoSoles(c.baseImponible)}</Dato>
          <Dato titulo="IGV">{formatoSoles(c.igv)}</Dato>
          {c.impuestoBolsas !== "0.00" && (
            <Dato titulo="ICBPER">{formatoSoles(c.impuestoBolsas)}</Dato>
          )}
          <Dato titulo="Respuesta de SUNAT">
            {c.codigoRespuesta ? `${c.codigoRespuesta} · ` : ""}
            {c.descripcionRespuesta ?? "—"}
          </Dato>
          <Dato titulo="Correo de la cliente">{c.correo ?? "—"}</Dato>
        </dl>
        {c.hash && <p className="mt-4 text-xs break-all text-muted-foreground">Hash: {c.hash}</p>}
        <div className="mt-4 flex flex-wrap gap-3 text-sm">
          {c.ventaId && (
            // Carga completa: la hoja trae su propio <style> con el nonce (CSP).
            <a
              href={`/hojas/ticket/${c.ventaId}?desde=comprobantes`}
              className="font-semibold text-aspire-azul underline"
            >
              Ver ticket
            </a>
          )}
          {enlaces.map((e) => (
            <a
              key={e.nombre}
              href={e.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-aspire-azul underline"
            >
              {e.nombre} en Nubefact
            </a>
          ))}
        </div>
      </section>

      <Reintentar
        comprobanteId={c.id}
        motivo={c.detenido ? TEXTO_DETENCION[c.detenido] : null}
        disponible={c.puedeReintentar}
      />

      <section className="space-y-2">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Intentos ante Nubefact</h2>
        {c.intentos.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="sin-intentos">
            Todavía no se envió.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm" aria-label="Intentos">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="p-3 font-semibold">Fecha</th>
                  <th className="p-3 font-semibold">Operación</th>
                  <th className="p-3 font-semibold">Origen</th>
                  <th className="p-3 font-semibold">Resultado</th>
                  <th className="p-3 font-semibold">Mensaje</th>
                  <th className="p-3 text-right font-semibold">Duración</th>
                </tr>
              </thead>
              <tbody>
                {c.intentos.map((i, n) => (
                  <tr key={n} className="border-b align-top last:border-0" data-testid="intento">
                    <td className="p-3 whitespace-nowrap">{formatoFechaHora(i.fecha)}</td>
                    <td className="p-3 whitespace-nowrap">
                      {NOMBRE_OPERACION[i.operacion]} (#{i.intento})
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {NOMBRE_ORIGEN[i.origen]}
                      {i.solicitadoPor && (
                        <span className="block text-xs text-muted-foreground">
                          {i.solicitadoPor}
                        </span>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {i.exito ? (
                        <span className="font-semibold text-emerald-700">Bien</span>
                      ) : (
                        <span className="font-semibold text-destructive">Falló</span>
                      )}
                      {i.codigo && (
                        <span className="block text-xs text-muted-foreground">
                          Código {i.codigo}
                        </span>
                      )}
                    </td>
                    <td className="max-w-96 p-3 text-xs break-words">{i.mensaje ?? "—"}</td>
                    <td className="p-3 text-right whitespace-nowrap tabular-nums">
                      {(i.duracionMs / 1000).toFixed(1)} s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
