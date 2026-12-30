"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Fragment, useState, useTransition } from "react";
import { CampoSeries } from "@/componentes/campo-series";
import { EscanerCamara } from "@/componentes/escaner-camara";

export interface Encontrado {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  /** El producto pide una serie por unidad (garantias.md 4.1). */
  controlaSerie?: boolean;
}

interface Linea {
  skuId: string;
  codigoSku: string;
  descripcion: string;
  cantidad: string;
  controlaSerie: boolean;
  series: string[];
}

function descripcion(e: Encontrado): string {
  return [e.producto, e.talla, e.color].filter((x): x is string => Boolean(x)).join(" · ");
}

/** Pitido corto: agudo si entró, grave si no. */
function pitar(ok: boolean) {
  try {
    const contexto = new AudioContext();
    const oscilador = contexto.createOscillator();
    oscilador.frequency.value = ok ? 1200 : 300;
    oscilador.connect(contexto.destination);
    oscilador.start();
    oscilador.stop(contexto.currentTime + (ok ? 0.08 : 0.3));
    oscilador.onended = () => void contexto.close();
  } catch {
    // Sin audio: el mensaje en pantalla basta.
  }
}

/**
 * Escanea (lector o cámara) o busca SKUs y arma las líneas con su cantidad. Cada lectura del
 * mismo SKU suma 1. Deja el JSON `[{ skuId, cantidad }]` en un campo oculto `nombreCampo`.
 * `buscar` es la Server Action de búsqueda de cada pantalla (verifica su propio permiso).
 * `sugeridos`: SKUs para agregar con un toque, para la mercadería que llega sin código.
 * Con `nombreSeries`, un SKU que controla serie pide sus series (una por unidad) y deja el JSON
 * `{ [skuId]: ["S1", …] }` en ese campo oculto (10.5e).
 */
export function ListaEscaneo({
  nombreCampo,
  etiqueta,
  vacio,
  buscar: buscarEnServidor,
  sugeridos,
  nombreSeries,
}: {
  nombreCampo: string;
  nombreSeries?: string;
  etiqueta: string;
  vacio: string;
  buscar: (texto: string) => Promise<Encontrado[]>;
  sugeridos?: { titulo: string; skus: Encontrado[] };
}) {
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<Encontrado[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [buscando, empezar] = useTransition();

  function agregar(e: Encontrado) {
    setLineas((actual) =>
      actual.some((l) => l.skuId === e.id)
        ? actual.map((l) =>
            l.skuId === e.id ? { ...l, cantidad: String((Number(l.cantidad) || 0) + 1) } : l,
          )
        : [
            ...actual,
            {
              skuId: e.id,
              codigoSku: e.codigoSku,
              descripcion: descripcion(e),
              cantidad: "1",
              controlaSerie: Boolean(nombreSeries && e.controlaSerie),
              series: [],
            },
          ],
    );
  }

  function buscar(valor: string, desdeCamara = false) {
    const t = valor.trim();
    if (t === "") return;
    empezar(async () => {
      const encontrados = await buscarEnServidor(t);
      const [unico] = encontrados;
      // Un código escaneado que da un solo SKU se agrega directo (flujo del lector y la cámara).
      if ((desdeCamara || /^\d{8,14}$/.test(t)) && encontrados.length === 1 && unico) {
        agregar(unico);
        pitar(true);
        setAviso(`${unico.codigoSku} +1`);
        setTexto("");
        setResultados(null);
        return;
      }
      if (desdeCamara) {
        pitar(false);
        setAviso(`El código ${t} no es de ningún producto.`);
        return;
      }
      setAviso(null);
      setResultados(encontrados);
    });
  }

  const json = JSON.stringify(
    lineas.map((l) => ({ skuId: l.skuId, cantidad: Number(l.cantidad) })),
  );
  const seriesJson = JSON.stringify(
    Object.fromEntries(lineas.filter((l) => l.controlaSerie).map((l) => [l.skuId, l.series])),
  );
  const unidades = lineas.reduce((n, l) => n + (Number(l.cantidad) || 0), 0);

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={etiqueta}>
      <div className="flex max-w-xl flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-semibold">{etiqueta}</span>
          <Input
            value={texto}
            onChange={(e) => setTexto(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                buscar(texto);
              }
            }}
            placeholder="Escanea o escribe nombre o código"
            autoComplete="off"
            autoFocus
          />
        </label>
        <Button type="button" variant="outline" onClick={() => buscar(texto)} disabled={buscando}>
          {buscando ? "Buscando…" : "Buscar"}
        </Button>
      </div>
      <EscanerCamara alLeer={(codigo) => buscar(codigo, true)} />
      {aviso && (
        <p className="text-sm font-semibold" role="status" data-testid="aviso-escaneo">
          {aviso}
        </p>
      )}

      {sugeridos && sugeridos.skus.length > 0 && (
        <details className="text-sm" data-testid="sugeridos">
          <summary className="cursor-pointer font-semibold">{sugeridos.titulo}</summary>
          <ul className="mt-2 divide-y">
            {sugeridos.skus.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{r.codigoSku}</span>{" "}
                  <span className="text-muted-foreground">{descripcion(r)}</span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => agregar(r)}
                  aria-label={`Sumar 1 de ${r.codigoSku}`}
                >
                  +1
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {resultados && (
        <div data-testid="resultados-busqueda">
          {resultados.length === 0 ? (
            <p className="text-sm text-muted-foreground">No se encontró ningún SKU activo.</p>
          ) : (
            <ul className="divide-y text-sm">
              {resultados.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <span className="font-medium">{r.codigoSku}</span>{" "}
                    <span className="text-muted-foreground">{descripcion(r)}</span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => agregar(r)}
                    aria-label={`Agregar ${r.codigoSku}`}
                  >
                    Agregar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* En celular la tabla se desplaza sola, sin correr la página. */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="py-2 pr-4 font-semibold">SKU</th>
              <th className="hidden py-2 pr-4 font-semibold sm:table-cell">Producto</th>
              <th className="py-2 pr-4 font-semibold">Cantidad</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {lineas.map((l) => (
              <Fragment key={l.skuId}>
                <tr
                  className={l.controlaSerie ? "" : "border-b last:border-0"}
                  data-testid={`linea-${l.codigoSku}`}
                >
                  <td className="py-2 pr-4">
                    <span className="font-medium whitespace-nowrap">{l.codigoSku}</span>
                    {/* En celular el producto va debajo del SKU: no hay ancho para dos columnas. */}
                    <span className="block text-xs text-muted-foreground sm:hidden">
                      {l.descripcion}
                    </span>
                  </td>
                  <td className="hidden py-2 pr-4 sm:table-cell">{l.descripcion}</td>
                  <td className="py-2 pr-4">
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      aria-label={`Cantidad de ${l.codigoSku}`}
                      value={l.cantidad}
                      onChange={(e) => {
                        const cantidad = e.currentTarget.value;
                        setLineas((actual) =>
                          actual.map((x) => (x.skuId === l.skuId ? { ...x, cantidad } : x)),
                        );
                      }}
                      className="w-20 sm:w-24"
                    />
                  </td>
                  <td className="py-2 text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setLineas((actual) => actual.filter((x) => x.skuId !== l.skuId))
                      }
                      aria-label={`Quitar ${l.codigoSku}`}
                    >
                      Quitar
                    </Button>
                  </td>
                </tr>
                {l.controlaSerie && (
                  <tr className="border-b last:border-0">
                    <td colSpan={4} className="pb-3">
                      <CampoSeries
                        etiqueta={`Series de ${l.codigoSku}`}
                        series={l.series}
                        esperadas={Number(l.cantidad) || 0}
                        alCambiar={(series) =>
                          setLineas((actual) =>
                            actual.map((x) =>
                              x.skuId === l.skuId
                                ? { ...x, series, cantidad: String(Math.max(series.length, 1)) }
                                : x,
                            ),
                          )
                        }
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {lineas.length === 0 && (
              <tr>
                <td colSpan={4} className="py-6 text-center text-muted-foreground">
                  {vacio}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {lineas.length > 0 && (
        <p className="text-sm font-semibold" data-testid="total-escaneado">
          {lineas.length === 1 ? "1 producto" : `${String(lineas.length)} productos`} ·{" "}
          {unidades === 1 ? "1 unidad" : `${String(unidades)} unidades`}
        </p>
      )}
      <input type="hidden" name={nombreCampo} value={json} />
      {nombreSeries && <input type="hidden" name={nombreSeries} value={seriesJson} />}
    </section>
  );
}
