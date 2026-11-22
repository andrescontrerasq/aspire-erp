"use client";

import type { TiendaDelActor } from "@aspire/core";
import { useTransition } from "react";
import { accionElegirTienda } from "./acciones-tienda";

/**
 * Tienda activa del ERP (docs/modulos/pos.md, sección 3; revisión, punto 29): filtra por
 * defecto las pantallas que ya filtran por tienda. No es un permiso.
 */
export function SelectorTienda({
  tiendas,
  activaId,
}: {
  tiendas: readonly TiendaDelActor[];
  activaId: string | null;
}) {
  const [cambiando, iniciar] = useTransition();
  return (
    <label className="flex items-center gap-2">
      <span className="sr-only sm:not-sr-only sm:text-muted-foreground">Tienda</span>
      <select
        name="tiendaId"
        aria-label="Tienda activa"
        data-testid="tienda-activa"
        defaultValue={activaId ?? ""}
        disabled={cambiando}
        onChange={(e) => {
          const tiendaId = e.currentTarget.value;
          iniciar(() => accionElegirTienda(tiendaId));
        }}
        className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <option value="">Todas las tiendas</option>
        {tiendas.map((t) => (
          <option key={t.id} value={t.id}>
            {t.nombre}
          </option>
        ))}
      </select>
    </label>
  );
}
