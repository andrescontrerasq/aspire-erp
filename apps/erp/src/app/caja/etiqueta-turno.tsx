"use client";

import { useEffect, useState } from "react";

// Evento que lanza «Cerrar turno» al terminar: la cabecera se pinta en el servidor y, sin
// refrescar la página (mandaría a /caja antes de ver las diferencias), no se enteraría.
export const EVENTO_TURNO_CERRADO = "aspire:turno-cerrado";

export function EtiquetaTurno({ texto }: { texto: string }) {
  // Se recuerda con qué texto del servidor se cerró: si luego se abre otro turno y el servidor
  // manda otro texto, vale el del servidor.
  const [cerradoCon, setCerradoCon] = useState<string | null>(null);
  useEffect(() => {
    const alCerrar = () => setCerradoCon(texto);
    window.addEventListener(EVENTO_TURNO_CERRADO, alCerrar);
    return () => window.removeEventListener(EVENTO_TURNO_CERRADO, alCerrar);
  }, [texto]);
  return <p className="text-white/75">{cerradoCon === texto ? "Turno cerrado" : texto}</p>;
}
