import { listarCajasParaVincular, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionDesvincularEsteEquipo, accionVincularEquipo } from "../acciones";
import { estadoDeEstaCaja } from "../estado";

export const metadata: Metadata = { title: "Vincular este equipo" };

export default async function PaginaVincular() {
  const { actor } = await requerirSesion();
  // Solo el admin vincula equipos (pos.md, sección 3; revisión, punto 7).
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;
  const caja = await estadoDeEstaCaja(actor);

  if (caja.tipo === "lista") {
    const { estado } = caja;
    return (
      <div className="space-y-6">
        <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
          ← Caja
        </Link>
        <Tarjeta titulo="Este equipo ya es una caja">
          <p className="mb-4 text-sm" data-testid="equipo-vinculado">
            <span className="font-semibold">{estado.caja.equipoNombre}</span>, vinculado a{" "}
            {estado.caja.localNombre} · {estado.caja.cajaNombre}.
          </p>
          <p className="mb-4 text-sm text-muted-foreground">
            Si lo desvinculas, este navegador ya no podrá abrir turno ni vender, y la sesión vuelve
            a durar 2 horas sin uso.
          </p>
          <BotonAccion
            accion={accionDesvincularEsteEquipo}
            variante="destructive"
            confirmar="¿Desvincular este equipo de la caja?"
          >
            Desvincular este equipo
          </BotonAccion>
        </Tarjeta>
      </div>
    );
  }

  const cajas = await listarCajasParaVincular(actor);
  return (
    <div className="space-y-6">
      <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
        ← Caja
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Vincular este equipo</h1>
      <Tarjeta>
        <p className="mb-4 text-sm text-muted-foreground">
          Haz esto solo en la laptop o PC del mostrador. Desde que lo vinculas, este navegador puede
          abrir turno y vender en esa caja, y la sesión de quien la use vence a los 15 minutos sin
          uso.
        </p>
        {cajas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay cajas activas. Créalas en Maestros → Locales.
          </p>
        ) : (
          <FormularioAccion accion={accionVincularEquipo} boton="Vincular">
            <Campo id="cajaId" etiqueta="Caja">
              <Selector id="cajaId" name="cajaId" defaultValue={cajas[0]?.cajaId}>
                {cajas.map((c) => (
                  <option key={c.cajaId} value={c.cajaId}>
                    {c.localNombre} · {c.cajaNombre}
                  </option>
                ))}
              </Selector>
            </Campo>
            <Campo
              id="nombre"
              etiqueta="Nombre del equipo"
              ayuda="Para reconocerlo en Maestros → Locales, por ejemplo «Laptop mostrador»."
            >
              <Input id="nombre" name="nombre" maxLength={60} placeholder="Laptop mostrador" />
            </Campo>
          </FormularioAccion>
        )}
      </Tarjeta>
    </div>
  );
}
