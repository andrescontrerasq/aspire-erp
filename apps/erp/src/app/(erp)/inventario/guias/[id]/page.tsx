import {
  ErrorNoAutorizado,
  esErrorDeNegocio,
  leerDetalleGuia,
  puedeEnAlgunLocal,
  type IntentoEnvio,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { formatoFechaHora, NOMBRE_ESTADO_TRANSFERENCIA } from "@/componentes/nombres";
import { Refrescar } from "@/componentes/refrescar";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  Guia,
  puedeRegistrarOtra,
  REFRESCO_MS,
  sigueSola,
} from "../../transferencias/[id]/guia/bloque";

export const metadata: Metadata = { title: "Guía de remisión" };

/**
 * Detalle de una guía con sus intentos (docs/modulos/facturacion.md, 13.13, pantalla 4). Es la
 * entrada del contador, que registra guías y bajas pero no abre transferencias.
 */
export default async function PaginaGuia({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "guias.ver")) return <SinPermiso />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const detalle = await leerDetalleGuia(actor, id).catch((error: unknown) => {
    if (error instanceof ErrorNoAutorizado) return null;
    if (esErrorDeNegocio(error) && error.codigo === "GUIA_NO_EXISTE") notFound();
    throw error;
  });
  if (!detalle) return <SinPermiso />;
  const { guia, guias, transferencia: t, intentos } = detalle;
  const abreTransferencia =
    puedeEnAlgunLocal(actor, "transferencias.gestionar") ||
    puedeEnAlgunLocal(actor, "transferencias.recibir");

  return (
    <div className="max-w-5xl space-y-6">
      {sigueSola(guia) && <Refrescar cadaMs={REFRESCO_MS} />}
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/inventario/guias" className="hover:underline">
            Guías de remisión
          </Link>{" "}
          / {guia.numero}
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Guía {guia.numero}</h1>
        <p className="mt-1 text-sm font-semibold">
          {t.partida} → {t.llegada}
        </p>
        <p className="text-sm text-muted-foreground" data-testid="transferencia-de-guia">
          Transferencia{" "}
          {abreTransferencia ? (
            <Link
              href={`/inventario/transferencias/${t.id}`}
              className="text-aspire-indigo hover:underline"
            >
              {t.numero}
            </Link>
          ) : (
            t.numero
          )}{" "}
          · {NOMBRE_ESTADO_TRANSFERENCIA[t.estado]}
        </p>
      </div>

      <Tarjeta>
        <Guia guia={guia} contexto={guias} enBorrador={t.estado === "borrador"} />
        {puedeRegistrarOtra(guias) && (
          <div className="mt-6">
            <Link
              href={`/inventario/transferencias/${t.id}/guia/sunat`}
              className={variantesBoton({ variant: "outline" })}
            >
              Registrar guía hecha en SUNAT
            </Link>
          </div>
        )}
      </Tarjeta>

      {guia.vista === "completa" && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" aria-label="Lo que declara la guía">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">SKU</th>
                <th className="px-4 py-3 font-semibold">Descripción</th>
                <th className="px-4 py-3 text-right font-semibold">Cantidad</th>
              </tr>
            </thead>
            <tbody>
              {guia.lineas.map((l) => (
                <tr key={l.codigo} className="border-b last:border-0">
                  <td className="px-4 py-3 whitespace-nowrap">{l.codigo}</td>
                  <td className="px-4 py-3">{l.descripcion}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{l.cantidad}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {intentos && guia.vista === "completa" && guia.origen === "erp" && (
        <Intentos intentos={intentos} />
      )}
    </div>
  );
}

function Intentos({ intentos }: { intentos: IntentoEnvio[] }) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg font-bold text-aspire-azul">Intentos ante Nubefact</h2>
      {intentos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no se envió.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" aria-label="Intentos">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">Fecha</th>
                <th className="px-4 py-3 font-semibold">Operación</th>
                <th className="px-4 py-3 font-semibold">Resultado</th>
                <th className="px-4 py-3 font-semibold">Mensaje</th>
              </tr>
            </thead>
            <tbody>
              {intentos.map((i) => (
                <tr
                  key={`${i.operacion}-${String(i.intento)}-${i.fecha.toISOString()}`}
                  className="border-b align-top last:border-0"
                  data-testid="intento-guia"
                >
                  <td className="px-4 py-3 whitespace-nowrap">{formatoFechaHora(i.fecha)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {i.operacion === "emitir" ? "Emitir" : "Consultar"} (#{i.intento})
                    <span className="block text-xs text-muted-foreground">
                      {i.solicitadoPor ?? "Automático"}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={
                        i.exito
                          ? "font-semibold text-emerald-700"
                          : "font-semibold text-destructive"
                      }
                    >
                      {i.exito ? "Bien" : "Falló"}
                    </span>
                    {i.codigo && (
                      <span className="block text-xs text-muted-foreground">Código {i.codigo}</span>
                    )}
                  </td>
                  <td className="max-w-96 px-4 py-3 text-xs break-words">{i.mensaje ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
