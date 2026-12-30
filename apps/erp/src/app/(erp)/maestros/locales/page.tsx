import { listarLocales, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearLocal } from "../acciones";

export const metadata: Metadata = { title: "Locales" };

export default async function PaginaLocales() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;
  const locales = await listarLocales(actor);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Locales</h1>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Código</th>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 font-semibold">Tipo</th>
              <th className="px-4 py-3 font-semibold">Establecimiento SUNAT</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {locales.map((l) => (
              <tr key={l.id} className="border-b last:border-0" data-testid={`local-${l.codigo}`}>
                <td className="px-4 py-3 font-medium">
                  <Link
                    href={`/maestros/locales/${l.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {l.codigo}
                  </Link>
                </td>
                <td className="px-4 py-3">{l.nombre}</td>
                <td className="px-4 py-3">
                  {l.tipo === "tienda" ? "Tienda" : l.tipo === "virtual" ? "Virtual" : "Almacén"}
                </td>
                <td className="px-4 py-3">{l.codigoEstablecimientoSunat}</td>
                <td className="px-4 py-3">{l.activo ? "Activo" : "Inactivo"}</td>
              </tr>
            ))}
            {locales.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  Todavía no hay locales.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Tarjeta titulo="Nuevo local">
        <FormularioAccion accion={accionCrearLocal} boton="Crear local">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo
              id="codigo"
              etiqueta="Código"
              ayuda="Corto, por ejemplo TDA3. No cambia después."
            >
              <Input id="codigo" name="codigo" maxLength={10} autoCapitalize="characters" />
            </Campo>
            <Campo
              id="tipo"
              etiqueta="Tipo"
              ayuda="«Ventas por chat» y «Tienda web» no tienen almacén ni caja: solo sus series."
            >
              <Selector id="tipo" name="tipo" defaultValue="tienda">
                <option value="tienda">Tienda</option>
                <option value="almacen">Almacén</option>
                <option value="chat">Ventas por chat</option>
                <option value="web">Tienda web</option>
              </Selector>
            </Campo>
          </div>
          <Campo id="nombre" etiqueta="Nombre">
            <Input id="nombre" name="nombre" />
          </Campo>
          <Campo id="direccion" etiqueta="Dirección">
            <Input id="direccion" name="direccion" />
          </Campo>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="ubigeo" etiqueta="Ubigeo" ayuda="6 dígitos.">
              <Input id="ubigeo" name="ubigeo" inputMode="numeric" maxLength={6} />
            </Campo>
            <Campo
              id="codigoEstablecimientoSunat"
              etiqueta="Establecimiento SUNAT"
              ayuda="Código de anexo, 4 dígitos. 0000 es el domicilio fiscal. No cambia después."
            >
              <Input
                id="codigoEstablecimientoSunat"
                name="codigoEstablecimientoSunat"
                inputMode="numeric"
                maxLength={4}
              />
            </Campo>
          </div>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
