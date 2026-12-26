"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** La página se refresca sola: lo que muestra cambia por fuera (la caja, el worker). */
export function Refrescar({ cadaMs }: { cadaMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const reloj = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, cadaMs);
    return () => clearInterval(reloj);
  }, [router, cadaMs]);
  return null;
}
