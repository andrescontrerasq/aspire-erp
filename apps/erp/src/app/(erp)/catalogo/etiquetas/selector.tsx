"use client";

import { MAX_COPIAS_POR_SKU, MAX_ETIQUETAS_POR_IMPRESION } from "@aspire/core/cliente";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Tarjeta } from "@/componentes/campos";
import { accionBuscarParaEtiquetas } from "./acciones";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

export interface FilaEtiqueta {
  skuId: string;
  codigoSku: string;
  producto: string;
  detalle: string;
  precioBase: string | null;
  copias: number;
}

interface Encontrado {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  precioBase: string | null;
}

function detalle(talla: string | null, color: string | null): string {
  return [talla, color].filter((x): x is string => x !== null && x !== "").join(" · ");
}

/** Elige SKUs y copias; la vista previa e impresión se abre en otra pestaña. */
export function SelectorEtiquetas({ iniciales }: { iniciales: FilaEtiqueta[] }) {
  const lista = usePaginaLista();
  const [filas, setFilas] = useState<FilaEtiqueta[]>(iniciales);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<Encontrado[] | null>(null);
  const [buscando, empezar] = useTransition();

  function agregar(e: Encontrado) {
    setFilas((actual) =>
      actual.some((f) => f.skuId === e.id)
        ? actual.map((f) =>
            f.skuId === e.id ? { ...f, copias: Math.min(f.copias + 1, MAX_COPIAS_POR_SKU) } : f,
          )
        : [
            ...actual,
            {
              skuId: e.id,
              codigoSku: e.codigoSku,
              producto: e.producto,
              detalle: detalle(e.talla, e.color),
              precioBase: e.precioBase,
              copias: 1,
            },
          ],
    );
  }

  function buscar() {
    const t = texto.trim();
    if (t === "") return;
    empezar(async () => {
      const encontrados = await accionBuscarParaEtiquetas(t);
      // Un código de barras escaneado que da un solo SKU se agrega directo (flujo del lector).
      const [unico] = encontrados;
      if (/^\d{8,14}$/.test(t) && encontrados.length === 1 && unico) {
        agregar(unico);
        setTexto("");
        setResultados(null);
        return;
      }
      setResultados(encontrados);
    });
  }

  const validas = filas.filter(
    (f) => Number.isInteger(f.copias) && f.copias >= 1 && f.copias <= MAX_COPIAS_POR_SKU,
  );
  const total = validas.reduce((n, f) => n + f.copias, 0);
  const hayInvalidas = validas.length !== filas.length;
  const excede = total > MAX_ETIQUETAS_POR_IMPRESION;
  const enlace = `/etiquetas/imprimir?s=${filas
    .map((f) => `${f.skuId}:${String(f.copias)}`)
    .join(",")}`;

  return (
    <div className="space-y-6">
      <Tarjeta titulo="Agregar SKUs">
        <form
          className="flex max-w-xl flex-wrap items-end gap-3"
          aria-label="Buscar SKUs para etiquetas"
          onSubmit={(e) => {
            e.preventDefault();
            buscar();
          }}
        >
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-semibold">Nombre, código o código de barras</span>
            <Input
              value={texto}
              onChange={(e) => setTexto(e.currentTarget.value)}
              placeholder="Escanea o escribe"
              autoFocus
            />
          </label>
          <Button type="submit" variant="outline" disabled={!lista || buscando}>
            {buscando ? "Buscando…" : "Buscar"}
          </Button>
        </form>

        {resultados && (
          <div className="mt-4" data-testid="resultados-etiquetas">
            {resultados.length === 0 ? (
              <p className="text-sm text-muted-foreground">No se encontró ningún SKU activo.</p>
            ) : (
              <ul className="divide-y text-sm">
                {resultados.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                    <span>
                      <span className="font-medium">{r.codigoSku}</span> · {r.producto}
                      {r.precioBase === null && (
                        <span className="ml-2 text-destructive">sin precio</span>
                      )}
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={() => agregar(r)}>
                      Agregar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Tarjeta>

      <Tarjeta titulo="Etiquetas a imprimir">
        {filas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Todavía no hay SKUs. Búscalos arriba o entra desde la ficha de un producto.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-semibold">SKU</th>
                    <th className="py-2 pr-4 font-semibold">Producto</th>
                    <th className="py-2 pr-4 text-right font-semibold">Precio</th>
                    <th className="py-2 pr-4 font-semibold">Copias</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr
                      key={f.skuId}
                      className="border-b last:border-0"
                      data-testid={`fila-etiqueta-${f.codigoSku}`}
                    >
                      <td className="whitespace-nowrap py-2 pr-4 font-medium">{f.codigoSku}</td>
                      <td className="py-2 pr-4">
                        {f.producto}
                        {f.detalle && <span className="text-muted-foreground"> · {f.detalle}</span>}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-4 text-right tabular-nums">
                        {f.precioBase === null ? (
                          <span className="text-destructive">sin precio</span>
                        ) : (
                          `S/ ${f.precioBase}`
                        )}
                      </td>
                      <td className="py-2 pr-4">
                        <Input
                          type="number"
                          min={1}
                          max={MAX_COPIAS_POR_SKU}
                          value={Number.isNaN(f.copias) ? "" : f.copias}
                          aria-label={`Copias de ${f.codigoSku}`}
                          className="w-20"
                          onChange={(e) => {
                            const valor = e.currentTarget.value;
                            const copias = /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
                            setFilas((actual) =>
                              actual.map((x) => (x.skuId === f.skuId ? { ...x, copias } : x)),
                            );
                          }}
                        />
                      </td>
                      <td className="py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setFilas((actual) => actual.filter((x) => x.skuId !== f.skuId))
                          }
                        >
                          Quitar
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {hayInvalidas && (
              <p role="alert" className="text-sm font-semibold text-destructive">
                Las copias van de 1 a {MAX_COPIAS_POR_SKU} por SKU.
              </p>
            )}
            {excede && (
              <p role="alert" className="text-sm font-semibold text-destructive">
                Máximo {MAX_ETIQUETAS_POR_IMPRESION} etiquetas por impresión (van {total}).
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {hayInvalidas || excede ? (
                <Button type="button" disabled>
                  Vista previa e imprimir
                </Button>
              ) : (
                <Link href={enlace} target="_blank" className={variantesBoton()}>
                  Vista previa e imprimir
                </Link>
              )}
              <span className="text-sm text-muted-foreground" data-testid="total-etiquetas">
                {total} {total === 1 ? "etiqueta" : "etiquetas"}
              </span>
            </div>
          </div>
        )}
      </Tarjeta>
    </div>
  );
}
