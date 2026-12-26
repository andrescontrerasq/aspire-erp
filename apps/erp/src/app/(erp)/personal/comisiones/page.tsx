import {
  aTexto,
  codigosDeLocales,
  comisionesDelMes,
  esCero,
  localesParaPersonal,
  localesPermitidos,
  monto,
  puedeEnAlgunLocal,
  sumar,
  type Actor,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFechaHora, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { SelectorMes } from "../componentes";
import { formatoMes, mesDe, mesVecino } from "../fechas";
import { accionAgregarAjuste, accionCerrarMes, accionGuardarMeta } from "./acciones";
import { textoPorcentaje } from "./formatos";

export const metadata: Metadata = { title: "Comisiones" };

function puedeMetas(actor: Actor, localId: string): boolean {
  const a = localesPermitidos(actor, "comisiones.metas");
  return a === "todos" || a.includes(localId);
}

// Comisiones del mes (comisiones.md, secciones 6 a 8): una fila por vendedora, metas, ajustes,
// cierre y Excel para el contador. Mes abierto = estimado; mes cerrado = lo guardado al cerrar.
export default async function PaginaComisiones({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "comisiones.ver")) return <SinPermiso />;
  const p = await searchParams;
  const mes = mesDe(p.mes);
  const locales = await localesParaPersonal(actor, "comisiones.ver");
  const localPedido = z.uuid().safeParse(Array.isArray(p.local) ? p.local[0] : p.local);
  const localId =
    localPedido.success && locales.some((l) => l.id === localPedido.data) ? localPedido.data : null;
  const [r, codigos] = await Promise.all([
    comisionesDelMes(actor, { mes, localId }),
    codigosDeLocales(),
  ]);
  const ruta = (m: string) => `/personal/comisiones?mes=${m}${localId ? `&local=${localId}` : ""}`;
  const mesActual = hoyLima().slice(0, 7);
  const empezado = mes <= mesActual;
  const esAdmin = actor.rol === "admin";
  const abierto = r.estado === "abierto";
  // La encargada carga metas hasta fin del mes anterior; después solo el admin, con motivo (CM-P9).
  const editaMeta = (localIdFila: string) =>
    abierto && puedeMetas(actor, localIdFila) && (!empezado || esAdmin);
  const total = (campo: "ventaNeta" | "comision" | "ajustes" | "total") =>
    aTexto(sumar(monto("0"), ...r.vendedoras.map((v) => monto(v[campo]))));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">Comisiones</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Venta neta sin IGV de cada vendedora, su meta y la comisión del tramo alcanzado.
            Mientras el mes está abierto es un estimado; al cerrarlo queda guardado y es lo que
            recibe el contador.
          </p>
        </div>
        {esAdmin && (
          <Link
            href="/personal/comisiones/esquema"
            className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
          >
            Esquema y tasas
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SelectorMes mes={mes} ruta={ruta} />
          {locales.length > 1 && (
            <form className="flex items-end gap-2" action="/personal/comisiones">
              <input type="hidden" name="mes" value={mes} />
              <Selector
                name="local"
                defaultValue={localId ?? ""}
                aria-label="Tienda"
                className="w-48"
              >
                <option value="">Todas las tiendas</option>
                {locales.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.codigo} · {l.nombre}
                  </option>
                ))}
              </Selector>
              <Button type="submit" variant="outline">
                Ver
              </Button>
            </form>
          )}
        </div>
        <a
          href={`/personal/comisiones/excel?mes=${mes}${localId ? `&local=${localId}` : ""}`}
          className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
        >
          Descargar Excel
        </a>
      </div>

      <p className="text-sm" data-testid="estado-mes">
        {abierto ? (
          <>
            <strong>Mes abierto</strong>: cálculo estimado con lo vendido y devuelto hasta ahora.
          </>
        ) : (
          <>
            <strong>Mes cerrado</strong> el {r.cerradoEn ? formatoFechaHora(r.cerradoEn) : ""}: no
            se edita. Una corrección va como ajuste en un mes abierto.
          </>
        )}
        {r.esquema && (
          <>
            {" "}
            Esquema: {textoPorcentaje(r.esquema.tasaBase)} base
            {r.esquema.tramos.map((t) => (
              <span key={t.desdeCumplimiento}>
                , {textoPorcentaje(t.tasa)} desde el {textoPorcentaje(t.desdeCumplimiento)} de la
                meta
              </span>
            ))}
            ; liquidación al{" "}
            {textoPorcentaje(monto(r.esquema.factorLiquidacion).times(100).toString())} de la tasa.
          </>
        )}
      </p>

      {!r.esquema ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          No hay un esquema de comisión vigente en {formatoMes(mes).toLowerCase()}.{" "}
          {esAdmin
            ? "Cárgalo en «Esquema y tasas»."
            : "Lo carga el admin en Personal → Comisiones → Esquema y tasas."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Vendedora</th>
                <th className="px-3 py-2 text-right">Comisionable</th>
                <th className="px-3 py-2 text-right">Devoluciones</th>
                <th className="px-3 py-2 text-right">Venta neta</th>
                <th className="px-3 py-2">Meta</th>
                <th className="px-3 py-2 text-right">Cumplimiento</th>
                <th className="px-3 py-2 text-right">Tasa</th>
                <th className="px-3 py-2 text-right">Comisión</th>
                <th className="px-3 py-2 text-right">Ajustes</th>
                <th className="px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {r.vendedoras.map((v) => (
                <tr
                  key={v.trabajadorId}
                  className="border-b align-top last:border-0"
                  data-testid={`comision-${v.nombres}`}
                >
                  <td className="px-3 py-2">
                    <Link
                      href={`/personal/${v.trabajadorId}`}
                      className="font-medium text-aspire-azul hover:underline"
                    >
                      {v.nombres}
                    </Link>
                    <div className="text-xs text-muted-foreground">{codigos[v.localId]}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(v.comisionable)}
                    {!esCero(monto(v.liquidacion)) && (
                      <div className="text-xs text-muted-foreground">
                        liquidación {formatoSoles(v.liquidacion)}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(v.devoluciones)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">
                    {formatoSoles(v.ventaNeta)}
                  </td>
                  <td className="px-3 py-2">
                    {editaMeta(v.localId) ? (
                      <FormularioAccion
                        accion={accionGuardarMeta.bind(null, v.trabajadorId, mes)}
                        boton="Guardar"
                        tamano="sm"
                        className="flex flex-wrap items-start gap-2"
                      >
                        <Input
                          name="meta"
                          inputMode="decimal"
                          defaultValue={v.meta ?? ""}
                          placeholder="S/ sin IGV"
                          aria-label={`Meta de ${v.nombres}`}
                          className="h-8 w-28"
                        />
                        {empezado && (
                          <Input
                            name="motivo"
                            maxLength={200}
                            placeholder="Motivo del cambio"
                            aria-label={`Motivo del cambio de meta de ${v.nombres}`}
                            className="h-8 w-40"
                          />
                        )}
                      </FormularioAccion>
                    ) : (
                      <span className="tabular-nums">
                        {v.meta ? formatoSoles(v.meta) : "Sin meta"}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {v.cumplimiento === null ? "—" : textoPorcentaje(v.cumplimiento, 2)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {textoPorcentaje(v.tasa)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(v.comision)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(v.ajustes)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">
                    {formatoSoles(v.total)}
                  </td>
                </tr>
              ))}
              {r.vendedoras.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                    Nadie comisiona en este mes. La casilla «Comisiona» está en la ficha de cada
                    trabajador (planilla o temporal, con usuario del ERP).
                  </td>
                </tr>
              ) : (
                <tr className="border-t bg-muted/30 font-medium">
                  <td className="px-3 py-2" colSpan={3}>
                    Total
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(total("ventaNeta"))}
                  </td>
                  <td colSpan={3} />
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(total("comision"))}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(total("ajustes"))}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatoSoles(total("total"))}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {abierto && empezado && !esAdmin && puedeEnAlgunLocal(actor, "comisiones.metas") && (
        <p className="text-sm text-muted-foreground">
          Las metas de este mes ya no se cambian desde la tienda: carga las de{" "}
          <Link href={ruta(mesVecino(mesActual, 1))} className="text-aspire-azul hover:underline">
            {formatoMes(mesVecino(mesActual, 1)).toLowerCase()}
          </Link>{" "}
          antes de que empiece. Un cambio ya empezado lo hace el admin con motivo.
        </p>
      )}

      {esAdmin && abierto && r.vendedoras.length > 0 && (
        <Tarjeta titulo="Agregar ajuste">
          <p className="mb-3 text-sm text-muted-foreground">
            Para corregir un mes ya cerrado: el ajuste suma (o resta, en negativo) al total de este
            mes y queda en la auditoría.
          </p>
          <FormularioAccion
            accion={accionAgregarAjuste.bind(null, mes)}
            boton="Agregar ajuste"
            limpiar
            className="grid gap-3 sm:grid-cols-[14rem_9rem_1fr_auto] sm:items-end"
          >
            <Campo id="ajusteTrabajador" etiqueta="Vendedora">
              <Selector id="ajusteTrabajador" name="trabajadorId">
                {r.vendedoras.map((v) => (
                  <option key={v.trabajadorId} value={v.trabajadorId}>
                    {v.nombres}
                  </option>
                ))}
              </Selector>
            </Campo>
            <Campo id="ajusteMonto" etiqueta="Monto (S/)">
              <Input id="ajusteMonto" name="monto" inputMode="decimal" placeholder="-25.00" />
            </Campo>
            <Campo id="ajusteMotivo" etiqueta="Motivo">
              <Input id="ajusteMotivo" name="motivo" maxLength={200} />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

      {esAdmin && abierto && r.esquema && mes < mesActual && (
        <Tarjeta titulo="Cerrar el mes">
          <p className="mb-3 text-sm text-muted-foreground">
            Se guarda el cálculo de cada vendedora con el esquema del mes y ya no cambia. Lo
            recomendado es cerrarlo el día 5, junto con la asistencia. Una devolución posterior
            resta en el mes en que ocurre.
          </p>
          <BotonAccion
            accion={accionCerrarMes.bind(null, mes)}
            variante="destructive"
            confirmar={`¿Cerrar las comisiones de ${formatoMes(mes).toLowerCase()}? No se puede reabrir.`}
          >
            Cerrar {formatoMes(mes).toLowerCase()}
          </BotonAccion>
        </Tarjeta>
      )}
    </div>
  );
}
