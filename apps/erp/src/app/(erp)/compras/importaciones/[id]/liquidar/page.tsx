import {
  esErrorDeNegocio,
  obtenerImportacion,
  puedeEnAlgunLocal,
  verLiquidacionPropuesta,
  type CalculoLiquidacion,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { NOMBRE_ESTADO_IMPORTACION } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionLiquidarImportacion } from "../../acciones";

export const metadata: Metadata = { title: "Liquidar importación" };

/** Antes de confirmar: lo que pasará con el costo de cada SKU (sección 9). No escribe nada. */
export default async function PaginaLiquidar({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  // Liquidar cambia el costo de todo el stock: solo `importaciones.liquidar` ve esta pantalla.
  if (!puedeEnAlgunLocal(actor, "importaciones.liquidar")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const e = await obtenerImportacion(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "IMPORTACION_NO_EXISTE") notFound();
    throw error;
  });
  const atras = (
    <Link
      href={`/compras/importaciones/${e.id}`}
      className="text-sm text-aspire-indigo hover:underline"
    >
      ← Expediente {e.numero}
    </Link>
  );
  const sePuede =
    e.estado === "recibida" || (e.estado === "recibida_parcial" && e.pendienteCerrado);
  if (!sePuede) {
    return (
      <section className="space-y-3 rounded-xl border bg-card p-6" data-testid="no-se-liquida">
        {atras}
        <h1 className="font-display text-xl font-bold text-aspire-azul">Liquidar {e.numero}</h1>
        <p className="text-sm text-muted-foreground">
          El expediente está «{NOMBRE_ESTADO_IMPORTACION[e.estado]}»
          {e.estado === "recibida_parcial"
            ? ": primero cierra lo pendiente (el proveedor no lo enviará) o termina de recibirlo."
            : ": no se puede liquidar."}
        </p>
      </section>
    );
  }

  let calculo: CalculoLiquidacion | null = null;
  let problema: string | null = null;
  try {
    calculo = await verLiquidacionPropuesta(actor, e.id);
  } catch (error) {
    if (!esErrorDeNegocio(error)) throw error;
    problema = error.message;
  }
  const nombreSku = new Map(
    e.lineas.map((l) => [
      l.skuId,
      `${l.codigoSku} · ${[l.producto, l.talla, l.color].filter(Boolean).join(" · ")}`,
    ]),
  );
  const esSuyo = e.creadoPor === actor.nombre;

  return (
    <div className="space-y-6">
      {atras}
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Liquidar {e.numero}</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Al liquidar, el costo de cada SKU pasa de provisional a final. La diferencia (D) se aplica a
        lo que queda en stock, hasta la cantidad importada; lo ya vendido conserva su costo y esa
        parte va al costo de ventas del mes. No se puede deshacer ni agregar gastos después.
      </p>

      {problema && (
        <p
          role="alert"
          data-testid="mensaje-error"
          className="text-sm font-semibold text-destructive"
        >
          {problema}
        </p>
      )}

      {calculo && (
        <Tarjeta titulo="Lo que pasará, por SKU">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="propuesta-liquidacion">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-semibold">SKU</th>
                  <th className="py-2 pr-3 text-right font-semibold">Costo provisional</th>
                  <th className="py-2 pr-3 text-right font-semibold">Costo final</th>
                  <th className="py-2 pr-3 text-right font-semibold">Diferencia (D)</th>
                  <th className="py-2 pr-3 text-right font-semibold">Se aplica a</th>
                  <th className="py-2 pr-3 text-right font-semibold">Al stock</th>
                  <th className="py-2 text-right font-semibold">Al costo de ventas</th>
                </tr>
              </thead>
              <tbody>
                {calculo.lineas.map((l) => (
                  <tr
                    key={l.skuId}
                    className="border-b align-top last:border-0"
                    data-testid={`liquidacion-${nombreSku.get(l.skuId)?.split(" · ")[0] ?? l.skuId}`}
                  >
                    <td className="py-2 pr-3">
                      {nombreSku.get(l.skuId) ?? l.skuId}
                      {l.ajustes.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {l.ajustes.map((a) => (
                            <li key={a.almacenId}>
                              {calculo.almacenes[a.almacenId] ?? a.almacenId}: {a.unidades} u. ·{" "}
                              {formatoSoles(a.monto)} · promedio {formatoCosto(a.promedioAnterior)}{" "}
                              →{" "}
                              <span className="font-semibold text-foreground">
                                {formatoCosto(a.promedioNuevo)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoSoles(l.costoIngresado)}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoSoles(l.costoFinal)}
                      <span className="block text-xs text-muted-foreground">
                        {formatoCosto(l.costoUnitarioFinal)} c/u
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoSoles(l.diferencia)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {l.unidadesAplicadas} de {l.cantidadRecibida} u.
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
          <p className="mt-3 text-xs text-muted-foreground">
            Debajo de cada SKU: el movimiento de ajuste de costo por almacén y su promedio nuevo.
          </p>
        </Tarjeta>
      )}

      <Tarjeta titulo="Confirmar">
        {esSuyo && (
          <p className="mb-3 max-w-2xl text-sm text-muted-foreground" data-testid="aviso-creador">
            Registraste este expediente: lo liquida otra persona de gerencia (es una segunda mirada,
            como la liberación).
          </p>
        )}
        <BotonAccion
          accion={accionLiquidarImportacion.bind(null, e.id)}
          variante="default"
          confirmar={`¿Liquidar el expediente ${e.numero}? El costo final entra al kardex y no se puede deshacer.`}
        >
          Confirmar liquidación
        </BotonAccion>
      </Tarjeta>
    </div>
  );
}
