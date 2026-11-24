"use client";

import { useEffect, useState } from "react";

/** Lo avisa «Cerrar turno» al cerrar, para que la cabecera no siga diciendo «Turno abierto». */
export const EVENTO_TURNO_CERRADO = "aspire:turno-cerrado";

export function avisarTurnoCerrado() {
  window.dispatchEvent(new Event(EVENTO_TURNO_CERRADO));
}

/**
 * Estado del turno en la cabecera de la caja. Lo calcula el servidor al cargar; tras cerrar no
 * se puede refrescar la página (mandaría a `/caja` antes de ver las diferencias), así que la
 * pantalla de cierre lo avisa con un evento.
 */
export function EstadoTurnoCabecera({ inicial }: { inicial: string }) {
  // El aviso vale solo para el estado que había al cerrar: si el servidor manda otro (se abrió
  // un turno nuevo), manda el servidor.
  const [cerradoSobre, setCerradoSobre] = useState<string | null>(null);

  useEffect(() => {
    const alCerrar = () => setCerradoSobre(inicial);
    window.addEventListener(EVENTO_TURNO_CERRADO, alCerrar);
    return () => window.removeEventListener(EVENTO_TURNO_CERRADO, alCerrar);
  }, [inicial]);

  return (
    <p className="text-white/75" data-testid="estado-turno">
      {cerradoSobre === inicial ? "Caja cerrada" : inicial}
    </p>
  );
}
