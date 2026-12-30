"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { Fragment, startTransition, useActionState, useState, useTransition } from "react";
import { CampoSeries } from "@/componentes/campo-series";
import { Selector } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { accionBuscarParaAjuste, accionCrearAjuste } from "../acciones";
import { usePaginaLista } from "@/componentes/use-pagina-lista";

type Motivo = "merma" | "dañado" | "robo" | "otro";
type Sentido = "sale" | "entra";

const MOTIVOS: { valor: Motivo; nombre: string }[] = [
  { valor: "merma", nombre: "Merma" },
  { valor: "dañado", nombre: "Dañado" },
  { valor: "robo", nombre: "Robo" },
  { valor: "otro", nombre: "Otro (explicar)" },
];

interface Encontrado {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  controlaSerie?: boolean;
}

interface Linea {
  skuId: string;
  codigoSku: string;
  descripcion: string;
  cantidad: string;
  sentido: Sentido;
  /** Con serie: una por unidad que sale o entra (garantias.md 4.3). */
  controlaSerie: boolean;
  series: string[];
}

function descripcion(e: Encontrado): string {
  return [e.producto, e.talla, e.color].filter((x): x is string => Boolean(x)).join(" · ");
}

export function FormularioAjuste({ almacenes }: { almacenes: { id: string; nombre: string }[] }) {
  const lista = usePaginaLista();
  const [estado, enviar, enviando] = useActionState(accionCrearAjuste, {});
  const [motivo, setMotivo] = useState<Motivo>("merma");
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<Encontrado[] | null>(null);
  const [buscando, empezar] = useTransition();
  const soloSale = motivo !== "otro";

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
              sentido: "sale",
              controlaSerie: Boolean(e.controlaSerie),
              series: [],
            },
          ],
    );
  }

  function buscar() {
    const t = texto.trim();
    if (t === "") return;
    empezar(async () => {
      const encontrados = await accionBuscarParaAjuste(t);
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

  const json = JSON.stringify(
    lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: Number(l.cantidad),
      sentido: soloSale ? "sale" : l.sentido,
      ...(l.controlaSerie ? { series: l.series } : {}),
    })),
  );

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        const datos = new FormData(e.currentTarget);
        startTransition(() => enviar(datos));
      }}
    >
      <div className="grid max-w-xl gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Almacén</span>
          <Selector name="almacenId" defaultValue={almacenes[0]?.id}>
            {almacenes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Motivo</span>
          <Selector
            name="motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.currentTarget.value as Motivo)}
          >
            {MOTIVOS.map((m) => (
              <option key={m.valor} value={m.valor}>
                {m.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="font-semibold">Observación{motivo === "otro" ? "" : " (opcional)"}</span>
          <textarea
            name="observacion"
            maxLength={500}
            rows={2}
            className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            placeholder={
              motivo === "otro" ? "Explica qué pasó" : "Por ejemplo: se mojó en la trastienda"
            }
          />
        </label>
      </div>

      <section className="space-y-3 rounded-xl border bg-card p-4" aria-label="Productos">
        <div className="flex max-w-xl flex-wrap items-end gap-3">
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-semibold">Agregar producto</span>
            <Input
              value={texto}
              onChange={(e) => setTexto(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  buscar();
                }
              }}
              placeholder="Escanea o escribe nombre o código"
              autoFocus
            />
          </label>
          <Button type="button" variant="outline" onClick={buscar} disabled={buscando}>
            {buscando ? "Buscando…" : "Buscar"}
          </Button>
        </div>

        {resultados && (
          <div data-testid="resultados-ajuste">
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

        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="py-2 pr-4 font-semibold">SKU</th>
              <th className="py-2 pr-4 font-semibold">Producto</th>
              {!soloSale && <th className="py-2 pr-4 font-semibold">Sale o entra</th>}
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
                  <td className="py-2 pr-4 font-medium whitespace-nowrap">{l.codigoSku}</td>
                  <td className="py-2 pr-4">{l.descripcion}</td>
                  {!soloSale && (
                    <td className="py-2 pr-4">
                      <Selector
                        aria-label={`Sale o entra ${l.codigoSku}`}
                        value={l.sentido}
                        onChange={(e) => {
                          const sentido = e.currentTarget.value as Sentido;
                          setLineas((actual) =>
                            actual.map((x) => (x.skuId === l.skuId ? { ...x, sentido } : x)),
                          );
                        }}
                        className="w-28"
                      >
                        <option value="sale">Sale</option>
                        <option value="entra">Entra</option>
                      </Selector>
                    </td>
                  )}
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
                      className="w-24"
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
                    <td colSpan={soloSale ? 4 : 5} className="pb-3">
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
                <td colSpan={soloSale ? 4 : 5} className="py-6 text-center text-muted-foreground">
                  Escanea o busca los productos del ajuste.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {soloSale && lineas.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Las cantidades salen del stock del almacén al aprobar el ajuste.
          </p>
        )}
      </section>

      <input type="hidden" name="lineas" value={json} />
      <Mensaje estado={estado} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!lista || enviando}>
          {enviando ? "Guardando…" : "Crear ajuste"}
        </Button>
        <p className="text-sm text-muted-foreground">
          Queda pendiente: el stock cambia cuando otra persona lo aprueba.
        </p>
      </div>
    </form>
  );
}
