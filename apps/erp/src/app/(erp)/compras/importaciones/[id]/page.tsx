import {
  CONCEPTOS_AL_COSTO,
  esErrorDeNegocio,
  obtenerImportacion,
  puedeEnAlgunLocal,
  type ConceptoGasto,
  type ImportacionDetalle,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoCosto, formatoMonto, formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import {
  formatoFecha,
  formatoFechaHora,
  hoyLima,
  NOMBRE_COMPROBANTE_GASTO,
  NOMBRE_CONCEPTO_GASTO,
  NOMBRE_ESTADO_IMPORTACION,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionAnularGasto,
  accionAnularImportacion,
  accionCerrarPendiente,
  accionEnviarImportacion,
  accionLiberarImportacion,
  accionRechazarImportacion,
  accionRegistrarFechas,
  accionRetirarImportacion,
} from "../acciones";
import { FormularioDua } from "../formulario-dua";
import { FormularioGasto } from "../formulario-gasto";
import { leTocaLiberar, liberacionesVigentes } from "../le-toca-liberar";

export const metadata: Metadata = { title: "Expediente de importación" };

const AVISO: Record<string, (e: ImportacionDetalle) => string> = {
  creada: () => "Borrador guardado. Registra la DUA y los gastos, y envíalo a liberación.",
  guardada: () => "Cambios guardados.",
  enviada: (e) =>
    e.nivelesRequeridos === 1
      ? "Enviado a liberación. Necesita 1 liberación."
      : `Enviado a liberación. Necesita ${String(e.nivelesRequeridos)} liberaciones.`,
  retirada: () => "El expediente volvió a borrador. Las liberaciones que tenía ya no cuentan.",
  liberada: (e) =>
    e.estado === "por_liberar"
      ? "Diste tu liberación. Falta la siguiente."
      : "Liberado. El expediente quedó emitido.",
  rechazada: () => "Expediente rechazado.",
  anulada: () => "Expediente anulado.",
  cerrada: () => "Lo pendiente quedó cerrado: ya se puede liquidar.",
  liquidada: () => "Expediente liquidado. El costo final ya está en el kardex.",
};

/** El expediente ya no admite DUA ni gastos nuevos. */
const CERRADOS = new Set(["liquidada", "anulada", "rechazada"]);
const SE_ANULA = new Set(["borrador", "por_liberar", "emitida"]);

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function descripcion(l: { producto: string; talla: string | null; color: string | null }) {
  return [l.producto, l.talla, l.color].filter(Boolean).join(" · ");
}

export default async function PaginaImportacion({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const e = await obtenerImportacion(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "IMPORTACION_NO_EXISTE") notFound();
    throw error;
  });
  const consulta = await searchParams;
  const hecho =
    typeof consulta.hecho === "string" && Object.hasOwn(AVISO, consulta.hecho)
      ? AVISO[consulta.hecho]
      : undefined;
  const aviso = hecho?.(e) ?? null;

  // Lo que le toca hacer a quien mira. Es comodidad: cada acción vuelve a verificar en `core`.
  // Con el nombre se adivina «lo creé yo»; si coincide por casualidad, `core` rechaza igual.
  const gestiona = puedeEnAlgunLocal(actor, "importaciones.gestionar");
  const esSuyo = e.creadoPor === actor.nombre;
  const abierto = !CERRADOS.has(e.estado);
  const liberar = leTocaLiberar(actor, e);
  const recibir =
    puedeEnAlgunLocal(actor, "compras.recibir") &&
    (e.estado === "emitida" || e.estado === "recibida_parcial");
  const puedeLiquidar =
    puedeEnAlgunLocal(actor, "importaciones.liquidar") &&
    (e.estado === "recibida" || (e.estado === "recibida_parcial" && e.pendienteCerrado));
  const vigentes = liberacionesVigentes(e);
  const estimadosVigentes = e.gastos.filter(
    (g) => g.estimado && !g.anulado && !e.gastos.some((o) => o.reemplazaA === g.id && !o.anulado),
  );
  const nombreSku = new Map(e.lineas.map((l) => [l.skuId, `${l.codigoSku} · ${descripcion(l)}`]));

  return (
    <div className="space-y-6">
      <Link href="/compras/importaciones" className="text-sm text-aspire-indigo hover:underline">
        ← Importaciones
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Expediente {e.numero}{" "}
          <span
            className="align-middle text-base font-semibold text-muted-foreground"
            data-testid="estado-importacion"
          >
            {NOMBRE_ESTADO_IMPORTACION[e.estado]}
          </span>
        </h1>
        <div className="flex flex-wrap gap-2">
          {recibir && (
            <Link href={`/compras/por-recibir/importacion/${e.id}`} className={variantesBoton()}>
              Recibir
            </Link>
          )}
          {puedeLiquidar && (
            <Link href={`/compras/importaciones/${e.id}/liquidar`} className={variantesBoton()}>
              Liquidar
            </Link>
          )}
          {gestiona && esSuyo && e.estado === "borrador" && (
            <Link
              href={`/compras/importaciones/${e.id}/editar`}
              className={variantesBoton({ variant: "outline" })}
            >
              Editar
            </Link>
          )}
        </div>
      </div>
      {aviso && <Mensaje estado={{ ok: aviso }} />}

      <Tarjeta>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <Dato etiqueta="Proveedor">
            {e.proveedor}
            {e.pais && <span className="text-muted-foreground"> · {e.pais}</span>}
          </Dato>
          <Dato etiqueta="Moneda e incoterm">
            {e.moneda === "USD" ? "Dólares (USD)" : "Soles (PEN)"} · {e.incoterm}
          </Dato>
          <Dato etiqueta="Se recibe en">{e.almacenDestino}</Dato>
          <Dato etiqueta="Pedido">{formatoFecha(e.fechaPedido)}</Dato>
          <Dato etiqueta="Embarque">{e.fechaEmbarque ? formatoFecha(e.fechaEmbarque) : "—"}</Dato>
          <Dato etiqueta="Llegada">{e.fechaLlegada ? formatoFecha(e.fechaLlegada) : "—"}</Dato>
          <Dato etiqueta="Registrado por">{e.creadoPor}</Dato>
          <Dato etiqueta="Liberaciones">
            {e.nivelesRequeridos === null
              ? "Se fijan al enviarlo"
              : `${String(vigentes)} de ${String(e.nivelesRequeridos)}`}
          </Dato>
          {e.montoLiberacion && (
            <Dato etiqueta="FOB en soles al enviarlo">
              {formatoSoles(e.montoLiberacion)}
              {e.tipoCambioLiberacion && (
                <span className="text-muted-foreground"> · TC {e.tipoCambioLiberacion}</span>
              )}
            </Dato>
          )}
          {e.observacion && (
            <div className="sm:col-span-3">
              <Dato etiqueta="Observación">{e.observacion}</Dato>
            </div>
          )}
        </dl>
        {gestiona && abierto && e.estado !== "borrador" && (
          <div className="mt-4 border-t pt-4">
            <FormularioAccion
              accion={accionRegistrarFechas.bind(null, e.id)}
              boton="Guardar fechas"
              tamano="sm"
              variante="outline"
              className="flex flex-wrap items-end gap-3"
            >
              <Campo id="fechaEmbarque" etiqueta="Embarque">
                <Input
                  id="fechaEmbarque"
                  name="fechaEmbarque"
                  type="date"
                  defaultValue={e.fechaEmbarque ?? ""}
                />
              </Campo>
              <Campo id="fechaLlegada" etiqueta="Llegada">
                <Input
                  id="fechaLlegada"
                  name="fechaLlegada"
                  type="date"
                  defaultValue={e.fechaLlegada ?? ""}
                />
              </Campo>
            </FormularioAccion>
          </div>
        )}
      </Tarjeta>

      <Tarjeta titulo="Factura comercial">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-semibold">SKU</th>
                <th className="py-2 pr-3 font-semibold">Producto</th>
                <th className="py-2 pr-3 text-right font-semibold">Cantidad</th>
                <th className="py-2 pr-3 text-right font-semibold">Recibido</th>
                <th className="py-2 pr-3 text-right font-semibold">FOB unitario</th>
                <th className="py-2 text-right font-semibold">FOB total</th>
              </tr>
            </thead>
            <tbody>
              {e.lineas.map((l) => (
                <tr
                  key={l.id}
                  className="border-b last:border-0"
                  data-testid={`linea-${l.codigoSku}`}
                >
                  <td className="py-2 pr-3 font-medium whitespace-nowrap">{l.codigoSku}</td>
                  <td className="py-2 pr-3">{descripcion(l)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{l.cantidad}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{l.cantidadRecibida}</td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                    {formatoMonto(l.fobUnitario, e.moneda, 4)}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap tabular-nums">
                    {formatoMonto(l.total, e.moneda)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tarjeta>

      <Tarjeta titulo="DUA">
        {e.dua ? (
          <div data-testid="dua">
            <dl className="grid gap-4 text-sm sm:grid-cols-4">
              <Dato etiqueta="Número">{e.dua.numero}</Dato>
              <Dato etiqueta="Fecha de numeración">{formatoFecha(e.dua.fechaNumeracion)}</Dato>
              <Dato etiqueta="Tipo de cambio">{e.dua.tipoCambio}</Dato>
              <Dato etiqueta="Tasa de despacho">{formatoSoles(e.dua.tasaDespacho)}</Dato>
              <Dato etiqueta="IGV de importación">{formatoSoles(e.dua.igv)}</Dato>
              <Dato etiqueta="IPM">{formatoSoles(e.dua.ipm)}</Dato>
              <Dato etiqueta="Percepción">{formatoSoles(e.dua.percepcion)}</Dato>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              El IGV, el IPM y la percepción son crédito fiscal: no entran al costo.
            </p>
            <table className="mt-3 w-full max-w-xl text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Serie</th>
                  <th className="py-2 pr-3 text-right font-semibold">Ad valorem</th>
                  <th className="py-2 font-semibold">Cubre</th>
                </tr>
              </thead>
              <tbody>
                {e.dua.series.map((s) => (
                  <tr key={s.numero} className="border-b last:border-0">
                    <td className="py-2 pr-3">{s.numero}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatoSoles(s.adValorem)}
                    </td>
                    <td className="py-2">
                      {s.skuIds === null
                        ? "Todo el expediente"
                        : s.skuIds
                            .map((x) => e.lineas.find((l) => l.skuId === x)?.codigoSku ?? "—")
                            .join(", ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="sin-dua">
            Aún no se registra la DUA. Sin ella no se puede recibir la mercadería.
          </p>
        )}
        {gestiona && abierto && (
          <details className="mt-4 rounded-lg border p-3" open={e.dua === null}>
            <summary className="cursor-pointer text-sm font-semibold">
              {e.dua ? "Corregir la DUA" : "Registrar la DUA"}
            </summary>
            <div className="mt-4">
              <FormularioDua
                importacionId={e.id}
                moneda={e.moneda}
                productos={e.lineas.map((l) => ({ skuId: l.skuId, codigoSku: l.codigoSku }))}
                inicial={{
                  numero: e.dua?.numero ?? "",
                  fechaNumeracion: e.dua?.fechaNumeracion ?? hoyLima(),
                  tipoCambio: e.dua?.tipoCambio ?? (e.moneda === "PEN" ? "1.000" : ""),
                  tasaDespacho: e.dua?.tasaDespacho ?? "0.00",
                  igv: e.dua?.igv ?? "0.00",
                  ipm: e.dua?.ipm ?? "0.00",
                  percepcion: e.dua?.percepcion ?? "0.00",
                  series:
                    e.dua?.series.map((s) => ({
                      adValorem: s.adValorem,
                      skuIds: [...(s.skuIds ?? [])],
                    })) ?? [],
                }}
              />
            </div>
          </details>
        )}
      </Tarjeta>

      <Tarjeta titulo="Gastos">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-semibold">Concepto</th>
                <th className="py-2 pr-3 font-semibold">Comprobante</th>
                <th className="py-2 pr-3 text-right font-semibold">Sin IGV</th>
                <th className="py-2 pr-3 text-right font-semibold">IGV</th>
                <th className="py-2 pr-3 text-right font-semibold">Total</th>
                <th className="py-2 pr-3 text-right font-semibold">Al costo (S/)</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {e.gastos.map((g) => {
                // Un estimado ya reemplazado por su comprobante real no cuenta para el costo.
                const reemplazado = e.gastos.some((o) => o.reemplazaA === g.id && !o.anulado);
                return (
                  <tr
                    key={g.id}
                    className={`border-b align-top last:border-0 ${g.anulado ? "text-muted-foreground line-through" : reemplazado ? "text-muted-foreground" : ""}`}
                    data-testid={`gasto-${g.concepto}${g.estimado ? "-estimado" : ""}`}
                  >
                    <td className="py-2 pr-3">
                      {NOMBRE_CONCEPTO_GASTO[g.concepto]}
                      {g.estimado && (
                        <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold no-underline">
                          {reemplazado ? "estimado · reemplazado" : "estimado"}
                        </span>
                      )}
                      {g.reemplazaA && (
                        <span className="block text-xs text-muted-foreground">
                          reemplaza a un estimado
                        </span>
                      )}
                      {!CONCEPTOS_AL_COSTO.has(g.concepto) && (
                        <span className="block text-xs text-muted-foreground">
                          no entra al costo
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {NOMBRE_COMPROBANTE_GASTO[g.comprobante]}
                      {g.numeroComprobante && (
                        <span className="block text-xs text-muted-foreground">
                          {g.numeroComprobante} · {formatoFecha(g.fechaEmision)}
                        </span>
                      )}
                      {g.moneda === "USD" && g.tipoCambio && (
                        <span className="block text-xs text-muted-foreground">
                          TC {g.tipoCambio}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoMonto(g.base, g.moneda)}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoMonto(g.igv, g.moneda)}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoMonto(g.total, g.moneda)}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {g.montoAlCosto && !reemplazado ? formatoSoles(g.montoAlCosto) : "—"}
                    </td>
                    <td className="py-2">
                      {gestiona && abierto && !g.anulado && (
                        <FormularioAccion
                          accion={accionAnularGasto.bind(null, e.id, g.id)}
                          boton="Anular"
                          variante="outline"
                          tamano="sm"
                          confirmar="¿Anular este gasto? No se edita: tendrías que registrarlo de nuevo."
                          className="flex flex-col gap-2"
                        >
                          <Input
                            name="motivo"
                            aria-label="Motivo de la anulación"
                            placeholder="Motivo"
                            maxLength={500}
                            className="w-40"
                          />
                        </FormularioAccion>
                      )}
                    </td>
                  </tr>
                );
              })}
              {e.gastos.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-muted-foreground">
                    Aún no hay gastos registrados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {estimadosVigentes.length > 0 && (
          <p
            className="mt-3 rounded-md border border-destructive/40 px-3 py-2 text-sm"
            role="status"
            data-testid="aviso-estimados"
          >
            Hay{" "}
            {estimadosVigentes.length === 1
              ? "1 gasto estimado"
              : `${String(estimadosVigentes.length)} gastos estimados`}{" "}
            sin reemplazar. Hay que reemplazarlos por el comprobante real antes de liquidar.
          </p>
        )}
        {gestiona && abierto && (
          <details className="mt-4 rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-semibold">Registrar un gasto</summary>
            <div className="mt-4">
              <FormularioGasto
                importacionId={e.id}
                hoy={hoyLima()}
                conceptos={(Object.keys(NOMBRE_CONCEPTO_GASTO) as ConceptoGasto[]).map((c) => ({
                  valor: c,
                  nombre: NOMBRE_CONCEPTO_GASTO[c],
                  alCosto: CONCEPTOS_AL_COSTO.has(c),
                }))}
                estimados={estimadosVigentes.map((g) => ({
                  id: g.id,
                  nombre: `${NOMBRE_CONCEPTO_GASTO[g.concepto]} · estimado ${formatoMonto(g.total, g.moneda)}`,
                }))}
              />
            </div>
          </details>
        )}
      </Tarjeta>

      {e.costos && (
        <Tarjeta
          titulo={e.estado === "liquidada" ? "Costo final por SKU" : "Costo provisional por SKU"}
        >
          {e.costos.liquidacion ? (
            <div className="overflow-x-auto" data-testid="costo-final">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">SKU</th>
                    <th className="py-2 pr-3 text-right font-semibold">Recibidas</th>
                    <th className="py-2 pr-3 text-right font-semibold">Costo provisional</th>
                    <th className="py-2 pr-3 text-right font-semibold">Costo final</th>
                    <th className="py-2 pr-3 text-right font-semibold">Unitario final</th>
                    <th className="py-2 pr-3 text-right font-semibold">D</th>
                    <th className="py-2 pr-3 text-right font-semibold">Al stock</th>
                    <th className="py-2 text-right font-semibold">Al costo de ventas</th>
                  </tr>
                </thead>
                <tbody>
                  {e.costos.liquidacion.map((l) => (
                    <tr key={l.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">{nombreSku.get(l.skuId) ?? l.skuId}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{l.cantidadRecibida}</td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(l.costoIngresado)}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(l.costoFinal)}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoCosto(l.costoUnitarioFinal)}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(l.diferencia)}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(l.parteStock)}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(l.parteCostoVentas)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : e.costos.provisional ? (
            <div className="overflow-x-auto" data-testid="costo-provisional">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">SKU</th>
                    <th className="py-2 pr-3 text-right font-semibold">Costo unitario</th>
                    <th className="py-2 text-right font-semibold">Costo de la línea</th>
                  </tr>
                </thead>
                <tbody>
                  {e.costos.provisional.map((c) => (
                    <tr key={c.skuId} className="border-b last:border-0">
                      <td className="py-2 pr-3">{nombreSku.get(c.skuId) ?? c.skuId}</td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                        {formatoCosto(c.costoUnitario)}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap tabular-nums">
                        {formatoSoles(c.costoLinea)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-muted-foreground">
                Es el costo con los gastos registrados hasta hoy, incluidos los estimados. Cambia
                hasta que se liquide.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              El costo se calcula cuando se registra la DUA.
            </p>
          )}
        </Tarjeta>
      )}

      {liberar && (
        <Tarjeta titulo="Te toca liberarlo">
          <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
            Darías la liberación {String(vigentes + 1)} de {String(e.nivelesRequeridos)}.{" "}
            {e.tramoLiberacion === "gerencia"
              ? "Por encima de S/ 5,000 lo libera gerencia: dos personas distintas (admin o gerente), en cualquier orden. "
              : ""}
            Revisa proveedor, productos, FOB y gastos antes de liberar.
          </p>
          <div className="flex flex-wrap items-start gap-6">
            <BotonAccion accion={accionLiberarImportacion.bind(null, e.id)} variante="default">
              Liberar
            </BotonAccion>
            <FormularioAccion
              accion={accionRechazarImportacion.bind(null, e.id)}
              boton="Rechazar"
              variante="destructive"
              className="flex flex-wrap items-end gap-3"
            >
              <Campo id="motivo" etiqueta="Motivo del rechazo">
                <Input id="motivo" name="motivo" maxLength={500} className="w-72 max-w-full" />
              </Campo>
            </FormularioAccion>
          </div>
        </Tarjeta>
      )}

      {gestiona && (e.estado === "borrador" || e.estado === "por_liberar") && esSuyo && (
        <Tarjeta titulo="Liberación">
          {e.estado === "borrador" ? (
            <FormularioAccion
              accion={accionEnviarImportacion.bind(null, e.id)}
              boton="Enviar a liberación"
              className="grid gap-4"
            >
              {e.moneda === "USD" ? (
                <Campo
                  id="tipoCambio"
                  etiqueta="Tipo de cambio de hoy (SUNAT venta)"
                  ayuda="Con él se pasa el FOB a soles para saber cuántas liberaciones necesita."
                >
                  <Input id="tipoCambio" name="tipoCambio" inputMode="decimal" className="w-40" />
                </Campo>
              ) : (
                <p className="text-sm text-muted-foreground">
                  El FOB ya está en soles: se envía tal cual.
                </p>
              )}
            </FormularioAccion>
          ) : (
            <div>
              <BotonAccion accion={accionRetirarImportacion.bind(null, e.id)} variante="outline">
                Retirar a borrador
              </BotonAccion>
              <p className="mt-3 text-xs text-muted-foreground">
                Retirarlo a borrador permite cambiarlo; las liberaciones que ya tenga dejan de
                contar.
              </p>
            </div>
          )}
        </Tarjeta>
      )}

      {gestiona &&
        (SE_ANULA.has(e.estado) || (e.estado === "recibida_parcial" && !e.pendienteCerrado)) && (
          <Tarjeta titulo="Acciones">
            <div className="flex flex-wrap items-start gap-3">
              {e.estado === "recibida_parcial" && !e.pendienteCerrado && (
                <BotonAccion
                  accion={accionCerrarPendiente.bind(null, e.id)}
                  variante="outline"
                  confirmar="¿Cerrar lo pendiente? El proveedor no enviará ni repondrá lo que falta."
                >
                  Cerrar (lo pendiente no llegará)
                </BotonAccion>
              )}
              {SE_ANULA.has(e.estado) && (
                <BotonAccion
                  accion={accionAnularImportacion.bind(null, e.id)}
                  variante="destructive"
                  confirmar={`¿Anular el expediente ${e.numero}? No se puede deshacer.`}
                >
                  Anular expediente
                </BotonAccion>
              )}
            </div>
          </Tarjeta>
        )}

      {e.liberaciones.length > 0 && (
        <Tarjeta titulo="Historial de liberaciones">
          <ul className="divide-y text-sm" data-testid="historial-liberaciones">
            {e.liberaciones.map((l) => (
              <li
                key={`${String(l.ronda)}-${String(l.nivel)}-${l.usuario}`}
                className={l.ronda === e.ronda ? "py-2" : "py-2 text-muted-foreground"}
              >
                <span className="font-medium">
                  {l.decision === "liberada" ? "Liberó" : "Rechazó"}
                </span>{" "}
                {l.usuario} · nivel {l.nivel} · {formatoFechaHora(l.fecha)}
                {l.ronda !== e.ronda && " · ronda anterior, ya no cuenta"}
                {l.motivo && <span className="block">Motivo: {l.motivo}</span>}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
    </div>
  );
}
