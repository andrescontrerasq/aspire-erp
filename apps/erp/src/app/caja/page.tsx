import { puedeEnAlgunLocal } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora } from "@/componentes/nombres";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "./estado";

export const metadata: Metadata = { title: "Caja" };

export default async function PaginaCaja() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  const esAdmin = puedeEnAlgunLocal(actor, "maestros.gestionar");

  if (caja.tipo === "sin_equipo") {
    return (
      <Tarjeta titulo="Este navegador no es una caja">
        <p className="text-sm text-muted-foreground" data-testid="caja-sin-equipo">
          Para abrir turno y vender, el navegador tiene que estar vinculado a una caja de la tienda.{" "}
          {esAdmin
            ? "Vincúlalo solo en la laptop o PC del mostrador."
            : "Pídele al admin que vincule esta laptop."}
        </p>
        {esAdmin && (
          <Link href="/caja/vincular" className={`${variantesBoton()} mt-4`}>
            Vincular este equipo
          </Link>
        )}
      </Tarjeta>
    );
  }

  if (caja.tipo === "otra_tienda") {
    return (
      <Tarjeta titulo="Esta caja es de otra tienda">
        <p className="text-sm text-muted-foreground" data-testid="caja-otra-tienda">
          No vendes ni abres caja en la tienda de este equipo.
        </p>
      </Tarjeta>
    );
  }

  const { estado } = caja;
  const { localId } = estado.caja;
  const turno = estado.turno;
  const abreCierra = puedeEn(actor, "caja.abrir_cerrar", localId);
  const movimientos = puedeEn(actor, "caja.movimientos", localId);
  const vende = puedeEn(actor, "ventas.vender", localId);
  const veVentas = puedeEn(actor, "comprobantes.ver", localId);
  // La vendedora también: la registra con el PIN de la encargada (pos.md, revisión, punto 42).
  const devuelve = vende || puedeEn(actor, "ventas.devolver", localId);
  const personaliza = puedeEn(actor, "personalizacion.registrar", localId);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {estado.caja.cajaNombre}{" "}
        <span className="text-base font-semibold text-muted-foreground">
          {estado.caja.localNombre} · {estado.caja.equipoNombre}
        </span>
      </h1>

      {!turno && (
        <Tarjeta titulo="Caja cerrada">
          <p className="text-sm text-muted-foreground" data-testid="caja-cerrada">
            {abreCierra
              ? `Abre la caja para empezar a vender. El fondo es de ${formatoSoles(estado.caja.fondoFijo)}.`
              : "La encargada tiene que abrir la caja para empezar a vender."}
          </p>
          {abreCierra && (
            <Link href="/caja/abrir" className={`${variantesBoton()} mt-4`}>
              Abrir turno
            </Link>
          )}
        </Tarjeta>
      )}

      {turno && (
        <Tarjeta titulo={turno.deOtroDia ? "Turno de otro día" : "Turno abierto"}>
          {turno.deOtroDia && (
            <p
              className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              data-testid="turno-otro-dia"
            >
              Este turno se abrió otro día: ciérralo y abre uno nuevo para vender. Así las ventas
              caen en el día correcto.
            </p>
          )}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Abierto</dt>
            <dd data-testid="turno-abierto-en">{formatoFechaHora(turno.abiertoEn)}</dd>
            <dt className="text-muted-foreground">Fondo inicial</dt>
            <dd data-testid="turno-fondo">{formatoSoles(turno.fondoInicial)}</dd>
          </dl>
          {(abreCierra ||
            movimientos ||
            veVentas ||
            (vende && !turno.deOtroDia) ||
            personaliza) && (
            <div className="mt-6 flex flex-wrap gap-3">
              {vende && !turno.deOtroDia && (
                <Link href="/caja/vender" className={variantesBoton()}>
                  Vender
                </Link>
              )}
              {devuelve && !turno.deOtroDia && (
                <Link href="/caja/devolucion" className={variantesBoton({ variant: "outline" })}>
                  Devolución
                </Link>
              )}
              {personaliza && !turno.deOtroDia && (
                <Link
                  href="/caja/personalizacion"
                  className={variantesBoton({ variant: "outline" })}
                >
                  Personalización
                </Link>
              )}
              {veVentas && (
                <Link href="/caja/ventas" className={variantesBoton({ variant: "outline" })}>
                  Ventas del turno
                </Link>
              )}
              {movimientos && (
                <Link href="/caja/movimientos" className={variantesBoton({ variant: "outline" })}>
                  Movimientos de caja
                </Link>
              )}
              {abreCierra && (
                <Link href="/caja/cerrar" className={variantesBoton({ variant: "outline" })}>
                  Cerrar turno
                </Link>
              )}
            </div>
          )}
        </Tarjeta>
      )}

      <p className="text-sm">
        <Link href="/marcar" className="font-semibold text-aspire-indigo hover:underline">
          Marcar asistencia
        </Link>{" "}
        <span className="text-muted-foreground">· entrada y salida de cada trabajador, aquí.</span>
      </p>

      {esAdmin && (
        <p className="text-sm text-muted-foreground">
          <Link href="/caja/vincular" className="text-aspire-indigo hover:underline">
            Equipo de caja
          </Link>{" "}
          · el admin desvincula este navegador desde ahí o desde Maestros → Locales.
        </p>
      )}
    </div>
  );
}
