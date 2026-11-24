"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * Botones de la hoja de la nota de crédito (no se imprimen). Con `alAbrir` (recién registrada),
 * abre la impresión una vez. El foco queda en usar el saldo en una venta, si tiene saldo (el
 * cambio de talla es devolución y venta nueva pagada con la nota: pos.md, sección 9); si no, en
 * una nueva devolución.
 */
export function AccionesNota({
  alAbrir,
  usarSaldo,
}: {
  alAbrir: boolean;
  /** El número de la nota si su saldo se puede usar hoy en esta tienda. */
  usarSaldo: string | null;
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
