import {
  destinosDeTipo,
  historialTarifasEnvio,
  puedeEnAlgunLocal,
  verTarifario,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Selector, Tarjeta, Campo } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionAgregarDestinosEnvio,
  accionCambiarTarifaEnvio,
  accionEstadoZonaEnvio,
  accionMoverDestinoEnvio,
  accionQuitarDestinoEnvio,
  accionRenombrarZonaEnvio,
} from "../acciones";
import { CamposTarifa, NOMBRE_TIPO_ZONA } from "../campos-tarifa";

export const metadata: Metadata = { title: "Zona de envío" };

export default async function PaginaZonaEnvio({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "envios.gestionar")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();

  const zonas = await verTarifario(actor);
  const zona = zonas.find((z) => z.id === id.data);
  if (!zona) notFound();
  const historial = await historialTarifasEnvio(actor, zona.id);
  const creada = (await searchParams).creada === "1";

  // Dónde está cada destino hoy: uno que ya está en otra zona no se agrega, se mueve.
  const zonaDe = new Map<string, string>();
  for (const z of zonas) for (const d of z.destinos) zonaDe.set(d.codigo, z.nombre);
  const propios = new Set(zona.destinos.map((d) => d.codigo));
  const candidatos = destinosDeTipo(zona.tipo).filter((d) => !propios.has(d.codigo));
  const otrasZonas = zonas.filter((z) => z.id !== zona.id && z.tipo === zona.tipo);

  return (
    <div className="space-y-6">
      <Link href="/maestros/envios" className="text-sm text-aspire-indigo hover:underline">
        ← Envíos
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {zona.nombre}{" "}
        <span className="text-base font-semibold text-muted-foreground">
          {NOMBRE_TIPO_ZONA[zona.tipo]}
        </span>
        {!zona.activa && (
          <span className="ml-3 align-middle text-sm font-semibold text-destructive">Inactiva</span>
        )}
      </h1>
      {creada && (
        <Mensaje estado={{ ok: "Zona creada con su tarifa. Ahora agrégale sus destinos." }} />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Tarjeta titulo="Tarifa vigente">
          {zona.vigente ? (
            <dl className="mb-6 grid grid-cols-2 gap-y-2 text-sm" data-testid="tarifa-vigente">
              <dt className="text-muted-foreground">Tarifa</dt>
              <dd className="font-semibold tabular-nums">{formatoSoles(zona.vigente.tarifa)}</dd>
              <dt className="text-muted-foreground">Gratis desde</dt>
              <dd className="tabular-nums">
                {zona.vigente.envioGratisDesde
                  ? formatoSoles(zona.vigente.envioGratisDesde)
                  : "Nunca por monto"}
              </dd>
              <dt className="text-muted-foreground">Plazo</dt>
              <dd>{zona.vigente.plazo}</dd>
              <dt className="text-muted-foreground">Desde</dt>
              <dd>{formatoFechaHora(zona.vigente.vigenteDesde)}</dd>
            </dl>
          ) : (
            <p className="mb-6 text-sm text-destructive">
              Sin tarifa vigente: no se despacha a esta zona.
            </p>
          )}
          <h3 className="mb-3 text-sm font-semibold">Cambiar la tarifa</h3>
          <FormularioAccion
            accion={accionCambiarTarifaEnvio.bind(null, zona.id)}
            boton="Guardar tarifa nueva"
            confirmar="La tarifa nueva rige desde ahora y la tienda la muestra enseguida. ¿Seguir?"
          >
            <CamposTarifa inicial={zona.vigente ?? undefined} />
          </FormularioAccion>
        </Tarjeta>

        <Tarjeta titulo="Datos">
          <FormularioAccion
            accion={accionRenombrarZonaEnvio.bind(null, zona.id)}
            boton="Guardar nombre"
          >
            <Campo id="nombre" etiqueta="Nombre">
              <Input id="nombre" name="nombre" maxLength={80} defaultValue={zona.nombre} />
            </Campo>
          </FormularioAccion>
          <div className="mt-6 border-t pt-4">
            <p className="mb-3 text-sm text-muted-foreground">
              {zona.activa
                ? "Al desactivarla, sus destinos se quedan sin despacho hasta que la actives o los muevas."
                : "Inactiva: la tienda no ofrece despacho a sus destinos."}
            </p>
            <BotonAccion
              accion={accionEstadoZonaEnvio.bind(null, zona.id, !zona.activa)}
              variante={zona.activa ? "destructive" : "default"}
              confirmar={
                zona.activa
                  ? "Sus destinos se quedan sin despacho. ¿Desactivar la zona?"
                  : undefined
              }
            >
              {zona.activa ? "Desactivar zona" : "Activar zona"}
            </BotonAccion>
          </div>
        </Tarjeta>
      </div>

      <Tarjeta titulo={`Destinos (${String(zona.destinos.length)})`}>
        {zona.destinos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Todavía no tiene destinos: agrégalos abajo.
          </p>
        ) : (
          <ul className="divide-y text-sm">
            {zona.destinos.map((d) => (
              <li
                key={d.codigo}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
                data-testid={`destino-${d.codigo}`}
              >
                <span>{d.nombre}</span>
                <div className="flex flex-wrap items-start gap-2">
                  {otrasZonas.length > 0 && (
                    <FormularioAccion
                      accion={accionMoverDestinoEnvio.bind(null, zona.id, d.codigo)}
                      boton="Mover"
                      variante="outline"
                      tamano="sm"
                      className="flex items-start gap-2"
                    >
                      <Selector
                        name="zonaDestino"
                        aria-label={`Mover ${d.nombre} a`}
                        className="h-8 w-44"
                        defaultValue=""
                      >
                        <option value="" disabled>
                          Mover a…
                        </option>
                        {otrasZonas.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.nombre}
                          </option>
                        ))}
                      </Selector>
                    </FormularioAccion>
                  )}
                  <BotonAccion
                    accion={accionQuitarDestinoEnvio.bind(null, zona.id, d.codigo)}
                    variante="outline"
                    tamano="sm"
                    confirmar={`${d.nombre} se queda sin despacho. ¿Quitarlo?`}
                  >
                    Quitar
                  </BotonAccion>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>

      {candidatos.length > 0 && (
        <Tarjeta titulo="Agregar destinos">
          <FormularioAccion
            accion={accionAgregarDestinosEnvio.bind(null, zona.id)}
            boton="Agregar marcados"
            limpiar
            className="space-y-4"
          >
            <p className="text-sm text-muted-foreground">
              {zona.tipo === "lima_callao"
                ? "Distritos de Lima Metropolitana y del Callao."
                : "Departamentos. «Lima provincias» agrupa Cañete, Huaral, Barranca y el resto del departamento de Lima fuera de Lima Metropolitana."}{" "}
              Los que ya están en otra zona se mueven desde la lista de esa zona.
            </p>
            <div className="grid max-h-96 gap-x-6 gap-y-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {candidatos.map((d) => {
                const enOtra = zonaDe.get(d.codigo);
                return (
                  <label
                    key={d.codigo}
                    className={`flex items-center gap-2 py-1 text-sm ${enOtra ? "text-muted-foreground" : ""}`}
                  >
                    <input
                      type="checkbox"
                      name="codigo"
                      value={d.codigo}
                      disabled={enOtra !== undefined}
                      className="size-4 accent-aspire-indigo"
                    />
                    {d.nombre}
                    {enOtra && <span className="text-xs">· en {enOtra}</span>}
                  </label>
                );
              })}
            </div>
          </FormularioAccion>
        </Tarjeta>
      )}

      <Tarjeta titulo="Historial de tarifas">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-semibold">Desde</th>
                <th className="py-2 pr-4 font-semibold">Hasta</th>
                <th className="py-2 pr-4 text-right font-semibold">Tarifa</th>
                <th className="py-2 pr-4 text-right font-semibold">Gratis desde</th>
                <th className="py-2 font-semibold">Plazo (días hábiles)</th>
              </tr>
            </thead>
            <tbody>
              {historial.map((t) => (
                <tr key={t.id} className="border-b last:border-0">
                  <td className="py-2 pr-4">{formatoFechaHora(t.vigenteDesde)}</td>
                  <td className="py-2 pr-4">
                    {t.vigenteHasta ? formatoFechaHora(t.vigenteHasta) : "Vigente"}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatoSoles(t.tarifa)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {t.envioGratisDesde ? formatoSoles(t.envioGratisDesde) : "—"}
                  </td>
                  <td className="py-2">
                    {t.diasMin === t.diasMax
                      ? String(t.diasMin)
                      : `${String(t.diasMin)} a ${String(t.diasMax)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tarjeta>
    </div>
  );
}
