"use client";

import { Button, variantesBoton } from "@aspire/ui/button";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { cerrarSesion } from "../../../acciones-sesion";

/**
 * Botones del reporte de cierre (no se imprimen). Con `alAbrir` (recién cerrado) abre la
 * impresión una vez y el foco queda en «Terminar», que cierra la sesión (pos.md, punto 48).
 * Con `desdeTurnos` (se abrió desde «Turnos» del ERP), el botón principal vuelve a esa lista.
 */
export function AccionesCierre({
  alAbrir,
  enCaja,
  desdeTurnos = false,
}: {
  alAbrir: boolean;
  enCaja: boolean;
  desdeTurnos?: boolean;
}) {
  const principal = useRef<HTMLButtonElement>(null);
  const volver = useRef<HTMLAnchorElement>(null);
  const impreso = useRef(false);
  useEffect(() => {
    (principal.current ?? volver.current)?.focus();
    if (alAbrir && !impreso.current) {
      impreso.current = true;
      window.print();
      principal.current?.focus();
    }
  }, [alAbrir]);

  return (
    <div className="flex flex-wrap justify-center gap-3">
      {enCaja && (
        <form action={cerrarSesion}>
          <Button ref={principal} type="submit" data-testid="terminar">
            Terminar
          </Button>
        </form>
      )}
      {desdeTurnos && (
        <Link
          ref={volver}
          href="/ventas/turnos"
          className={variantesBoton()}
          data-testid="volver-turnos"
        >
          Turnos
        </Link>
      )}
      <Button type="button" variant="outline" onClick={() => window.print()}>
        {desdeTurnos ? "Imprimir" : "Imprimir de nuevo"}
      </Button>
      {!desdeTurnos && (
        <Link href="/caja" className={variantesBoton({ variant: "outline" })}>
          Volver a la caja
        </Link>
      )}
    </div>
  );
}
