"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useState, useTransition } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { accionBuscarSkuImportacion } from "./acciones";

interface Encontrado {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
}

export interface LineaExpediente {
  skuId: string;
  codigoSku: string;
  descripcion: string;
  cantidad: string;
  tipo: "unitario" | "total_linea";
  monto: string;
  precioReferenciaLocal: string;
}

export interface CabeceraExpediente {
  proveedorId: string;
  moneda: "USD" | "PEN";
  incoterm: string;
  almacenDestinoId: string;
  fechaPedido: string;
  fechaEmbarque: string;
  fechaLlegada: string;
  observacion: string;
}

const INCOTERMS = ["FOB", "FCA", "EXW", "CFR", "CIF"] as const;

function descripcion(e: Encontrado): string {
  return [e.producto, e.talla, e.color].filter((x): x is string => Boolean(x)).join(" · ");
}

/** La cantidad escrita como número; lo que no es un entero queda en NaN y `core` lo avisa. */
function cantidadDe(texto: string): number {
  return /^\d+$/.test(texto.trim()) ? Number(texto.trim()) : Number.NaN;
}

/**
 * Cabecera y factura comercial del expediente. Los montos los calcula y valida `core` al guardar;
 * el navegador no hace cuentas de dinero. Deja las líneas en el campo oculto `lineas`.
 */
export function CamposImportacion({
  proveedores,
  almacenes,
  cabecera,
  lineasIniciales,
}: {
  proveedores: { id: string; nombre: string }[];
  almacenes: { id: string; nombre: string }[];
  cabecera: CabeceraExpediente;
  lineasIniciales: LineaExpediente[];
}) {
  const [moneda, setMoneda] = useState(cabecera.moneda);
  const [lineas, setLineas] = useState<LineaExpediente[]>(lineasIniciales);
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<Encontrado[] | null>(null);
  const [buscando, empezar] = useTransition();

  function agregar(e: Encontrado) {
    setLineas((actual) =>
      actual.some((l) => l.skuId === e.id)
        ? actual
        : [
            ...actual,
            {
              skuId: e.id,
              codigoSku: e.codigoSku,
              descripcion: descripcion(e),
              cantidad: "1",
              tipo: "unitario",
              monto: "",
              precioReferenciaLocal: "",
            },
          ],
    );
  }

  function cambiar(skuId: string, cambio: Partial<LineaExpediente>) {
    setLineas((actual) => actual.map((l) => (l.skuId === skuId ? { ...l, ...cambio } : l)));
  }

  function buscar() {
    const t = texto.trim();
    if (t === "") return;
    empezar(async () => {
      setResultados(await accionBuscarSkuImportacion(t));
    });
  }

  const json = JSON.stringify(
    lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: cantidadDe(l.cantidad),
      fob: { tipo: l.tipo, monto: l.monto.trim() },
      precioReferenciaLocal:
        l.precioReferenciaLocal.trim() === "" ? null : l.precioReferenciaLocal.trim(),
    })),
  );
  const simbolo = moneda === "USD" ? "US$" : "S/";

  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Campo
          id="proveedorId"
          etiqueta="Proveedor del exterior"
          ayuda="Si no está en la lista, regístralo en «Proveedores del exterior»."
        >
          <Selector id="proveedorId" name="proveedorId" defaultValue={cabecera.proveedorId}>
            <option value="">Elige el proveedor</option>
            {proveedores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </Selector>
        </Campo>
        <Campo id="almacenDestinoId" etiqueta="Almacén de destino">
          <Selector
            id="almacenDestinoId"
            name="almacenDestinoId"
            defaultValue={cabecera.almacenDestinoId}
          >
            <option value="">Elige dónde se recibirá</option>
            {almacenes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nombre}
              </option>
            ))}
          </Selector>
        </Campo>
        <Campo id="moneda" etiqueta="Moneda de la factura comercial">
          <Selector
            id="moneda"
            name="moneda"
            value={moneda}
            onChange={(e) => setMoneda(e.currentTarget.value === "PEN" ? "PEN" : "USD")}
          >
            <option value="USD">Dólares (USD)</option>
            <option value="PEN">Soles (PEN)</option>
          </Selector>
        </Campo>
        <Campo id="incoterm" etiqueta="Incoterm">
          <Selector id="incoterm" name="incoterm" defaultValue={cabecera.incoterm}>
            {INCOTERMS.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </Selector>
        </Campo>
        <Campo id="fechaPedido" etiqueta="Fecha del pedido">
          <Input
            id="fechaPedido"
            name="fechaPedido"
            type="date"
            defaultValue={cabecera.fechaPedido}
          />
        </Campo>
        <Campo id="fechaEmbarque" etiqueta="Fecha de embarque (opcional)">
          <Input
            id="fechaEmbarque"
            name="fechaEmbarque"
            type="date"
            defaultValue={cabecera.fechaEmbarque}
          />
        </Campo>
        <Campo id="fechaLlegada" etiqueta="Fecha de llegada (opcional)">
          <Input
            id="fechaLlegada"
            name="fechaLlegada"
            type="date"
            defaultValue={cabecera.fechaLlegada}
          />
        </Campo>
        <Campo id="observacion" etiqueta="Observación (opcional)">
          <Input
            id="observacion"
            name="observacion"
            maxLength={500}
            defaultValue={cabecera.observacion}
          />
        </Campo>
      </div>

      <section className="min-w-0 space-y-3 rounded-xl border p-4" aria-label="Factura comercial">
        <h3 className="font-semibold">Factura comercial</h3>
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
              placeholder="Escribe nombre o código"
              autoComplete="off"
            />
          </label>
          <Button type="button" variant="outline" onClick={buscar} disabled={buscando}>
            {buscando ? "Buscando…" : "Buscar"}
          </Button>
        </div>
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

        {lineas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Agrega al menos un producto.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Producto</th>
                  <th className="py-2 pr-3 font-semibold">Cantidad</th>
                  <th className="py-2 pr-3 font-semibold">Precio FOB escrito</th>
                  <th className="py-2 pr-3 font-semibold">Monto ({simbolo})</th>
                  <th className="py-2 pr-3 font-semibold">Mayorista local (S/ sin IGV)</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {lineas.map((l) => (
                  <tr
                    key={l.skuId}
                    className="border-b align-top last:border-0"
                    data-testid={`linea-${l.codigoSku}`}
                  >
                    <td className="min-w-48 py-2 pr-3">
                      <span className="font-medium">{l.codigoSku}</span>
                      <span className="block text-muted-foreground">{l.descripcion}</span>
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        aria-label={`Cantidad de ${l.codigoSku}`}
                        inputMode="numeric"
                        className="w-24"
                        value={l.cantidad}
                        onChange={(e) => cambiar(l.skuId, { cantidad: e.currentTarget.value })}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <Selector
                        aria-label={`Precio escrito de ${l.codigoSku}`}
                        className="w-44"
                        value={l.tipo}
                        onChange={(e) =>
                          cambiar(l.skuId, {
                            tipo:
                              e.currentTarget.value === "total_linea" ? "total_linea" : "unitario",
                          })
                        }
                      >
                        <option value="unitario">FOB unitario</option>
                        <option value="total_linea">Total de la línea</option>
                      </Selector>
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        aria-label={`Monto de ${l.codigoSku}`}
                        inputMode="decimal"
                        className="w-32"
                        value={l.monto}
                        onChange={(e) => cambiar(l.skuId, { monto: e.currentTarget.value })}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        aria-label={`Precio del mayorista de ${l.codigoSku}`}
                        inputMode="decimal"
                        className="w-32"
                        value={l.precioReferenciaLocal}
                        onChange={(e) =>
                          cambiar(l.skuId, { precioReferenciaLocal: e.currentTarget.value })
                        }
                      />
                    </td>
                    <td className="py-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Quitar ${l.codigoSku}`}
                        onClick={() => setLineas((a) => a.filter((x) => x.skuId !== l.skuId))}
                      >
                        Quitar
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <input type="hidden" name="lineas" value={json} />
      </section>
    </div>
  );
}
