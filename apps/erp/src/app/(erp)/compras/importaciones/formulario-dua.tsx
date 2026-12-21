"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Campo } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { accionRegistrarDua } from "./acciones";

interface SerieEscrita {
  adValorem: string;
  skuIds: string[];
}

export interface DuaInicial {
  numero: string;
  fechaNumeracion: string;
  tipoCambio: string;
  tasaDespacho: string;
  igv: string;
  ipm: string;
  percepcion: string;
  series: { adValorem: string; skuIds: string[] }[];
}

/**
 * Registro de la DUA (o su corrección antes de liquidar): los montos se copian de la declaración,
 * el ERP no calcula tributos. Cada serie trae su ad valorem y los SKU que cubre; con una sola
 * serie, sin marcar SKU, cubre todo el expediente.
 */
export function FormularioDua({
  importacionId,
  moneda,
  productos,
  inicial,
}: {
  importacionId: string;
  moneda: "USD" | "PEN";
  productos: { skuId: string; codigoSku: string }[];
  inicial: DuaInicial;
}) {
  const [series, setSeries] = useState<SerieEscrita[]>(
    inicial.series.length > 0 ? inicial.series : [{ adValorem: "0.00", skuIds: [] }],
  );

  function cambiar(i: number, cambio: Partial<SerieEscrita>) {
    setSeries((s) => s.map((x, j) => (j === i ? { ...x, ...cambio } : x)));
  }

  const json = JSON.stringify(series.map((s, i) => ({ numero: i + 1, ...s })));

  return (
    <FormularioAccion
      accion={accionRegistrarDua.bind(null, importacionId)}
      boton="Guardar DUA"
      className="grid gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo id="dua-numero" etiqueta="Número de la DUA">
          <Input id="dua-numero" name="numero" maxLength={40} defaultValue={inicial.numero} />
        </Campo>
        <Campo id="dua-fecha" etiqueta="Fecha de numeración">
          <Input
            id="dua-fecha"
            name="fechaNumeracion"
            type="date"
            defaultValue={inicial.fechaNumeracion}
          />
        </Campo>
        <Campo
          id="dua-tc"
          etiqueta="Tipo de cambio de la DUA"
          ayuda={
            moneda === "PEN"
              ? "Expediente en soles: 1.000."
              : "SUNAT venta de la fecha de numeración, con 3 decimales."
          }
        >
          <Input
            id="dua-tc"
            name="tipoCambio"
            inputMode="decimal"
            defaultValue={inicial.tipoCambio}
          />
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <Campo id="dua-tasa" etiqueta="Tasa de despacho (S/)">
          <Input
            id="dua-tasa"
            name="tasaDespacho"
            inputMode="decimal"
            defaultValue={inicial.tasaDespacho}
          />
        </Campo>
        <Campo
          id="dua-igv"
          etiqueta="IGV de importación (S/)"
          ayuda="Crédito fiscal: no entra al costo."
        >
          <Input id="dua-igv" name="igv" inputMode="decimal" defaultValue={inicial.igv} />
        </Campo>
        <Campo id="dua-ipm" etiqueta="IPM (S/)" ayuda="Crédito fiscal: no entra al costo.">
          <Input id="dua-ipm" name="ipm" inputMode="decimal" defaultValue={inicial.ipm} />
        </Campo>
        <Campo
          id="dua-percepcion"
          etiqueta="Percepción (S/)"
          ayuda="Pago a cuenta: no entra al costo."
        >
          <Input
            id="dua-percepcion"
            name="percepcion"
            inputMode="decimal"
            defaultValue={inicial.percepcion}
          />
        </Campo>
      </div>

      <fieldset className="space-y-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-semibold">Series de la DUA (ad valorem, en S/)</legend>
        {series.map((s, i) => (
          <div key={i} className="space-y-2 border-b pb-3 last:border-0 last:pb-0">
            <div className="flex flex-wrap items-end gap-3">
              <Campo
                id={`serie-${String(i + 1)}`}
                etiqueta={`Ad valorem de la serie ${String(i + 1)}`}
              >
                <Input
                  id={`serie-${String(i + 1)}`}
                  inputMode="decimal"
                  className="w-40"
                  value={s.adValorem}
                  onChange={(e) => cambiar(i, { adValorem: e.currentTarget.value })}
                />
              </Campo>
              {series.length > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSeries((x) => x.filter((_, j) => j !== i))}
                >
                  Quitar serie {i + 1}
                </Button>
              )}
            </div>
            {series.length > 1 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span className="text-muted-foreground">Productos que cubre:</span>
                {productos.map((p) => (
                  <label key={p.skuId} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={s.skuIds.includes(p.skuId)}
                      onChange={(e) =>
                        cambiar(i, {
                          skuIds: e.currentTarget.checked
                            ? [...s.skuIds, p.skuId]
                            : s.skuIds.filter((x) => x !== p.skuId),
                        })
                      }
                    />
                    {p.codigoSku}
                  </label>
                ))}
              </div>
            )}
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setSeries((x) => [...x, { adValorem: "0.00", skuIds: [] }])}
        >
          Agregar serie
        </Button>
        <p className="text-xs text-muted-foreground">
          Cada serie se reparte por FOB solo entre los productos que cubre. Con una sola serie cubre
          todo el expediente.
        </p>
        <input type="hidden" name="series" value={json} />
      </fieldset>
    </FormularioAccion>
  );
}
