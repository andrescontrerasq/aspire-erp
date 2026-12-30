"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useEffect, useState, useTransition } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { CampoSeries } from "@/componentes/campo-series";
import { EscanerCamara } from "@/componentes/escaner-camara";
import { accionBuscarSkuCompra, accionCalcularOrden } from "./acciones";
import type { AfectacionIgv, CalculoOrden, LineaDigitada, LineaInicial, TipoPrecio } from "./tipos";

interface Encontrado {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  controlaSerie?: boolean;
}

/** En el formulario la cantidad y el monto se guardan como texto, tal como se escriben. */
interface LineaFormulario extends Omit<LineaInicial, "cantidad"> {
  cantidad: string;
  /** Solo en la compra sin orden: pide sus series (garantias.md 4.3). */
  controlaSerie?: boolean;
}

export interface CabeceraOrden {
  proveedorId: string;
  almacenDestinoId: string;
  fecha: string;
  conCreditoFiscal: boolean;
  observacion: string;
}

/**
 * `orden`: la orden de compra (fecha y comprobante esperado). `sin_orden`: la compra hecha en el
 * momento (sección 6), sin fecha (es la del registro), con el comprobante que trajo y su guía.
 */
export type ModoCompra = "orden" | "sin_orden";

const NOMBRE_TIPO: Record<TipoPrecio, string> = {
  valor_unitario: "Unitario sin IGV",
  precio_unitario: "Unitario con IGV",
  total_linea: "Total de la línea",
};

const NOMBRE_AFECTACION: Record<AfectacionIgv, string> = {
  "10": "Gravado",
  "20": "Exonerado",
  "30": "Inafecto",
};

function descripcion(e: Encontrado): string {
  return [e.producto, e.talla, e.color].filter((x): x is string => Boolean(x)).join(" · ");
}

/** La cantidad escrita como número; texto que no es un entero queda en NaN (lo avisa el cálculo). */
function cantidadDe(texto: string): number {
  return /^\d+$/.test(texto.trim()) ? Number(texto.trim()) : Number.NaN;
}

function aDigitada(l: LineaFormulario): LineaDigitada {
  return {
    clave: l.clave,
    skuId: l.skuId,
    cantidad: cantidadDe(l.cantidad),
    afectacionIgv: l.afectacionIgv,
    precio: { tipo: l.precio.tipo, monto: l.precio.monto.trim() },
  };
}

/**
 * Cabecera y líneas de la orden de compra o de la compra sin orden. Los montos los calcula `core` en el servidor mientras
 * se digita; el navegador no hace cuentas de dinero. Deja las líneas en el campo oculto `lineas`.
 */
export function CamposOrden({
  proveedores,
  almacenes,
  cabecera,
  lineasIniciales,
  modo = "orden",
}: {
  proveedores: { id: string; nombre: string }[];
  almacenes: { id: string; nombre: string }[];
  cabecera: CabeceraOrden;
  lineasIniciales: LineaInicial[];
  modo?: ModoCompra;
}) {
  const sinOrden = modo === "sin_orden";
  const [almacenId, setAlmacenId] = useState(cabecera.almacenDestinoId);
  const [lineas, setLineas] = useState<LineaFormulario[]>(() =>
    lineasIniciales.map((l) => ({ ...l, cantidad: String(l.cantidad) })),
  );
  const [tipoPorDefecto, setTipoPorDefecto] = useState<TipoPrecio>(
    lineasIniciales.at(-1)?.precio.tipo ?? "total_linea",
  );
  const [calculo, setCalculo] = useState<CalculoOrden | null>(null);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<Encontrado[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [buscando, empezar] = useTransition();

  const digitadas = lineas.map(aDigitada);
  const firma = JSON.stringify({ almacenId, digitadas });

  // Recalcula con una pausa corta después de cada cambio; descarta respuestas viejas.
  useEffect(() => {
    let vigente = true;
    const espera = setTimeout(() => {
      const { almacenId: almacen, digitadas: actuales } = JSON.parse(firma) as {
        almacenId: string;
        digitadas: LineaDigitada[];
      };
      void accionCalcularOrden({ almacenId: almacen || null, lineas: actuales }).then((r) => {
        if (vigente) setCalculo(r);
      });
    }, 300);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [firma]);

  function agregar(e: Encontrado) {
    setLineas((actual) =>
      actual.some((l) => l.skuId === e.id)
        ? actual.map((l) =>
            l.skuId === e.id ? { ...l, cantidad: String((cantidadDe(l.cantidad) || 0) + 1) } : l,
          )
        : [
            ...actual,
            {
              clave: e.id,
              skuId: e.id,
              codigoSku: e.codigoSku,
              descripcion: descripcion(e),
              cantidad: "1",
              afectacionIgv: "10",
              precio: { tipo: tipoPorDefecto, monto: "" },
              controlaSerie: sinOrden && Boolean(e.controlaSerie),
            },
          ],
    );
  }

  function cambiar(clave: string, cambio: (l: LineaFormulario) => LineaFormulario) {
    setLineas((actual) => actual.map((l) => (l.clave === clave ? cambio(l) : l)));
  }

  function buscar(valor: string, desdeCamara = false) {
    const t = valor.trim();
    if (t === "") return;
    empezar(async () => {
      const encontrados = await accionBuscarSkuCompra(t);
      const [unico] = encontrados;
      // Un código escaneado que da un solo SKU se agrega directo (lector o cámara).
      if ((desdeCamara || /^\d{8,14}$/.test(t)) && encontrados.length === 1 && unico) {
        agregar(unico);
        setAviso(`${unico.codigoSku} agregado.`);
        setTexto("");
        setResultados(null);
        return;
      }
      if (desdeCamara) {
        setAviso(`El código ${t} no es de ningún producto.`);
        return;
      }
      setAviso(null);
      setResultados(encontrados);
    });
  }

  const json = JSON.stringify(digitadas.map(({ clave: _clave, ...resto }) => resto));
  const [series, setSeries] = useState<Record<string, string[]>>({});
  const conSerie = lineas.filter((l) => l.controlaSerie);

  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Campo id="proveedorId" etiqueta="Proveedor">
          <Selector id="proveedorId" name="proveedorId" defaultValue={cabecera.proveedorId}>
            <option value="">Elige el proveedor</option>
            {proveedores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </Selector>
        </Campo>
        <Campo
          id="almacenDestinoId"
          etiqueta={sinOrden ? "Almacén donde entra" : "Almacén de destino"}
        >
          <Selector
            id="almacenDestinoId"
            name="almacenDestinoId"
            value={almacenId}
            onChange={(e) => setAlmacenId(e.currentTarget.value)}
          >
            <option value="">{sinOrden ? "Elige dónde entra" : "Elige dónde se recibirá"}</option>
            {almacenes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nombre}
              </option>
            ))}
          </Selector>
        </Campo>
        {sinOrden ? (
          <Campo id="guiaProveedor" etiqueta="Guía o comprobante del proveedor (opcional)">
            <Input id="guiaProveedor" name="guiaProveedor" maxLength={40} placeholder="F001-1234" />
          </Campo>
        ) : (
          <Campo id="fecha" etiqueta="Fecha">
            <Input id="fecha" name="fecha" type="date" defaultValue={cabecera.fecha} />
          </Campo>
        )}
        <Campo
          id="comprobante"
          etiqueta={sinOrden ? "Comprobante" : "Comprobante esperado"}
          ayuda="Con factura, el IGV es crédito fiscal y el costo es sin IGV. Sin factura, el costo es todo lo pagado."
        >
          <Selector
            id="comprobante"
            name="comprobante"
            defaultValue={cabecera.conCreditoFiscal ? "factura" : "sin_factura"}
          >
            <option value="factura">Factura</option>
            <option value="sin_factura">Boleta o sin comprobante</option>
          </Selector>
        </Campo>
      </div>
      <div className="max-w-3xl">
        <Campo id="observacion" etiqueta="Observación (opcional)">
          <Input
            id="observacion"
            name="observacion"
            maxLength={500}
            defaultValue={cabecera.observacion}
          />
        </Campo>
      </div>

      <section
        className="min-w-0 space-y-3 rounded-xl border p-4"
        aria-label={sinOrden ? "Productos de la compra" : "Productos de la orden"}
      >
        <div className="flex max-w-xl flex-wrap items-end gap-3">
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-semibold">Agregar producto</span>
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
        {resultados && (
          <div data-testid="resultados-busqueda">
            {resultados.length === 0 ? (
              <p className="text-sm text-muted-foreground">No se encontró ningún SKU activo.</p>
            ) : (
              <ul className="max-h-64 divide-y overflow-y-auto text-sm">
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

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-semibold">Producto</th>
                <th className="py-2 pr-3 font-semibold">Cantidad</th>
                <th className="py-2 pr-3 font-semibold">IGV</th>
                <th className="py-2 pr-3 font-semibold">Precio escrito</th>
                <th className="py-2 pr-3 font-semibold">Monto</th>
                <th className="py-2 pr-3 text-right font-semibold">Unitario sin IGV</th>
                <th className="py-2 pr-3 text-right font-semibold">Total</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {lineas.map((l) => {
                const c = calculo?.lineas[l.clave];
                const ref = calculo?.referencias[l.skuId];
                return (
                  <tr
                    key={l.clave}
                    className="border-b align-top last:border-0"
                    data-testid={`linea-${l.codigoSku}`}
                  >
                    <td className="min-w-48 py-2 pr-3">
                      <span className="font-medium">{l.codigoSku}</span>
                      <span className="block text-muted-foreground">{l.descripcion}</span>
                      {ref && (
                        <span className="block text-xs text-muted-foreground">
                          Última compra: {ref.ultimoCosto ?? "—"} · Promedio aquí:{" "}
                          {ref.costoPromedio ?? "—"}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        inputMode="numeric"
                        aria-label={`Cantidad de ${l.codigoSku}`}
                        value={l.cantidad}
                        onChange={(e) => {
                          const cantidad = e.currentTarget.value;
                          cambiar(l.clave, (x) => ({ ...x, cantidad }));
                        }}
                        className="w-20"
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <Selector
                        aria-label={`IGV de ${l.codigoSku}`}
                        value={l.afectacionIgv}
                        onChange={(e) => {
                          const afectacionIgv = e.currentTarget.value as AfectacionIgv;
                          cambiar(l.clave, (x) => ({ ...x, afectacionIgv }));
                        }}
                        className="w-32"
                      >
                        {Object.entries(NOMBRE_AFECTACION).map(([codigo, nombre]) => (
                          <option key={codigo} value={codigo}>
                            {nombre}
                          </option>
                        ))}
                      </Selector>
                    </td>
                    <td className="py-2 pr-3">
                      <Selector
                        aria-label={`Precio escrito de ${l.codigoSku}`}
                        value={l.precio.tipo}
                        onChange={(e) => {
                          const tipo = e.currentTarget.value as TipoPrecio;
                          setTipoPorDefecto(tipo);
                          cambiar(l.clave, (x) => ({ ...x, precio: { ...x.precio, tipo } }));
                        }}
                        className="w-44"
                      >
                        {Object.entries(NOMBRE_TIPO).map(([tipo, nombre]) => (
                          <option key={tipo} value={tipo}>
                            {nombre}
                          </option>
                        ))}
                      </Selector>
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        inputMode="decimal"
                        aria-label={`Monto de ${l.codigoSku}`}
                        placeholder="0.00"
                        value={l.precio.monto}
                        onChange={(e) => {
                          const monto = e.currentTarget.value;
                          cambiar(l.clave, (x) => ({ ...x, precio: { ...x.precio, monto } }));
                        }}
                        className="w-28"
                      />
                    </td>
                    {c && "error" in c && l.precio.monto.trim() !== "" ? (
                      <td colSpan={2} className="py-2 pr-3 text-right">
                        <span className="text-destructive" data-testid="error-linea">
                          {c.error}
                        </span>
                      </td>
                    ) : (
                      <>
                        <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                          {c && "valorUnitario" in c ? c.valorUnitario : "—"}
                        </td>
                        <td
                          className="py-2 pr-3 text-right font-semibold whitespace-nowrap tabular-nums"
                          data-testid="total-linea"
                        >
                          {c && "total" in c ? c.total : "—"}
                        </td>
                      </>
                    )}
                    <td className="py-2 text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setLineas((actual) => actual.filter((x) => x.clave !== l.clave))
                        }
                        aria-label={`Quitar ${l.codigoSku}`}
                      >
                        Quitar
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {lineas.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-muted-foreground">
                    Todavía no hay productos. Búscalos o escanéalos arriba.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {calculo?.totales && lineas.length > 0 && (
          <dl
            className="ml-auto grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm tabular-nums"
            data-testid="totales-orden"
          >
            <dt className="text-muted-foreground">Base imponible</dt>
            <dd className="text-right">{calculo.totales.baseImponible}</dd>
            <dt className="text-muted-foreground">IGV</dt>
            <dd className="text-right">{calculo.totales.igv}</dd>
            <dt className="font-semibold">Total</dt>
            <dd className="text-right font-semibold" data-testid="total-orden">
              {calculo.totales.total}
            </dd>
          </dl>
        )}
        <p className="text-xs text-muted-foreground">
          El «total de la línea» es lo que trae el papel del mayorista: no cambia ni un céntimo y el
          costo unitario sale solo (por ejemplo, 12 al precio de 11).
        </p>
      </section>
      {conSerie.length > 0 && (
        <section className="space-y-3 rounded-xl border p-4" aria-label="Números de serie">
          <h3 className="font-semibold">Números de serie</h3>
          <p className="text-sm text-muted-foreground">
            Escanea la serie de cada unidad: se crean cuando la compra se libere y entre al stock.
          </p>
          {conSerie.map((l) => (
            <div key={l.clave} className="space-y-1">
              <p className="text-sm font-semibold">{l.codigoSku}</p>
              <CampoSeries
                etiqueta={`Series de ${l.codigoSku}`}
                series={series[l.skuId] ?? []}
                esperadas={cantidadDe(l.cantidad) || 0}
                alCambiar={(s) => setSeries((actual) => ({ ...actual, [l.skuId]: s }))}
              />
            </div>
          ))}
          <input
            type="hidden"
            name="series"
            value={JSON.stringify(
              Object.fromEntries(conSerie.map((l) => [l.skuId, series[l.skuId] ?? []])),
            )}
          />
        </section>
      )}
      <input type="hidden" name="lineas" value={json} />
    </div>
  );
}
