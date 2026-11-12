import { listarListas, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearLista, accionEstadoLista, accionRenombrarLista } from "../precios/acciones";

export const metadata: Metadata = { title: "Listas de precio" };

export default async function PaginaListas() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "precios.gestionar")) return <SinPermiso />;
  const listas = await listarListas(actor);

  return (
    <div className="space-y-6">
      <Link href="/catalogo/precios" className="text-sm text-aspire-indigo hover:underline">
        ← Precios
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Listas de precio</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        La lista base es la de tienda. Las listas especiales son para clubes, colegios y ligas: se
        asignan al cliente cuando exista el módulo de clientes.
      </p>

      <Tarjeta>
        <ul className="divide-y">
          {listas.map((l) => (
            <li
              key={l.id}
              className="flex flex-wrap items-end justify-between gap-3 py-3 first:pt-0"
              data-testid={`lista-${l.nombre}`}
            >
              <FormularioAccion
                accion={accionRenombrarLista.bind(null, l.id)}
                boton="Renombrar"
                variante="outline"
                tamano="sm"
                className="flex flex-wrap items-end gap-2"
              >
                <Input
                  name="nombre"
                  aria-label={`Nombre de la lista ${l.nombre}`}
                  defaultValue={l.nombre}
                  className="h-8 w-64"
                />
              </FormularioAccion>
              <div className="flex items-center gap-3 text-sm">
                <span className="text-muted-foreground">
                  {l.tipo === "base" ? "Base" : "Especial"}
                  {!l.activo && " · inactiva"}
                </span>
                <Link
                  href={`/catalogo/precios?lista=${l.id}`}
                  className="text-aspire-indigo hover:underline"
                >
                  Ver precios
                </Link>
                {l.tipo === "cliente" && (
                  <BotonAccion
                    accion={accionEstadoLista.bind(null, l.id, !l.activo)}
                    variante="outline"
                    tamano="sm"
                  >
                    {l.activo ? "Desactivar" : "Reactivar"}
                  </BotonAccion>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Tarjeta>

      <Tarjeta titulo="Nueva lista especial">
        <FormularioAccion
          accion={accionCrearLista}
          boton="Crear lista"
          limpiar
          className="flex flex-wrap items-end gap-3"
        >
          <Campo id="nueva-lista" etiqueta="Nombre" ayuda="Por ejemplo: Club Los Halcones.">
            <Input id="nueva-lista" name="nombre" className="w-72" />
          </Campo>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
