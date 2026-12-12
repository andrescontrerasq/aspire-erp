import { puedeEnAlgunLocal, verTarifario } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearZonaEnvio } from "./acciones";
import { CamposTarifa, NOMBRE_TIPO_ZONA } from "./campos-tarifa";

export const metadata: Metadata = { title: "Envíos" };

export default async function PaginaEnvios() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "envios.gestionar")) return <SinPermiso />;
  const zonas = await verTarifario(actor);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Envíos</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Cuánto cuesta despachar a cada zona, desde qué monto es gratis y en cuántos días llega. La
          tienda web lo muestra antes de pagar y el pedido por chat lo precarga. Un destino que no
          está en ninguna zona activa no tiene despacho.
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Zona</th>
              <th className="px-4 py-3 font-semibold">Tipo</th>
              <th className="px-4 py-3 text-right font-semibold">Destinos</th>
              <th className="px-4 py-3 text-right font-semibold">Tarifa</th>
              <th className="px-4 py-3 text-right font-semibold">Gratis desde</th>
              <th className="px-4 py-3 font-semibold">Plazo</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {zonas.map((z) => (
              <tr key={z.id} className="border-b last:border-0" data-testid={`zona-${z.nombre}`}>
                <td className="px-4 py-3 font-medium">
                  <Link
                    href={`/maestros/envios/${z.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {z.nombre}
                  </Link>
                </td>
                <td className="px-4 py-3">{NOMBRE_TIPO_ZONA[z.tipo]}</td>
                <td className="px-4 py-3 text-right tabular-nums">{z.destinos.length}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {z.vigente ? formatoSoles(z.vigente.tarifa) : "Sin tarifa"}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {z.vigente?.envioGratisDesde ? formatoSoles(z.vigente.envioGratisDesde) : "—"}
                </td>
                <td className="px-4 py-3">{z.vigente?.plazo ?? "—"}</td>
                <td className="px-4 py-3">
                  {z.activa ? "Activa" : <span className="text-muted-foreground">Inactiva</span>}
                </td>
              </tr>
            ))}
            {zonas.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  Todavía no hay zonas: sin ellas no se despacha a ningún lugar.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Tarjeta titulo="Nueva zona">
        <FormularioAccion accion={accionCrearZonaEnvio} boton="Crear zona">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="nombre" etiqueta="Nombre" ayuda="Por ejemplo «Lima centro» o «Sur».">
              <Input id="nombre" name="nombre" maxLength={80} />
            </Campo>
            <Campo
              id="tipo"
              etiqueta="Tipo"
              ayuda="Lima y Callao van por distrito; provincias, por departamento."
            >
              <Selector id="tipo" name="tipo" defaultValue="lima_callao">
                <option value="lima_callao">{NOMBRE_TIPO_ZONA.lima_callao}</option>
                <option value="provincias">{NOMBRE_TIPO_ZONA.provincias}</option>
              </Selector>
            </Campo>
          </div>
          <CamposTarifa />
          <p className="text-xs text-muted-foreground">
            Después de crearla, agrégale sus distritos o departamentos.
          </p>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
