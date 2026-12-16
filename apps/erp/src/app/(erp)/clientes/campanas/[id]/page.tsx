import {
  diaEnLima,
  leerParametrosCrm,
  listarCampanas,
  listarTiendasDelActor,
  previaCampana,
  puedeEnAlgunLocal,
  resultadoDeCampana,
  type GrupoMedido,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import { Mensaje } from "@/componentes/mensaje";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_ESTADO_CAMPANA,
  NOMBRE_RESULTADO_CONTACTO,
  formatoFecha,
  formatoFechaHora,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionEditarCampana, accionEliminarCampana, accionLanzarCampana } from "../acciones";
import { FormularioCampana } from "../formulario-campana";

export const metadata: Metadata = { title: "Campaña" };

export default async function PaginaCampana({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const gestiona = puedeEnAlgunLocal(actor, "crm.campanas");
  if (!gestiona && !puedeEnAlgunLocal(actor, "crm.ver")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const c = (await listarCampanas(actor)).find((k) => k.id === id.data);
  if (!c) notFound();

  const borrador = c.estado === "borrador";
  const lanzada = (await searchParams).lanzada;
  const [previa, resultado, tiendas, parametros] = await Promise.all([
    borrador && gestiona ? previaCampana(actor, c.id) : Promise.resolve(null),
    borrador ? Promise.resolve(null) : resultadoDeCampana(actor, c.id),
    borrador && gestiona ? listarTiendasDelActor(actor) : Promise.resolve([]),
    borrador && gestiona ? leerParametrosCrm(actor) : Promise.resolve(null),
  ]);

  return (
    <div className="space-y-6">
      <Link href="/clientes/campanas" className="text-sm text-aspire-indigo hover:underline">
        ← Campañas
      </Link>
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">{c.nombre}</h1>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="estado-campana">
          {NOMBRE_ESTADO_CAMPANA[c.estado]}
          {c.lanzadaEn &&
            ` · lanzada el ${formatoFechaHora(c.lanzadaEn)}${c.lanzadaPorNombre ? ` por ${c.lanzadaPorNombre}` : ""}`}
          {c.hasta && ` · mide hasta el ${formatoFecha(c.hasta)}`}
          {` · tareas hasta el ${formatoFecha(c.venceEl)}`}
          {c.puntosRegalo !== null && ` · regalo de ${String(c.puntosRegalo)} puntos`}
        </p>
      </div>

      {lanzada === "1" && (
        <Mensaje estado={{ ok: "Campaña lanzada: las tareas ya están en «Tareas»." }} />
      )}
      {lanzada === "0" && <Mensaje estado={{ ok: "Esta campaña ya estaba lanzada." }} />}

      {previa && (
        <Tarjeta titulo="Si la lanzas hoy">
          <div className="space-y-3 text-sm" data-testid="previa-campana">
            <p>
              <span className="text-2xl font-bold tabular-nums">{previa.audiencia}</span>{" "}
              {previa.audiencia === 1 ? "cliente" : "clientes"}
              {previa.control > 0
                ? `: ${String(previa.audiencia - previa.control)} reciben la tarea y ${String(previa.control)} quedan de control (al azar).`
                : ". Con menos de 50 no hay grupo de control."}
            </p>
            {(previa.fueraPorOtraCampana > 0 || previa.fueraPorTareaPendiente > 0) && (
              <p className="text-muted-foreground">
                Quedan fuera {previa.fueraPorOtraCampana} por estar en otra campaña que se mide en
                las mismas fechas y {previa.fueraPorTareaPendiente} por tener otra tarea de campaña
                pendiente.
              </p>
            )}
            {previa.costoMaximo !== null && (
              <p>
                Costo máximo del regalo: <strong>{formatoSoles(previa.costoMaximo)}</strong> (
                {previa.inscritos} inscritos × {c.puntosRegalo} puntos × S/ {previa.valorPunto}). Al
                lanzar se descuenta el grupo de control.
              </p>
            )}
            <BotonAccion
              accion={accionLanzarCampana.bind(null, c.id)}
              variante="default"
              confirmar={`Se crearán las tareas${c.puntosRegalo !== null ? " y se abonarán los puntos de regalo" : ""}. Una campaña lanzada ya no se edita. ¿Lanzarla?`}
            >
              Lanzar campaña
            </BotonAccion>
          </div>
        </Tarjeta>
      )}

      {borrador && gestiona && parametros && (
        <Tarjeta titulo="Borrador">
          <FormularioCampana
            accion={accionEditarCampana.bind(null, c.id)}
            boton="Guardar cambios"
            campana={c}
            tiendas={tiendas}
            tope={parametros.puntosRegaloMax}
            hoy={diaEnLima(new Date())}
          />
          <div className="mt-6 border-t pt-4">
            <BotonAccion
              accion={accionEliminarCampana.bind(null, c.id)}
              variante="destructive"
              tamano="sm"
              confirmar="¿Eliminar este borrador?"
            >
              Eliminar borrador
            </BotonAccion>
          </div>
        </Tarjeta>
      )}

      {resultado && (
        <Tarjeta titulo="Resultado">
          <div className="space-y-4 text-sm" data-testid="resultado-campana">
            <p className="text-muted-foreground">
              Volvió = compró entre el {formatoFecha(resultado.desde)} y el{" "}
              {formatoFecha(resultado.hasta)}.{" "}
              {c.estado === "cerrada"
                ? "Resultado guardado al cerrar la campaña."
                : "Se calcula al abrir esta página."}
            </p>
            <table className="w-full max-w-2xl">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1">Grupo</th>
                  <th>Clientes</th>
                  <th>Volvieron</th>
                  <th>Tasa</th>
                  <th>Venta</th>
                  <th>Por cliente</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                <FilaGrupo nombre="Objetivo" g={resultado.objetivo} />
                {resultado.control ? (
                  <FilaGrupo nombre="Control" g={resultado.control} />
                ) : (
                  <tr className="border-t">
                    <td className="py-1">Control</td>
                    <td colSpan={5} className="text-muted-foreground">
                      Sin grupo de control (menos de 50 clientes).
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {resultado.diferencia !== null && (
              <p data-testid="diferencia-campana">
                Lo que hizo la campaña:{" "}
                <strong>
                  {resultado.diferencia.startsWith("-") ? "" : "+"}
                  {resultado.diferencia} puntos
                </strong>{" "}
                de tasa de vuelta frente al control.
              </p>
            )}
            <div>
              <p>
                Contactados: <strong>{resultado.contactados}</strong>
              </p>
              <ul className="ml-4 list-disc text-muted-foreground">
                {Object.entries(resultado.porResultado).map(([k, n]) => (
                  <li key={k}>
                    {NOMBRE_RESULTADO_CONTACTO[k as keyof typeof NOMBRE_RESULTADO_CONTACTO] ?? k}:{" "}
                    {n}
                  </li>
                ))}
              </ul>
            </div>
            {resultado.regalo && (
              <p>
                Regalo: {resultado.regalo.clientes} clientes × {resultado.regalo.puntosPorCliente}{" "}
                puntos = {resultado.regalo.puntosAbonados} puntos (
                {formatoSoles(resultado.regalo.costo)}); canjeados en la ventana:{" "}
                {resultado.regalo.puntosCanjeados}.
              </p>
            )}
            <a
              href={`/clientes/campanas/${c.id}/excel`}
              className="inline-block text-aspire-indigo hover:underline"
            >
              Descargar en Excel
            </a>
          </div>
        </Tarjeta>
      )}
    </div>
  );
}

function FilaGrupo({ nombre, g }: { nombre: string; g: GrupoMedido }) {
  return (
    <tr className="border-t">
      <td className="py-1">{nombre}</td>
      <td>{g.clientes}</td>
      <td>{g.volvieron}</td>
      <td>{g.tasa === null ? "—" : `${g.tasa} %`}</td>
      <td>{formatoSoles(g.venta)}</td>
      <td>{g.ventaPorCliente === null ? "—" : formatoSoles(g.ventaPorCliente)}</td>
    </tr>
  );
}
