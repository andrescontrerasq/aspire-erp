import {
  esErrorDeNegocio,
  esGuiaViva,
  leerGuiasDeTransferencia,
  obtenerTransferencia,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import {
  formatoFechaHora,
  NOMBRE_ESTADO_AJUSTE,
  NOMBRE_ESTADO_TRANSFERENCIA,
  NOMBRE_MOTIVO_AJUSTE,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { SeriesDeLineas } from "@/componentes/campo-series";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { accionAnularTransferencia, accionEnviarTransferencia } from "../acciones";
import { BloqueGuia } from "./guia/bloque";

export const metadata: Metadata = { title: "Transferencia" };

export default async function PaginaTransferencia({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const ve =
    puedeEnAlgunLocal(actor, "transferencias.gestionar") ||
    puedeEnAlgunLocal(actor, "transferencias.recibir");
  if (!ve) return <SinPermiso />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const t = await obtenerTransferencia(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "TRANSFERENCIA_NO_EXISTE") notFound();
    throw error;
  });
  const guias = puedeEnAlgunLocal(actor, "guias.ver")
    ? await leerGuiasDeTransferencia(actor, t.id)
    : null;
  const conGuiaViva = guias?.guias.some((g) => esGuiaViva(g.estado)) ?? false;
  const mismoLocal = t.origen.local === t.destino.local;
  const sp = await searchParams;
  const recibida = t.estado === "recibida" || t.estado === "recibida_con_diferencias";
  const mostrarRecibido = recibida;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href="/inventario/transferencias" className="hover:underline">
              Transferencias
            </Link>{" "}
            / {t.numero}
          </p>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">{t.numero}</h1>
          <p className="mt-1 text-sm">
            <span className="font-semibold">{nombreAlmacen(t.origen)}</span> →{" "}
            <span className="font-semibold">{nombreAlmacen(t.destino)}</span>
          </p>
          <p className="text-sm text-muted-foreground">
            Creada por {t.creadoPor} el {formatoFechaHora(t.creadoEn)}
          </p>
        </div>
        {t.estado !== "anulada" && t.unidades !== null && (
          <Link
            href={`/hojas/transferencia/${t.id}`}
            className={variantesBoton({ variant: "outline" })}
            target="_blank"
          >
            Imprimir hoja
          </Link>
        )}
      </div>

      {sp.creada === "1" && t.estado === "borrador" && (
        <p
          role="status"
          data-testid="mensaje-ok"
          className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
        >
          Transferencia creada en borrador. Revísala y envíala cuando salga la mercadería.
        </p>
      )}
      {sp.recibida === "1" && recibida && (
        <p
          role="status"
          data-testid="mensaje-ok"
          className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
        >
          {t.estado === "recibida"
            ? "Recibida completa: el stock ya está en el destino."
            : "Recibida con diferencias: lo recibido ya está en el destino; las diferencias quedan en ajustes por aprobar."}
        </p>
      )}

      {sp.guia === "registrada" && conGuiaViva && (
        <p
          role="status"
          data-testid="mensaje-ok"
          className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground"
        >
          Guía registrada.
        </p>
      )}
      {sp.guia === "faltan" && conGuiaViva && t.estado === "borrador" && (
        <p
          role="status"
          data-testid="aviso-faltantes"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Guía registrada, pero el stock libre no alcanza para todo lo que declara. No se podrá
          enviar hasta que haya unidades; si no va a viajar, regístrale la baja.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="estado-transferencia">
        <span
          className={cn(
            "rounded px-2 py-0.5 text-xs font-semibold",
            t.estado === "borrador" || t.estado === "enviada"
              ? "bg-aspire-lavanda text-aspire-azul"
              : t.estado === "anulada"
                ? "bg-secondary text-muted-foreground"
                : "bg-success text-success-foreground",
          )}
        >
          {NOMBRE_ESTADO_TRANSFERENCIA[t.estado]}
        </span>
        {t.enviadaEn && (
          <span>
            Enviada por {t.enviadaPor} el {formatoFechaHora(t.enviadaEn)}
          </span>
        )}
        {t.recibidaEn && (
          <span>
            · Recibida por {t.recibidaPor} el {formatoFechaHora(t.recibidaEn)}
          </span>
        )}
      </div>

      {t.observacion && (
        <p className="text-sm">
          <span className="font-semibold">Observación:</span> {t.observacion}
        </p>
      )}

      {guias && (guias.guiaObligatoria || guias.guias.length > 0) && (
        <BloqueGuia guias={guias} enBorrador={t.estado === "borrador"} />
      )}

      {t.puedeRecibir && (
        <Tarjeta titulo="Recibir">
          <p className="mb-4 text-sm text-muted-foreground">
            Escanea lo que llegó, sin mirar la lista de lo enviado. Lo que falte quedará por
            resolver en tránsito.
          </p>
          <Link href={`/inventario/transferencias/${t.id}/recibir`} className={variantesBoton()}>
            Recibir
          </Link>
        </Tarjeta>
      )}

      {t.unidades === null ? (
        <p className="text-sm text-muted-foreground" data-testid="recepcion-ciega">
          Mientras está en camino, las cantidades enviadas no se muestran a quien recibe.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">SKU</th>
                <th className="px-4 py-3 font-semibold">Producto</th>
                <th className="px-4 py-3 text-right font-semibold">Enviada</th>
                {mostrarRecibido && (
                  <>
                    <th className="px-4 py-3 text-right font-semibold">Recibida</th>
                    <th className="px-4 py-3 text-right font-semibold">Falta</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {t.lineas.map((l) => {
                const falta = (l.cantidadEnviada ?? 0) - (l.cantidadRecibida ?? 0);
                return (
                  <tr
                    key={l.skuId}
                    className="border-b last:border-0"
                    data-testid={`linea-${l.codigoSku}`}
                  >
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{l.codigoSku}</td>
                    <td className="px-4 py-3">
                      {[l.producto, l.talla, l.color].filter(Boolean).join(" · ")}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{l.cantidadEnviada}</td>
                    {mostrarRecibido && (
                      <>
                        <td className="px-4 py-3 text-right tabular-nums">{l.cantidadRecibida}</td>
                        <td
                          className={cn(
                            "px-4 py-3 text-right font-semibold tabular-nums",
                            falta > 0 && "text-destructive",
                          )}
                        >
                          {falta > 0 ? falta : ""}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
              <tr className="bg-secondary/50 font-semibold">
                <td className="px-4 py-3" colSpan={2}>
                  Total
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{t.unidades}</td>
                {mostrarRecibido && (
                  <>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {t.lineas.reduce((n, l) => n + (l.cantidadRecibida ?? 0), 0)}
                    </td>
                    <td />
                  </>
                )}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {t.ajustes.length > 0 && (
        <Tarjeta titulo="Diferencias">
          <ul className="space-y-2 text-sm" data-testid="ajustes-transferencia">
            {t.ajustes.map((a) => (
              <li key={a.id}>
                {a.visible ? (
                  <Link
                    href={`/inventario/ajustes/${a.id}`}
                    className="font-semibold text-aspire-indigo hover:underline"
                  >
                    {a.numero}
                  </Link>
                ) : (
                  <span className="font-semibold">{a.numero}</span>
                )}{" "}
                · {a.motivo === "diferencia_transferencia" ? "Faltante (en tránsito)" : "Sobrante"}{" "}
                · {NOMBRE_ESTADO_AJUSTE[a.estado as "borrador"]}
                <span className="sr-only">{NOMBRE_MOTIVO_AJUSTE[a.motivo as "otro"]}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted-foreground">
            Lo aprueba admin u operaciones. Si lo que falta aparece antes, se rechaza el ajuste y se
            registra con un ajuste de ingreso.
          </p>
        </Tarjeta>
      )}

      {t.gestiona && t.estado === "borrador" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Tarjeta titulo="Enviar">
            <p className="mb-4 text-sm text-muted-foreground">
              Sale del stock de {nombreAlmacen(t.origen)} y queda en tránsito hasta que la reciban.
              {mismoLocal && " Es dentro del mismo local: no hace falta guía de remisión."}
            </p>
            {guias?.bloqueoEnvio ? (
              <p className="text-sm font-semibold" data-testid="bloqueo-envio">
                {guias.bloqueoEnvio}
              </p>
            ) : t.lineas.some((l) => l.controlaSerie) ? (
              <FormularioAccion
                accion={accionEnviarTransferencia.bind(null, t.id)}
                boton="Enviar transferencia"
                className="space-y-4"
              >
                <p className="text-sm">Escanea la serie de cada unidad que sale.</p>
                <SeriesDeLineas
                  lineas={t.lineas
                    .filter((l) => l.controlaSerie)
                    .map((l) => ({
                      skuId: l.skuId,
                      etiqueta: l.codigoSku,
                      cantidad: l.cantidadEnviada ?? 0,
                    }))}
                />
              </FormularioAccion>
            ) : (
              <BotonAccion accion={accionEnviarTransferencia.bind(null, t.id)} variante="default">
                Enviar transferencia
              </BotonAccion>
            )}
          </Tarjeta>
          <Tarjeta titulo="Anular">
            {conGuiaViva ? (
              <p className="text-sm text-muted-foreground" data-testid="bloqueo-anular">
                Tiene una guía vigente. Para anularla, primero descarta la guía o, si SUNAT ya la
                aceptó, dala de baja allá y registra aquí la baja.
              </p>
            ) : (
              <>
                <p className="mb-4 text-sm text-muted-foreground">El stock no cambia.</p>
                <BotonAccion accion={accionAnularTransferencia.bind(null, t.id)} variante="outline">
                  Anular transferencia
                </BotonAccion>
              </>
            )}
          </Tarjeta>
        </div>
      )}
    </div>
  );
}
