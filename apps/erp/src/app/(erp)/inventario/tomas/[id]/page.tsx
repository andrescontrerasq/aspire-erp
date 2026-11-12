import { esErrorDeNegocio, obtenerToma, puedeEnAlgunLocal } from "@aspire/core";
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
  NOMBRE_ESTADO_TOMA,
  NOMBRE_TIPO_TOMA,
  nombreAlmacen,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAnularToma, accionCerrarConteo, accionCerrarToma } from "../acciones";

export const metadata: Metadata = { title: "Toma de inventario" };

export default async function PaginaToma({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "inventario.contar")) return <SinPermiso />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const toma = await obtenerToma(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "TOMA_NO_EXISTE") notFound();
    throw error;
  });
  const abierta = toma.estado === "abierta";
  const enRecuento = toma.estado === "en_recuento";
  const pendientes = toma.zonas.filter((z) => z.estado === "pendiente").length;
  const conDiferencia = toma.resultados.filter(
    (r) => r.final !== null && (r.final !== r.sistema || r.movido),
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/inventario/tomas" className="hover:underline">
            Tomas de inventario
          </Link>{" "}
          / {toma.numero}
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          {toma.numero} · {NOMBRE_TIPO_TOMA[toma.tipo]}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {nombreAlmacen(toma.almacen)} · abierta por {toma.creadoPor} el{" "}
          {formatoFechaHora(toma.creadoEn)}
        </p>
        {toma.alcance && (
          <p className="mt-1 text-sm">
            <span className="font-semibold">Alcance:</span>{" "}
            {[...toma.alcance.categorias, ...toma.alcance.marcas].join(", ")}
          </p>
        )}
      </div>

      <p className="text-sm" data-testid="estado-toma">
        <span
          className={cn(
            "rounded px-2 py-0.5 text-xs font-semibold",
            abierta || enRecuento
              ? "bg-aspire-lavanda text-aspire-azul"
              : toma.estado === "cerrada"
                ? "bg-success text-success-foreground"
                : "bg-secondary text-muted-foreground",
          )}
        >
          {NOMBRE_ESTADO_TOMA[toma.estado]}
        </span>
        {toma.cerradaEn && (
          <span className="ml-2">Cerrada el {formatoFechaHora(toma.cerradaEn)}</span>
        )}
      </p>

      {abierta && (
        <Tarjeta titulo="Zonas">
          <ul className="divide-y text-sm">
            {toma.zonas.map((z) => (
              <li
                key={z.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
                data-testid={`zona-${z.nombre}`}
              >
                <span>
                  <span className="font-semibold">{z.nombre}</span>{" "}
                  <span className="text-muted-foreground">
                    · {z.lecturas === 1 ? "1 lectura" : `${String(z.lecturas)} lecturas`}
                    {z.estado === "contada" && ` · contada por ${z.contadaPor ?? "—"}`}
                  </span>
                </span>
                {z.estado === "pendiente" && toma.cuenta ? (
                  <Link
                    href={`/inventario/tomas/${toma.id}/contar?zona=${z.id}`}
                    className={variantesBoton({ size: "sm" })}
                    aria-label={`Contar ${z.nombre}`}
                  >
                    Contar
                  </Link>
                ) : (
                  <span className="text-xs font-semibold text-muted-foreground">
                    {z.estado === "contada" ? "Contada" : "Pendiente"}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}

      {enRecuento && (
        <Tarjeta titulo="Recuento">
          <p className="mb-3 text-sm text-muted-foreground">
            Estos productos no cuadraron o se movieron durante la toma. Recuéntalos a ciegas, de
            preferencia otra persona. Manda el recuento; lo que no se escanee cuenta como 0.
          </p>
          <ul className="divide-y text-sm" data-testid="a-recontar">
            {toma.aRecontar.map((r) => (
              <li key={r.skuId} className="flex justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{r.codigoSku}</span>{" "}
                  <span className="text-muted-foreground">{r.producto}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {r.lecturas > 0 ? "Recontado" : "Sin recontar"}
                </span>
              </li>
            ))}
          </ul>
          {toma.cuenta && (
            <Link
              href={`/inventario/tomas/${toma.id}/contar`}
              className={cn(variantesBoton(), "mt-4")}
            >
              Recontar
            </Link>
          )}
        </Tarjeta>
      )}

      {toma.gestiona && (abierta || enRecuento) && (
        <div className="grid gap-4 md:grid-cols-2">
          <Tarjeta titulo={abierta ? "Cerrar el conteo" : "Cerrar la toma"}>
            <p className="mb-4 text-sm text-muted-foreground">
              {abierta
                ? pendientes > 0
                  ? `Faltan ${pendientes === 1 ? "1 zona" : `${String(pendientes)} zonas`} por marcar como contadas.`
                  : "Todas las zonas están contadas. Se compara con el stock y lo que no cuadre pasa a recuento."
                : "Con el recuento terminado, se genera el ajuste que aprueba otra persona."}
            </p>
            <BotonAccion
              accion={(abierta ? accionCerrarConteo : accionCerrarToma).bind(null, toma.id)}
              variante="default"
            >
              {abierta ? "Cerrar conteo" : "Terminar recuento y cerrar"}
            </BotonAccion>
          </Tarjeta>
          <Tarjeta titulo="Anular">
            <p className="mb-4 text-sm text-muted-foreground">
              La toma no genera ajuste y el almacén queda libre para abrir otra.
            </p>
            <BotonAccion accion={accionAnularToma.bind(null, toma.id)} variante="outline">
              Anular toma
            </BotonAccion>
          </Tarjeta>
        </div>
      )}

      {toma.estado === "cerrada" && (
        <>
          {toma.ajuste ? (
            <p className="text-sm" data-testid="ajuste-toma">
              Generó el ajuste{" "}
              <Link
                href={`/inventario/ajustes/${toma.ajuste.id}`}
                className="font-semibold text-aspire-indigo hover:underline"
              >
                {toma.ajuste.numero}
              </Link>{" "}
              ({NOMBRE_ESTADO_AJUSTE[toma.ajuste.estado as "borrador"]}).
              {toma.tipo === "inicial" && toma.ajuste.estado === "borrador" && toma.conCostos && (
                <>
                  {" "}
                  <Link
                    href={`/inventario/tomas/${toma.id}/costos`}
                    className="font-semibold text-aspire-indigo hover:underline"
                  >
                    Poner costos
                  </Link>{" "}
                  antes de aprobarlo.
                </>
              )}
            </p>
          ) : (
            <p className="text-sm" data-testid="ajuste-toma">
              Todo cuadró: no hizo falta ajuste.
            </p>
          )}

          <section className="space-y-3" aria-labelledby="titulo-resultados">
            <h2 id="titulo-resultados" className="font-display text-lg font-bold text-aspire-azul">
              Resultado
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {toma.resultados.length} SKUs · {conDiferencia.length} con diferencia
              </span>
            </h2>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-semibold">SKU</th>
                    <th className="px-4 py-3 font-semibold">Producto</th>
                    <th className="px-4 py-3 text-right font-semibold">Sistema</th>
                    <th className="px-4 py-3 text-right font-semibold">Conteo</th>
                    <th className="px-4 py-3 text-right font-semibold">Recuento</th>
                    <th className="px-4 py-3 text-right font-semibold">Final</th>
                  </tr>
                </thead>
                <tbody>
                  {toma.resultados.map((r) => (
                    <tr
                      key={r.skuId}
                      className={cn(
                        "border-b last:border-0",
                        r.final !== r.sistema && "bg-aspire-lavanda/40",
                      )}
                      data-testid={`resultado-${r.codigoSku}`}
                    >
                      <td className="px-4 py-3 font-medium whitespace-nowrap">{r.codigoSku}</td>
                      <td className="px-4 py-3">
                        {[r.producto, r.talla, r.color].filter(Boolean).join(" · ")}
                        {r.movido && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            (se movió durante la toma)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.sistema}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.conteo}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.recuento ?? "—"}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {r.final ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
