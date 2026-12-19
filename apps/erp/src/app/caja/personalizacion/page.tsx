import { listarPedidosPersonalizacion } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { estadoDeEstaCaja, puedeEn } from "../estado";

export const metadata: Metadata = { title: "Personalización en caja" };

// Personalización en la caja (personalizacion.md, sección 9): registrar un pedido con su adelanto
// y entregar los listos de esta tienda cobrando el saldo.
export default async function PaginaPersonalizacionCaja({
  searchParams,
}: {
  searchParams: Promise<{ buscar?: string | string[] }>;
}) {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  if (caja.tipo !== "lista") redirect("/caja");
  const { localId } = caja.estado.caja;
  if (!puedeEn(actor, "personalizacion.registrar", localId)) return <SinPermiso />;
  const { buscar } = await searchParams;
  const texto = typeof buscar === "string" ? buscar.trim().slice(0, 80) : "";
  const listos = await listarPedidosPersonalizacion(actor, {
    vista: "listo",
    localId,
    buscar: texto || null,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Personalización</h1>
        <Link href="/caja/personalizacion/nuevo" className={variantesBoton()}>
          Nuevo pedido
        </Link>
      </div>
      <Tarjeta titulo="Por entregar">
        <form className="mb-4 flex gap-3">
          <Input
            name="buscar"
            aria-label="Buscar pedido"
            defaultValue={texto}
            placeholder="PZ-000123, nombre o teléfono"
            className="w-72"
          />
          <button type="submit" className={variantesBoton({ variant: "outline" })}>
            Buscar
          </button>
        </form>
        <ul className="divide-y text-sm">
          {listos.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
              data-testid={`por-entregar-${p.numero}`}
            >
              <span>
                <span className="font-semibold">{p.numero}</span> · {p.clienta} · saldo{" "}
                {formatoSoles(p.saldo)}
              </span>
              <Link
                href={`/caja/personalizacion/${p.id}`}
                className={variantesBoton({ variant: "outline", size: "sm" })}
              >
                Entregar
              </Link>
            </li>
          ))}
          {listos.length === 0 && (
            <li className="py-6 text-center text-muted-foreground">
              No hay pedidos listos para entregar en esta tienda.
            </li>
          )}
        </ul>
      </Tarjeta>
    </div>
  );
}
