"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** La lista se refresca sola: las solicitudes llegan de la caja mientras el admin mira. */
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
