"use client";

import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Campo } from "@/componentes/campos";
import { CampoSeries } from "@/componentes/campo-series";
import { FormularioAccion } from "@/componentes/formulario-accion";
import type { ResultadoAccion } from "@/servidor/acciones";

interface Existencia {
  skuId: string;
  codigoSku: string;
  talla: string | null;
  color: string | null;
  almacenId: string;
  almacen: string;
  tipo: string;
  cantidad: number;
}

type Accion = (previo: ResultadoAccion, f: FormData) => Promise<ResultadoAccion>;

/**
 * Activar el número de serie (garantias.md 4.6, GS-P4): con stock, se escanea la serie de cada
 * unidad que ya hay, por SKU y almacén. Con tránsito no se puede (lo dice `core`).
 */
export function ActivarSerie({
  existencias,
  accion,
}: {
  existencias: readonly Existencia[];
  accion: Accion;
}) {
  const conStock = existencias.filter((e) => e.tipo !== "transito");
  const enTransito = existencias.some((e) => e.tipo === "transito");
  const clave = (e: Existencia) => `${e.skuId}|${e.almacenId}`;
  const [series, setSeries] = useState<Record<string, string[]>>({});
  const json = JSON.stringify(
    conStock.map((e) => ({
      skuId: e.skuId,
      almacenId: e.almacenId,
      series: series[clave(e)] ?? [],
    })),
  );
  return (
    <FormularioAccion
      accion={accion}
      boton="Activar número de serie"
      confirmar="¿Activar el número de serie? Desde ahora cada recepción, venta, transferencia y devolución de este producto pedirá la serie de cada unidad."
      className="space-y-4"
    >
      {enTransito && (
        <p className="text-sm font-semibold text-destructive">
          Hay unidades en tránsito: recíbelas antes de activar la serie.
        </p>
      )}
      {conStock.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No hay stock: se activa sin registrar series.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Escanea la serie de cada unidad que hay hoy. Tienen que cuadrar con el stock de cada
            almacén.
          </p>
          {conStock.map((e) => (
            <div key={clave(e)} className="space-y-1">
              <p className="text-sm font-semibold">
                {e.codigoSku}
                {[e.talla, e.color].filter(Boolean).length > 0 &&
                  ` · ${[e.talla, e.color].filter(Boolean).join(" · ")}`}{" "}
                <span className="font-normal text-muted-foreground">en {e.almacen}</span>
              </p>
              <CampoSeries
                etiqueta={`Series de ${e.codigoSku} en ${e.almacen}`}
                series={series[clave(e)] ?? []}
                esperadas={e.cantidad}
                alCambiar={(s) => setSeries((actual) => ({ ...actual, [clave(e)]: s }))}
              />
            </div>
          ))}
        </>
      )}
      <input type="hidden" name="seriesExistentes" value={json} />
    </FormularioAccion>
  );
}

export function DesactivarSerie({ accion }: { accion: Accion }) {
  return (
    <FormularioAccion
      accion={accion}
      boton="Desactivar número de serie"
      variante="outline"
      className="grid max-w-xl gap-3"
    >
      <p className="text-sm text-muted-foreground">
        Solo sin stock y sin casos de garantía abiertos. Las series ya registradas se conservan.
      </p>
      <Campo id="motivoSerie" etiqueta="Motivo">
        <Input id="motivoSerie" name="motivo" maxLength={300} />
      </Campo>
    </FormularioAccion>
  );
}
