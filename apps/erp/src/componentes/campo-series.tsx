"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState } from "react";

// Escaneo de números de serie (garantias.md 4.1 y 4.3, entrega 10.5e): el lector escribe la serie
// y manda Enter; cada lectura agrega una. `core` normaliza y valida; aquí solo se evita repetir.

/** Como la guarda `core` (mayúsculas, sin espacios ni guiones al borde), para no repetir. */
function limpiar(texto: string): string {
  return texto
    .trim()
    .replace(/^[-\s]+|[-\s]+$/g, "")
    .toUpperCase();
}

/** Lista de series controlada: la usa quien arma las líneas (recepción, transferencia, caja…). */
export function CampoSeries({
  etiqueta,
  series,
  alCambiar,
  esperadas,
}: {
  /** Para leerlo con lector de pantalla y en las pruebas, por ejemplo «Series de SKU-1». */
  etiqueta: string;
  series: readonly string[];
  alCambiar: (series: string[]) => void;
  /** Cuántas deberían ser (las unidades de la línea). */
  esperadas?: number;
}) {
  const [texto, setTexto] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);

  function agregar() {
    const s = limpiar(texto);
    if (s === "") return;
    if (series.includes(s)) {
      setAviso(`La serie ${s} ya está en la lista.`);
    } else {
      alCambiar([...series, s]);
      setAviso(null);
    }
    setTexto("");
  }

  const cuadra = esperadas === undefined || series.length === esperadas;
  return (
    <div className="space-y-2" data-testid={`series-${etiqueta}`}>
      <div className="flex max-w-md items-center gap-2">
        <Input
          value={texto}
          onChange={(e) => setTexto(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              agregar();
            }
          }}
          placeholder="Escanea o escribe la serie"
          aria-label={etiqueta}
          autoComplete="off"
          className="h-8"
        />
        <Button type="button" size="sm" variant="outline" onClick={agregar}>
          Agregar
        </Button>
      </div>
      {series.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {series.map((s) => (
            <li
              key={s}
              className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 font-mono text-xs"
            >
              {s}
              <button
                type="button"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => alCambiar(series.filter((x) => x !== s))}
                aria-label={`Quitar la serie ${s}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <p
        className={
          cuadra ? "text-xs text-muted-foreground" : "text-xs font-semibold text-destructive"
        }
        data-testid="cuenta-series"
      >
        {esperadas === undefined
          ? `${String(series.length)} ${series.length === 1 ? "serie" : "series"}`
          : `${String(series.length)} de ${String(esperadas)} series`}
      </p>
      {aviso && <p className="text-xs text-destructive">{aviso}</p>}
    </div>
  );
}

/** Lo mismo dentro de un formulario: deja el JSON `["S1", …]` en el campo oculto `name`. */
export function CampoSeriesFormulario({
  name,
  etiqueta,
  esperadas,
}: {
  name: string;
  etiqueta: string;
  esperadas?: number;
}) {
  const [series, setSeries] = useState<string[]>([]);
  return (
    <>
      <CampoSeries
        etiqueta={etiqueta}
        series={series}
        alCambiar={setSeries}
        esperadas={esperadas}
      />
      <input type="hidden" name={name} value={JSON.stringify(series)} />
    </>
  );
}

/**
 * Las series de varias líneas fijas (enviar una transferencia, despachar un pedido): una lista
 * por SKU y el JSON `{ [skuId]: ["S1", …] }` en el campo oculto `name`.
 */
export function SeriesDeLineas({
  lineas,
  name = "series",
}: {
  lineas: readonly { skuId: string; etiqueta: string; cantidad: number }[];
  name?: string;
}) {
  const [series, setSeries] = useState<Record<string, string[]>>({});
  return (
    <div className="space-y-3">
      {lineas.map((l) => (
        <div key={l.skuId} className="space-y-1">
          <p className="text-sm font-semibold">{l.etiqueta}</p>
          <CampoSeries
            etiqueta={`Series de ${l.etiqueta}`}
            series={series[l.skuId] ?? []}
            esperadas={l.cantidad}
            alCambiar={(s) => setSeries((actual) => ({ ...actual, [l.skuId]: s }))}
          />
        </div>
      ))}
      <input type="hidden" name={name} value={JSON.stringify(series)} />
    </div>
  );
}
