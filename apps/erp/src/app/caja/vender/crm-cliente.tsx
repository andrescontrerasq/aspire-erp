"use client";

import type { HabitosCliente, SegmentoFicha } from "@aspire/core/cliente";
import { useEffect, useState } from "react";
import { EtiquetaSegmento } from "@/componentes/segmento";
import { accionCrmCliente } from "./acciones";

/**
 * Bajo el nombre del cliente: su segmento y lo que suele llevar (crm.md, sección 6). Nunca
 * totales, margen ni teléfono. Si falla o el rol no lo ve, no muestra nada: la venta sigue.
 */
export function CrmCliente({ clienteId }: { clienteId: string }) {
  const [datos, setDatos] = useState<{
    id: string;
    segmento: SegmentoFicha | null;
    habitos: HabitosCliente;
  } | null>(null);

  useEffect(() => {
    let vigente = true;
    void accionCrmCliente(clienteId).then((r) => {
      if (vigente && r.ok && r.datos) setDatos({ id: clienteId, ...r.datos });
    });
    return () => {
      vigente = false;
    };
  }, [clienteId]);

  if (datos === null || datos.id !== clienteId) return null;
  const h = datos.habitos;
  const habitos = [
    h.categorias[0],
    h.marcas[0],
    h.tallas[0] === undefined ? undefined : `Talla ${h.tallas[0]}`,
  ].filter((x): x is string => x !== undefined);
  return (
    <div className="mt-1 space-y-1" data-testid="cliente-crm">
      {datos.segmento && datos.segmento !== "sin_compras" && (
        <EtiquetaSegmento segmento={datos.segmento} />
      )}
      {habitos.length > 0 && (
        <p className="text-xs text-muted-foreground">Suele llevar: {habitos.join(" · ")}</p>
      )}
    </div>
  );
}
