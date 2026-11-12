"use client";

import type { GrupoConTallas } from "@aspire/core";
import { useState } from "react";
import { Campo, Selector } from "@/componentes/campos";

export interface ColorOpcion {
  id: string;
  nombre: string;
  abreviatura: string;
  hex: string | null;
}

/**
 * Tallas (del grupo elegido) y colores: el ERP crea un SKU por cada combinación.
 * Con `grupoFijo`, el grupo ya no se cambia (producto existente).
 */
export function Variantes({
  grupos,
  colores,
  grupoFijo,
}: {
  grupos: GrupoConTallas[];
  colores: ColorOpcion[];
  grupoFijo?: string | null;
}) {
  const [grupoId, setGrupoId] = useState<string>(grupoFijo ?? "");
  const [tallas, setTallas] = useState<Set<string>>(new Set());
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const grupo = grupos.find((g) => g.id === grupoId);
  const total = Math.max(tallas.size, 1) * Math.max(elegidos.size, 1);

  const alternar = (conjunto: Set<string>, valor: string) => {
    const nuevo = new Set(conjunto);
    if (nuevo.has(valor)) nuevo.delete(valor);
    else nuevo.add(valor);
    return nuevo;
  };

  return (
    <div className="grid gap-4">
      {grupoFijo === undefined ? (
        <Campo
          id="grupoTallaId"
          etiqueta="Grupo de tallas"
          ayuda="No cambia después de crear el producto."
        >
          <Selector
            id="grupoTallaId"
            name="grupoTallaId"
            value={grupoId}
            onChange={(e) => {
              setGrupoId(e.target.value);
              setTallas(new Set());
            }}
          >
            <option value="">Sin tallas</option>
            {grupos.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nombre}
              </option>
            ))}
          </Selector>
        </Campo>
      ) : null}

      {grupo && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">Tallas</legend>
          <div className="flex flex-wrap gap-2">
            {grupo.tallas
              .filter((t) => t.activo)
              .map((t) => (
                <label
                  key={t.id}
                  className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm"
                >
                  <input
                    type="checkbox"
                    name="tallaIds"
                    value={t.id}
                    checked={tallas.has(t.id)}
                    onChange={() => setTallas(alternar(tallas, t.id))}
                    className="size-4 accent-aspire-azul"
                  />
                  {t.nombre}
                </label>
              ))}
          </div>
        </fieldset>
      )}

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Colores</legend>
        <div className="flex flex-wrap gap-2">
          {colores.map((c) => (
            <label
              key={c.id}
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm"
            >
              <input
                type="checkbox"
                name="colorIds"
                value={c.id}
                checked={elegidos.has(c.id)}
                onChange={() => setElegidos(alternar(elegidos, c.id))}
                className="size-4 accent-aspire-azul"
              />
              {c.hex && (
                <span
                  aria-hidden
                  className="inline-block size-3 rounded-full border"
                  style={{ backgroundColor: c.hex }}
                />
              )}
              {c.nombre}
            </label>
          ))}
        </div>
      </fieldset>

      <p className="text-sm text-muted-foreground" data-testid="total-skus">
        Se {total === 1 ? "creará 1 SKU" : `crearán ${String(total)} SKUs`}.
      </p>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="generarCodigos"
          defaultChecked
          className="size-4 accent-aspire-azul"
        />
        Generar un código de barras interno para cada SKU nuevo (para los que no traen EAN de
        fábrica)
      </label>
    </div>
  );
}
