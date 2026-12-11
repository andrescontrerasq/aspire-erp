"use client";

import { useEffect } from "react";
import { accionMarcarAprobacionesVistas } from "../acciones";

/**
 * Al abrir el detalle, las respuestas a las aprobaciones que pidió quien lo abre dejan de
 * avisarse en el encabezado (entrega 2.3). Va en un efecto y no en el render del servidor para
 * que la precarga de un enlace no las marque sin que nadie haya abierto el pedido.
 */
export function MarcarAprobacionesVistas({ pedidoId }: { pedidoId: string }) {
  useEffect(() => {
    void accionMarcarAprobacionesVistas(pedidoId);
  }, [pedidoId]);
  return null;
}
