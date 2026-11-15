"use client";

import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { useEffect, useState } from "react";
import { Campo, Selector } from "@/componentes/campos";
import type { AfectacionIgv, TipoPrecio } from "../ordenes/tipos";
import { accionCalcularFactura } from "./acciones";
import type { CalculoFactura, LineaFacturaDigitada, LineaFacturaInicial } from "./tipos";

/** En el formulario la cantidad se guarda como texto, tal como se escribe. */
interface LineaFormulario extends Omit<LineaFacturaInicial, "cantidad"> {
  cantidad: string;
}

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

function cantidadDe(texto: string): number {
  return /^\d+$/.test(texto.trim()) ? Number(texto.trim()) : Number.NaN;
}

function aDigitada(l: LineaFormulario): LineaFacturaDigitada {
  return {
    clave: l.clave,
    skuId: l.skuId,
    descripcion: l.skuId === null ? l.descripcion.trim() : "",
    cantidad: cantidadDe(l.cantidad),
    afectacionIgv: l.afectacionIgv,
    precio: { tipo: l.precio.tipo, monto: l.precio.monto.trim() },
  };
}

/**
 * Cabecera y líneas de la factura del proveedor. Las líneas por SKU llegan propuestas desde las
 * recepciones y se corrigen como en el papel; las de gasto (flete, embalaje) se agregan. Los
 * montos y el cuadre los calcula `core` en el servidor mientras se digita.
 */
export function CamposFactura({
  proveedorId,
  recepcionIds,
  tipoInicial,
  fechaHoy,
  lineasIniciales,
}: {
  proveedorId: string;
  recepcionIds: string[];
  tipoInicial: "01" | "03";
  fechaHoy: string;
  lineasIniciales: LineaFacturaInicial[];
}) {
  const [lineas, setLineas] = useState<LineaFormulario[]>(() =>
    lineasIniciales.map((l) => ({ ...l, cantidad: String(l.cantidad) })),
  );
  const [totalImpreso, setTotalImpreso] = useState("");
  const [percepcion, setPercepcion] = useState("");
  const [calculo, setCalculo] = useState<CalculoFactura | null>(null);
  const [gastos, setGastos] = useState(0);

  const digitadas = lineas.map(aDigitada);
  const firma = JSON.stringify({ totalImpreso, percepcion, digitadas });

  // Recalcula con una pausa corta después de cada cambio; descarta respuestas viejas.
  useEffect(() => {
    let vigente = true;
    const espera = setTimeout(() => {
      const actual = JSON.parse(firma) as {
        totalImpreso: string;
        percepcion: string;
        digitadas: LineaFacturaDigitada[];
      };
      void accionCalcularFactura({
        totalImpreso: actual.totalImpreso,
        percepcion: actual.percepcion,
        lineas: actual.digitadas,
      }).then((r) => {
        if (vigente) setCalculo(r);
      });
    }, 300);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [firma]);

  function cambiar(clave: string, cambio: (l: LineaFormulario) => LineaFormulario) {
    setLineas((actual) => actual.map((l) => (l.clave === clave ? cambio(l) : l)));
  }

  function agregarGasto() {
    const n = gastos + 1;
    setGastos(n);
    setLineas((actual) => [
      ...actual,
      {
        clave: `gasto-${String(n)}`,
        skuId: null,
        codigoSku: "",
        producto: "",
        descripcion: "",
        cantidad: "1",
        afectacionIgv: "10",
        precio: { tipo: "total_linea", monto: "" },
      },
    ]);
  }

  const json = JSON.stringify(digitadas.map(({ clave: _clave, ...resto }) => resto));
  const cuadre = calculo?.cuadre;

  return (
    <div className="grid min-w-0 gap-5">
      <input type="hidden" name="proveedorId" value={proveedorId} />
      <input type="hidden" name="recepcionIds" value={JSON.stringify(recepcionIds)} />
      <div className="grid max-w-3xl gap-4 sm:grid-cols-3">
        <Campo id="tipoDocumento" etiqueta="Documento">
          <Selector id="tipoDocumento" name="tipoDocumento" defaultValue={tipoInicial}>
            <option value="01">Factura</option>
            <option value="03">Boleta</option>
          </Selector>
        </Campo>
        <Campo id="serie" etiqueta="Serie">
          <Input id="serie" name="serie" maxLength={4} placeholder="F001" autoComplete="off" />
        </Campo>
        <Campo id="numero" etiqueta="Número">
          <Input
            id="numero"
            name="numero"
            maxLength={8}
            inputMode="numeric"
            placeholder="1234"
            autoComplete="off"
          />
        </Campo>
        <Campo id="fechaEmision" etiqueta="Fecha de emisión">
          <Input id="fechaEmision" name="fechaEmision" type="date" defaultValue={fechaHoy} />
        </Campo>
        <Campo id="fechaVencimiento" etiqueta="Vencimiento (opcional)">
          <Input id="fechaVencimiento" name="fechaVencimiento" type="date" />
        </Campo>
      </div>

      <section
        className="min-w-0 space-y-3 rounded-xl border p-4"
        aria-label="Líneas de la factura"
      >
        <p className="max-w-3xl text-sm text-muted-foreground">
          Las líneas salen de lo recibido. Corrígelas para que queden como en el papel: cantidad,
          IGV y el monto que trae la factura. El flete o el embalaje van como gasto: no entran al
          costo de los productos.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-semibold">Producto o gasto</th>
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
                // Etiquetas distintas por línea: «Monto de PEL-001-M», «Monto del gasto 1».
                const nombre = l.skuId === null ? l.clave.replace("-", " ") : l.codigoSku;
                const de = l.skuId === null ? `del ${nombre}` : `de ${nombre}`;
                return (
                  <tr
                    key={l.clave}
                    className="border-b align-top last:border-0"
                    data-testid={l.skuId === null ? "linea-gasto" : `linea-${l.codigoSku}`}
                  >
                    <td className="min-w-48 py-2 pr-3">
                      {l.skuId === null ? (
                        <Input
                          aria-label={`Descripción ${de}`}
                          placeholder="Flete, embalaje…"
                          maxLength={200}
                          value={l.descripcion}
                          onChange={(e) => {
                            const descripcion = e.currentTarget.value;
                            cambiar(l.clave, (x) => ({ ...x, descripcion }));
                          }}
                        />
                      ) : (
                        <>
                          <span className="font-medium">{l.codigoSku}</span>
                          <span className="block text-muted-foreground">{l.producto}</span>
                        </>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        inputMode="numeric"
                        aria-label={`Cantidad ${de}`}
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
                        aria-label={`IGV ${de}`}
                        value={l.afectacionIgv}
                        onChange={(e) => {
                          const afectacionIgv = e.currentTarget.value as AfectacionIgv;
                          cambiar(l.clave, (x) => ({ ...x, afectacionIgv }));
                        }}
                        className="w-32"
                      >
                        {Object.entries(NOMBRE_AFECTACION).map(([codigo, n]) => (
                          <option key={codigo} value={codigo}>
                            {n}
                          </option>
                        ))}
                      </Selector>
                    </td>
                    <td className="py-2 pr-3">
                      <Selector
                        aria-label={`Precio escrito ${de}`}
                        value={l.precio.tipo}
                        onChange={(e) => {
                          const tipo = e.currentTarget.value as TipoPrecio;
                          cambiar(l.clave, (x) => ({ ...x, precio: { ...x.precio, tipo } }));
                        }}
                        className="w-44"
                      >
                        {Object.entries(NOMBRE_TIPO).map(([tipo, n]) => (
                          <option key={tipo} value={tipo}>
                            {n}
                          </option>
                        ))}
                      </Selector>
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        inputMode="decimal"
                        aria-label={`Monto ${de}`}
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
                        aria-label={`Quitar ${nombre}`}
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
                    No quedan líneas. Vuelve a elegir las recepciones para proponerlas de nuevo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={agregarGasto}>
          Agregar gasto (flete, embalaje)
        </Button>
      </section>

      <section
        className="grid max-w-3xl gap-4 rounded-xl border p-4 sm:grid-cols-2"
        aria-label="Cuadre con el papel"
      >
        <Campo
          id="totalImpreso"
          etiqueta="Total impreso en la factura"
          ayuda="El importe total tal como está en el papel."
        >
          <Input
            id="totalImpreso"
            name="totalImpreso"
            inputMode="decimal"
            placeholder="0.00"
            value={totalImpreso}
            onChange={(e) => setTotalImpreso(e.currentTarget.value)}
          />
        </Campo>
        <Campo
          id="percepcion"
          etiqueta="Percepción del IGV (opcional)"
          ayuda="Si el mayorista la cobra. No es costo ni IGV: se suma a lo que hay que pagar."
        >
          <Input
            id="percepcion"
            name="percepcion"
            inputMode="decimal"
            placeholder="0.00"
            value={percepcion}
            onChange={(e) => setPercepcion(e.currentTarget.value)}
          />
        </Campo>
        <dl
          className="grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm tabular-nums sm:col-span-2"
          data-testid="totales-factura"
        >
          <dt className="text-muted-foreground">Base imponible</dt>
          <dd className="text-right">{calculo?.totales?.baseImponible ?? "—"}</dd>
          <dt className="text-muted-foreground">IGV</dt>
          <dd className="text-right">{calculo?.totales?.igv ?? "—"}</dd>
          <dt className="font-semibold">Suma de las líneas</dt>
          <dd className="text-right font-semibold" data-testid="suma-lineas">
            {calculo?.totales?.total ?? "—"}
          </dd>
          {cuadre && cuadre.estado !== "no_cuadra" && (
            <>
              <dt className="text-muted-foreground">Total a pagar</dt>
              <dd className="text-right" data-testid="total-a-pagar">
                {cuadre.totalAPagar}
              </dd>
            </>
          )}
        </dl>
        {cuadre && (
          <p
            role="status"
            data-testid="cuadre"
            className={`text-sm font-semibold sm:col-span-2 ${cuadre.estado === "no_cuadra" ? "text-destructive" : ""}`}
          >
            {cuadre.estado === "cuadra" && "Cuadra con el total impreso."}
            {cuadre.estado === "redondeo" &&
              `Difiere del total impreso en ${cuadre.diferencia}: se acepta como redondeo del proveedor y queda anotado.`}
            {cuadre.estado === "no_cuadra" && cuadre.mensaje}
          </p>
        )}
      </section>
      <input type="hidden" name="lineas" value={json} />
    </div>
  );
}
