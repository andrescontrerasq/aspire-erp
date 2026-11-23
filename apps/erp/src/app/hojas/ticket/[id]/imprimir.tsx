"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * Botones de la pantalla del ticket (no se imprimen). Con `alAbrir`, abre el diálogo de impresión
 * una vez al cargar (después de cobrar) y deja el foco en «Nueva venta»: Enter vuelve al carrito.
 */
export function AccionesTicket({ alAbrir }: { alAbrir: boolean }) {
  const nueva = useRef<HTMLAnchorElement>(null);
  const impreso = useRef(false);
  useEffect(() => {
    nueva.current?.focus();
    if (alAbrir && !impreso.current) {
      impreso.current = true;
      window.print();
      nueva.current?.focus();
    }
  }, [alAbrir]);

  return (
    <div className="flex flex-wrap gap-3">
      <Link ref={nueva} href="/caja/vender" className={variantesBoton()} data-testid="nueva-venta">
        Nueva venta
      </Link>
      <Button type="button" variant="outline" onClick={() => window.print()}>
        Imprimir de nuevo
      </Button>
    </div>
  );
}
