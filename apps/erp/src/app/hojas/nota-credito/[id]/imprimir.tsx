"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * Botones de la hoja de la nota de crédito (no se imprimen). Con `alAbrir` (recién registrada),
 * abre la impresión una vez. El foco queda en usar el saldo en una venta, si tiene saldo (el
 * cambio de talla es devolución y venta nueva pagada con la nota: pos.md, sección 9); si no, en
 * una nueva devolución. Con `volverA` (se abrió desde un reporte del ERP), el botón principal
 * vuelve a ese reporte y no se ofrece usar el saldo ni otra devolución.
 */
export function AccionesNota({
  alAbrir,
  usarSaldo,
  volverA = null,
}: {
  alAbrir: boolean;
  /** El número de la nota si su saldo se puede usar hoy en esta tienda. */
  usarSaldo: string | null;
  volverA?: { href: string; etiqueta: string } | null;
}) {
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

  if (volverA) {
    return (
      <div className="flex flex-wrap justify-center gap-3">
        <Link
          ref={principal}
          href={volverA.href}
          className={variantesBoton()}
          data-testid="volver-reporte"
        >
          {volverA.etiqueta}
        </Link>
        <Button type="button" variant="outline" onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap justify-center gap-3">
      {usarSaldo && (
        <Link
          ref={principal}
          href={`/caja/vender?nota=${encodeURIComponent(usarSaldo)}`}
          className={variantesBoton()}
          data-testid="usar-saldo"
        >
          Usar el saldo en una venta
        </Link>
      )}
      <Link
        ref={usarSaldo ? undefined : principal}
        href="/caja/devolucion"
        className={variantesBoton({ variant: usarSaldo ? "outline" : "default" })}
      >
        Nueva devolución
      </Link>
      <Button type="button" variant="outline" onClick={() => window.print()}>
        Imprimir de nuevo
      </Button>
    </div>
  );
}
