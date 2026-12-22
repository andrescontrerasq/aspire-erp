"use client";

import { Input } from "@aspire/ui/input";
import { useState } from "react";
import { Campo, Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { accionLiquidarUnidad } from "../acciones";

type Destino = "repuesta" | "nota_credito_proveedor" | "danado";

/** Lo que respondió el proveedor por la unidad (6.4): repone, nota de crédito o no la cubre. */
export function FormularioLiquidar({
  origen,
  id,
  proveedores,
  almacenes,
  proveedorInicial,
  conSerie,
}: {
  origen: "caso" | "devolucion";
  id: string;
  proveedores: { id: string; nombre: string }[];
  almacenes: { id: string; nombre: string }[];
  proveedorInicial: string;
  conSerie: boolean;
}) {
  const [destino, setDestino] = useState<Destino>("repuesta");
  const base = `liq-${id}`;
  return (
    <FormularioAccion
      accion={accionLiquidarUnidad.bind(null, origen, id)}
      boton="Liquidar la unidad"
      variante="outline"
      className="grid gap-4"
      confirmar="La unidad sale del almacén de garantía. ¿Continuar?"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo id={`${base}-destino`} etiqueta="El proveedor">
          <Selector
            id={`${base}-destino`}
            name="destino"
            value={destino}
            onChange={(e) => setDestino(e.currentTarget.value as Destino)}
          >
            <option value="repuesta">La repone</option>
            <option value="nota_credito_proveedor">Da nota de crédito</option>
            <option value="danado">No la cubre</option>
          </Selector>
        </Campo>
        <Campo id={`${base}-prov`} etiqueta="Proveedor">
          <Selector id={`${base}-prov`} name="proveedorId" defaultValue={proveedorInicial}>
            <option value="">Sin anotar</option>
            {proveedores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </Selector>
        </Campo>
        {destino === "repuesta" && (
          <Campo id={`${base}-alm`} etiqueta="Entra al almacén">
            <Selector id={`${base}-alm`} name="almacenId" defaultValue="">
              <option value="">Elige el almacén</option>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre}
                </option>
              ))}
            </Selector>
          </Campo>
        )}
        {destino === "nota_credito_proveedor" && (
          <>
            <Campo id={`${base}-nota`} etiqueta="N.º de la nota">
              <Input id={`${base}-nota`} name="numeroNota" maxLength={40} />
            </Campo>
            <Campo id={`${base}-monto`} etiqueta="Monto (sin IGV)">
              <Input id={`${base}-monto`} name="montoNota" inputMode="decimal" />
            </Campo>
          </>
        )}
      </div>
      {destino === "repuesta" && conSerie && (
        <Campo id={`${base}-serie`} etiqueta="Serie de la unidad repuesta">
          <Input
            id={`${base}-serie`}
            name="serieRepuesta"
            maxLength={60}
            autoComplete="off"
            className="max-w-xs"
          />
        </Campo>
      )}
      {destino === "danado" && (
        <p className="text-sm text-muted-foreground">
          Se crea un ajuste «dañado» en borrador, que se aprueba como cualquier ajuste.
        </p>
      )}
    </FormularioAccion>
  );
}
