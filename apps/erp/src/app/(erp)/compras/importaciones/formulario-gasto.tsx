"use client";

import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { accionRegistrarGasto } from "./acciones";

export interface OpcionConcepto {
  valor: string;
  nombre: string;
  alCosto: boolean;
}

/**
 * Registro de un gasto del expediente. El concepto decide si entra al costo (se avisa en la
 * lista); quien registra no lo elige. Un gasto real puede reemplazar a un estimado.
 */
export function FormularioGasto({
  importacionId,
  hoy,
  conceptos,
  estimados,
}: {
  importacionId: string;
  hoy: string;
  conceptos: OpcionConcepto[];
  estimados: { id: string; nombre: string }[];
}) {
  const [moneda, setMoneda] = useState<"USD" | "PEN">("PEN");
  const [estimado, setEstimado] = useState(false);
  const [comprobante, setComprobante] = useState("factura");

  return (
    <FormularioAccion
      accion={accionRegistrarGasto.bind(null, importacionId)}
      boton="Registrar gasto"
      limpiar
      className="grid gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo id="gasto-concepto" etiqueta="Concepto">
          <Selector id="gasto-concepto" name="concepto" defaultValue="flete">
            {conceptos.map((c) => (
              <option key={c.valor} value={c.valor}>
                {c.nombre} · {c.alCosto ? "entra al costo" : "no entra al costo"}
              </option>
            ))}
          </Selector>
        </Campo>
        <Campo id="gasto-moneda" etiqueta="Moneda">
          <Selector
            id="gasto-moneda"
            name="moneda"
            value={moneda}
            onChange={(e) => setMoneda(e.currentTarget.value === "USD" ? "USD" : "PEN")}
          >
            <option value="PEN">Soles</option>
            <option value="USD">Dólares</option>
          </Selector>
        </Campo>
        <Campo
          id="gasto-tc"
          etiqueta="Tipo de cambio del comprobante"
          ayuda="Solo en dólares: SUNAT venta del día de su emisión."
        >
          <Input id="gasto-tc" name="tipoCambio" inputMode="decimal" disabled={moneda === "PEN"} />
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo id="gasto-base" etiqueta="Monto sin IGV" ayuda="Sin factura, todo lo pagado.">
          <Input id="gasto-base" name="base" inputMode="decimal" />
        </Campo>
        <Campo id="gasto-igv" etiqueta="IGV de la factura">
          <Input
            id="gasto-igv"
            name="igv"
            inputMode="decimal"
            defaultValue="0"
            disabled={comprobante !== "factura"}
          />
        </Campo>
        <Campo id="gasto-metodo" etiqueta="Se reparte por">
          <Selector id="gasto-metodo" name="metodo" defaultValue="fob">
            <option value="fob">Valor FOB</option>
            <option value="cantidad">Cantidad</option>
          </Selector>
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo id="gasto-comprobante" etiqueta="Comprobante">
          <Selector
            id="gasto-comprobante"
            name="comprobante"
            value={comprobante}
            onChange={(e) => setComprobante(e.currentTarget.value)}
          >
            <option value="factura">Factura</option>
            <option value="boleta">Boleta</option>
            <option value="ninguno">Sin comprobante</option>
          </Selector>
        </Campo>
        <Campo id="gasto-numero" etiqueta="Serie y número">
          <Input
            id="gasto-numero"
            name="numeroComprobante"
            maxLength={40}
            placeholder="F001-1234"
            disabled={estimado || comprobante === "ninguno"}
          />
        </Campo>
        <Campo id="gasto-fecha" etiqueta="Fecha de emisión">
          <Input id="gasto-fecha" name="fechaEmision" type="date" defaultValue={hoy} />
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="estimado"
            value="si"
            className="mt-1"
            checked={estimado}
            onChange={(e) => setEstimado(e.currentTarget.checked)}
          />
          <span>
            <span className="font-semibold">Es un monto estimado</span>
            <span className="block text-xs text-muted-foreground">
              Sin comprobante todavía. Hay que reemplazarlo por el real antes de liquidar.
            </span>
          </span>
        </label>
        {estimados.length > 0 && (
          <Campo
            id="gasto-reemplaza"
            etiqueta="Reemplaza al estimado"
            ayuda="Elige uno si este gasto real sustituye a un estimado."
          >
            <Selector id="gasto-reemplaza" name="reemplazaA" defaultValue="" disabled={estimado}>
              <option value="">Ninguno</option>
              {estimados.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nombre}
                </option>
              ))}
            </Selector>
          </Campo>
        )}
      </div>
    </FormularioAccion>
  );
}
