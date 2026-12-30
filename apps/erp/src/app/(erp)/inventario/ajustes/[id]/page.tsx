import { esErrorDeNegocio, obtenerAjuste, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import {
  formatoFechaHora,
  NOMBRE_ESTADO_AJUSTE,
  NOMBRE_MOTIVO_AJUSTE,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAprobarAjuste, accionRechazarAjuste } from "../acciones";

/** Cómo se lee cada sentido de las series de una línea (garantias.md 4.5). */
const SENTIDOS = [
  ["entra", "Series que entran"],
  ["sale", "Series que salen"],
  ["otro_lugar", "Series en otro lugar (resolver antes de aprobar)"],
] as const;

export const metadata: Metadata = { title: "Ajuste" };

function conSigno(n: number): string {
  return n > 0 ? `+${String(n)}` : String(n);
}

export default async function PaginaAjuste({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const ve =
    puedeEnAlgunLocal(actor, "inventario.ajustar") ||
    puedeEnAlgunLocal(actor, "inventario.aprobar_ajuste");
  if (!ve) return <SinPermiso />;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const aj = await obtenerAjuste(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "AJUSTE_NO_EXISTE") notFound();
    throw error;
  });
  const creado = (await searchParams).creado === "1";
  const pendiente = aj.estado === "borrador";
  const columnas = 6 + (aj.conCostos ? 2 : 0);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/inventario/ajustes" className="hover:underline">
            Ajustes
          </Link>{" "}
          / {aj.numero}
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          {aj.numero} · {NOMBRE_MOTIVO_AJUSTE[aj.motivo]}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {nombreAlmacen(aj.almacen)} · creado por {aj.creadoPor} el {formatoFechaHora(aj.creadoEn)}
        </p>
      </div>

      {creado && pendiente && (
        <p
          role="status"
          data-testid="mensaje-ok"
          className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
        >
          Ajuste creado. Queda pendiente hasta que otra persona lo apruebe.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="estado-ajuste">
        <span
          className={cn(
            "rounded px-2 py-0.5 text-xs font-semibold",
            aj.estado === "borrador" && "bg-aspire-lavanda text-aspire-azul",
            aj.estado === "aprobado" && "bg-success text-success-foreground",
            aj.estado === "rechazado" && "bg-secondary text-muted-foreground",
          )}
        >
          {NOMBRE_ESTADO_AJUSTE[aj.estado]}
        </span>
        {aj.estado === "aprobado" && aj.aprobadoEn && (
          <span>
            Aprobado por {aj.aprobadoPor} el {formatoFechaHora(aj.aprobadoEn)}
          </span>
        )}
        {aj.rechazo && (
          <span>
            Rechazado por {aj.rechazo.por ?? "—"} el {formatoFechaHora(aj.rechazo.en)}
            {aj.rechazo.motivo && `: «${aj.rechazo.motivo}»`}
          </span>
        )}
      </div>

      {aj.observacion && (
        <p className="text-sm">
          <span className="font-semibold">Observación:</span> {aj.observacion}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">SKU</th>
              <th className="px-4 py-3 font-semibold">Producto</th>
              <th className="px-4 py-3 text-right font-semibold">
                {pendiente ? "Stock ahora" : "Stock al aprobar"}
              </th>
              <th className="px-4 py-3 text-right font-semibold">Diferencia</th>
              <th className="px-4 py-3 text-right font-semibold">Queda</th>
              <th className="px-4 py-3" />
              {aj.conCostos && (
                <>
                  <th className="px-4 py-3 text-right font-semibold">Costo unitario</th>
                  <th className="px-4 py-3 text-right font-semibold">Efecto</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {aj.lineas.map((l) => {
              const queda = l.cantidadSistema + l.diferencia;
              return (
                <Fragment key={l.skuId}>
                  <tr
                    className={cn("border-b last:border-0", l.series.length > 0 && "border-0")}
                    data-testid={`linea-${l.codigoSku}`}
                  >
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{l.codigoSku}</td>
                    <td className="px-4 py-3">
                      {[l.producto, l.talla, l.color].filter(Boolean).join(" · ")}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {l.cantidadSistema}
                    </td>
                    <td
                      className={cn(
                        "px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums",
                        l.diferencia < 0 && "text-destructive",
                      )}
                    >
                      {conSigno(l.diferencia)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{queda}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-destructive">
                      {pendiente && queda < 0 ? "No alcanza el stock" : ""}
                    </td>
                    {aj.conCostos && (
                      <>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                          {l.costoUnitario ? formatoCosto(l.costoUnitario) : "—"}
                          {l.costoEstimado && (
                            <span className="ml-2 rounded bg-aspire-lavanda px-1.5 py-0.5 text-xs font-medium text-aspire-azul">
                              Estimado
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                          {l.efectoSoles ? formatoSoles(l.efectoSoles) : "—"}
                        </td>
                      </>
                    )}
                  </tr>
                  {l.series.length > 0 && (
                    <tr className="border-b last:border-0" data-testid={`series-${l.codigoSku}`}>
                      <td className="px-4 pb-3 text-xs" colSpan={columnas}>
                        {SENTIDOS.map(([sentido, nombre]) => {
                          const de = l.series.filter((x) => x.sentido === sentido);
                          if (de.length === 0) return null;
                          return (
                            <p
                              key={sentido}
                              className={cn(sentido === "otro_lugar" && "text-destructive")}
                            >
                              <span className="font-semibold">{nombre}:</span>{" "}
                              {de.map((x) => x.serie).join(", ")}
                            </p>
                          );
                        })}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {aj.conCostos && aj.efectoTotal && (
              <tr className="bg-secondary/50 font-semibold">
                <td className="px-4 py-3" colSpan={columnas - 1}>
                  Efecto en el valor del inventario (sin IGV)
                </td>
                <td
                  className="px-4 py-3 text-right whitespace-nowrap tabular-nums"
                  data-testid="efecto-total"
                >
                  {formatoSoles(aj.efectoTotal)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pendiente &&
        (aj.puedeRevisar ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Tarjeta titulo="Aprobar">
              <p className="mb-4 text-sm text-muted-foreground">
                El stock cambia ahora, con lo que haya en este momento.
              </p>
              <BotonAccion accion={accionAprobarAjuste.bind(null, aj.id)} variante="default">
                Aprobar ajuste
              </BotonAccion>
            </Tarjeta>
            <Tarjeta titulo="Rechazar">
              <FormularioAccion
                accion={accionRechazarAjuste.bind(null, aj.id)}
                boton="Rechazar ajuste"
                variante="outline"
              >
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Motivo del rechazo</span>
                  <Input name="motivo" maxLength={500} placeholder="Por ejemplo: sí estaban" />
                </label>
              </FormularioAccion>
            </Tarjeta>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="aviso-revision">
            Lo aprueba o rechaza otra persona: admin u operaciones, y nunca quien lo creó.
          </p>
        ))}
    </div>
  );
}
