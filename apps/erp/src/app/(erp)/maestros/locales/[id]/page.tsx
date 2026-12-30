import {
  avisoAlDesactivarLocal,
  esErrorDeNegocio,
  listarEquiposDeLocal,
  obtenerLocal,
  pendientesDeLocal,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import { SinPermiso } from "@/componentes/sin-permiso";
import { formatoFechaHora } from "@/componentes/nombres";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionCrearCaja,
  accionCrearSerie,
  accionDesvincularEquipo,
  accionEditarLocal,
  accionEstadoCaja,
  accionEstadoLocal,
  accionEstadoSerie,
} from "../../acciones";

export const metadata: Metadata = { title: "Local" };

const NOMBRE_DOCUMENTO = {
  "01": "Factura",
  "03": "Boleta",
  "07": "Nota de crédito",
  "09": "Guía de remisión",
} as const;

export default async function PaginaLocal({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;

  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const local = await obtenerLocal(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "LOCAL_NO_EXISTE") notFound();
    throw error;
  });
  const creado = (await searchParams).creado === "1";
  const equipos = local.tipo === "tienda" ? await listarEquiposDeLocal(actor, local.id) : [];
  // Desactivar con pedidos o turnos pendientes se permite, pero avisa antes (recojo-tienda.md, sección 8).
  const avisoPendientes = local.activo
    ? avisoAlDesactivarLocal(local.nombre, await pendientesDeLocal(actor, local.id))
    : null;
  const cajasActivas = local.cajas.filter((c) => c.activo);
  const nombreCaja = new Map(local.cajas.map((c) => [c.id, c.nombre]));

  return (
    <div className="space-y-6">
      <Link href="/maestros/locales" className="text-sm text-aspire-indigo hover:underline">
        ← Locales
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {local.nombre}{" "}
        <span className="text-base font-semibold text-muted-foreground">
          {local.codigo} ·{" "}
          {local.tipo === "tienda" ? "Tienda" : local.tipo === "virtual" ? "Virtual" : "Almacén"} ·
          Establecimiento {local.codigoEstablecimientoSunat}
        </span>
        {!local.activo && (
          <span className="ml-3 align-middle text-sm font-semibold text-destructive">Inactivo</span>
        )}
      </h1>
      {creado && (
        <Mensaje
          estado={{
            ok:
              local.tipo === "virtual"
                ? "Local creado. Agrega ahora sus series."
                : "Local creado, con su almacén principal.",
          }}
        />
      )}

      <Tarjeta titulo="Datos">
        <FormularioAccion accion={accionEditarLocal.bind(null, local.id)} boton="Guardar cambios">
          <Campo id="nombre" etiqueta="Nombre">
            <Input id="nombre" name="nombre" defaultValue={local.nombre} />
          </Campo>
          <Campo id="direccion" etiqueta="Dirección">
            <Input id="direccion" name="direccion" defaultValue={local.direccion} />
          </Campo>
          <Campo id="ubigeo" etiqueta="Ubigeo">
            <Input id="ubigeo" name="ubigeo" maxLength={6} defaultValue={local.ubigeo} />
          </Campo>
          {local.tipo === "tienda" && (
            <Campo id="horarioAtencion" etiqueta="Horario de atención">
              <Input
                id="horarioAtencion"
                name="horarioAtencion"
                maxLength={200}
                defaultValue={local.horarioAtencion ?? ""}
                placeholder="Lun a sáb de 10:00 a 20:00"
                aria-describedby="ayuda-horario"
              />
              <p id="ayuda-horario" className="text-xs text-muted-foreground">
                Lo ve la clienta en la tienda web y en los correos de recojo.
              </p>
            </Campo>
          )}
          <p className="text-xs text-muted-foreground">
            El código, el tipo y el establecimiento SUNAT no se cambian: los documentos emitidos
            dependen de ellos.
          </p>
        </FormularioAccion>
      </Tarjeta>

      {local.tipo === "tienda" && (
        <Tarjeta titulo="Cajas">
          <ul className="mb-4 divide-y text-sm">
            {local.cajas.map((c) => (
              <li key={c.id} className="py-2" data-testid={`caja-${c.nombre}`}>
                <div className="flex items-center justify-between">
                  <span>
                    {c.nombre}
                    {!c.activo && <span className="ml-2 text-muted-foreground">(inactiva)</span>}
                  </span>
                  <BotonAccion
                    accion={accionEstadoCaja.bind(null, local.id, c.id, !c.activo)}
                    variante="outline"
                  >
                    {c.activo ? "Desactivar" : "Reactivar"}
                  </BotonAccion>
                </div>
                {/* Equipos vinculados: el admin los desvincula si se pierde una laptop. */}
                <ul className="mt-2 space-y-2 pl-4">
                  {equipos
                    .filter((e) => e.cajaId === c.id)
                    .map((e) => (
                      <li
                        key={e.equipoId}
                        className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground"
                        data-testid={`equipo-${e.nombre}`}
                      >
                        <span>
                          Equipo <span className="font-semibold text-foreground">{e.nombre}</span>,
                          vinculado el {formatoFechaHora(e.vinculadoEn)} por {e.vinculadoPor}
                        </span>
                        <BotonAccion
                          accion={accionDesvincularEquipo.bind(null, local.id, e.equipoId)}
                          variante="outline"
                          tamano="sm"
                          confirmar={`¿Desvincular «${e.nombre}»? Ese navegador ya no podrá abrir turno ni vender.`}
                        >
                          Desvincular
                        </BotonAccion>
                      </li>
                    ))}
                </ul>
              </li>
            ))}
            {local.cajas.length === 0 && (
              <li className="py-2 text-muted-foreground">Todavía no tiene cajas.</li>
            )}
          </ul>
          <FormularioAccion
            accion={accionCrearCaja.bind(null, local.id)}
            boton="Agregar caja"
            variante="outline"
            limpiar
            className="flex flex-wrap items-end gap-3"
          >
            <Campo id="nombre-caja" etiqueta="Nueva caja">
              <Input id="nombre-caja" name="nombre" placeholder="Caja 2" className="w-48" />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}

      <Tarjeta titulo="Series SUNAT">
        <div className="mb-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-semibold">Documento</th>
                <th className="py-2 pr-4 font-semibold">Serie</th>
                <th className="py-2 pr-4 font-semibold">Caja</th>
                <th className="py-2 pr-4 font-semibold">Último número</th>
                <th className="py-2 pr-4 font-semibold">Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {local.series.map((s) => (
                <tr
                  key={s.id}
                  className="border-b last:border-0"
                  data-testid={`serie-${s.tipoDocumento}-${s.serie}`}
                >
                  <td className="py-2 pr-4">{NOMBRE_DOCUMENTO[s.tipoDocumento]}</td>
                  <td className="py-2 pr-4 font-medium">{s.serie}</td>
                  <td className="py-2 pr-4">{s.cajaId ? nombreCaja.get(s.cajaId) : "Del local"}</td>
                  <td className="py-2 pr-4">{s.ultimoCorrelativo}</td>
                  <td className="py-2 pr-4">{s.activo ? "Activa" : "Inactiva"}</td>
                  <td className="py-2">
                    <BotonAccion
                      accion={accionEstadoSerie.bind(null, local.id, s.id, !s.activo)}
                      variante="outline"
                    >
                      {s.activo ? "Desactivar" : "Reactivar"}
                    </BotonAccion>
                  </td>
                </tr>
              ))}
              {local.series.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-3 text-muted-foreground">
                    Todavía no tiene series.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <FormularioAccion
          accion={accionCrearSerie.bind(null, local.id)}
          boton="Agregar serie"
          variante="outline"
          limpiar
          className="flex flex-wrap items-end gap-3"
        >
          <Campo id="tipoDocumento" etiqueta="Documento">
            <Selector id="tipoDocumento" name="tipoDocumento" defaultValue="03" className="w-48">
              {Object.entries(NOMBRE_DOCUMENTO)
                .filter(([codigo]) => local.tipo !== "virtual" || codigo !== "09")
                .map(([codigo, nombre]) => (
                  <option key={codigo} value={codigo}>
                    {nombre}
                  </option>
                ))}
            </Selector>
          </Campo>
          <Campo id="serie" etiqueta="Serie">
            <Input id="serie" name="serie" maxLength={4} placeholder="B002" className="w-28" />
          </Campo>
          {local.tipo !== "virtual" && (
            <Campo id="cajaId" etiqueta="Caja">
              <Selector
                id="cajaId"
                name="cajaId"
                defaultValue={cajasActivas[0]?.id ?? ""}
                className="w-44"
              >
                <option value="">Del local (guías)</option>
                {cajasActivas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </Selector>
            </Campo>
          )}
        </FormularioAccion>
        <p className="mt-3 text-xs text-muted-foreground">
          {local.tipo === "virtual"
            ? "Agrega cuatro: factura, boleta y una nota de crédito para cada una."
            : "Factura, boleta y nota de crédito van en una caja; la guía de remisión es del local."}{" "}
          El número lo asigna la emisión: no se edita.
        </p>
      </Tarjeta>

      <Tarjeta titulo="Estado">
        <p className="mb-4 text-sm text-muted-foreground">
          {local.activo
            ? "Desactivar el local lo oculta para nuevas operaciones. No se borra nada."
            : "Reactivar el local lo deja disponible otra vez."}
        </p>
        <BotonAccion
          accion={accionEstadoLocal.bind(null, local.id, !local.activo)}
          variante={local.activo ? "destructive" : "default"}
          confirmar={avisoPendientes ?? undefined}
        >
          {local.activo ? "Desactivar local" : "Reactivar local"}
        </BotonAccion>
      </Tarjeta>
    </div>
  );
}
