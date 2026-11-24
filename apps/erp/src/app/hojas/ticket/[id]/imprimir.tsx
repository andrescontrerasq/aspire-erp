"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * Botones de la pantalla del ticket (no se imprimen). Con `alAbrir`, abre el diálogo de impresión
 * una vez al cargar (después de cobrar) y deja el foco en «Nueva venta»: Enter vuelve al carrito.
 * Con `desdeTurno` (se abrió desde «Ventas del turno»), el foco va a volver a esa lista.
 */
export function AccionesTicket({ alAbrir, desdeTurno }: { alAbrir: boolean; desdeTurno: boolean }) {
  const principal = useRef<HTMLAnchorElement>(null);
  const impreso = useRef(false);
  useEffect(() => {
    principal.current?.focus();
    if (alAbrir && !impreso.current) {
      impreso.current = true;
      window.print();
      principal.current?.focus();
    }
  }, [alAbrir]);

  return (
    <div className="flex flex-wrap gap-3">
      {desdeTurno ? (
        <Link
          ref={principal}
          href="/caja/ventas"
          className={variantesBoton()}
          data-testid="volver-ventas-turno"
        >
          Ventas del turno
        </Link>
      ) : (
        <Link
          ref={principal}
          href="/caja/vender"
          className={variantesBoton()}
          data-testid="nueva-venta"
        >
          Nueva venta
        </Link>
      )}
      <Button type="button" variant="outline" onClick={() => window.print()}>
        Imprimir de nuevo
      </Button>
    </div>
  );
}
