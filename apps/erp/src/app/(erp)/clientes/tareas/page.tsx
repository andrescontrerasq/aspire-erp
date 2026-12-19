import {
  accesoTareas,
  listarTareas,
  personasParaAsignar,
  puedeEnAlgunLocal,
  type FilaTareaCrm,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_ORIGEN_TAREA, NOMBRE_RESULTADO_CONTACTO } from "@/componentes/nombres";
import { EtiquetaSegmento } from "@/componentes/segmento";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCerrarTarea, accionDescartarTarea, accionReasignarTarea } from "./acciones";
import { Filtros } from "@/componentes/filtros";

export const metadata: Metadata = { title: "Tareas" };

const fechaCorta = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});
/** Una fecha `AAAA-MM-DD` (día de Lima) en texto corto. */
const dia = (d: string) => fechaCorta.format(new Date(`${d}T12:00:00-05:00`));

const esquemaFiltros = z.object({
  vista: z.enum(["mias", "equipo"]).optional().catch(undefined),
  estado: z.enum(["pendiente", "hecha", "descartada"]).optional().catch(undefined),
  persona: z
    .union([z.uuid(), z.literal("sin_asignar")])
    .optional()
    .catch(undefined),
});

const NOMBRE_ESTADO = { pendiente: "Pendientes", hecha: "Hechas", descartada: "Descartadas" };

export default async function PaginaTareas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const acceso = accesoTareas(actor);
  if (!acceso.tareas) return <SinPermiso />;

  const f = esquemaFiltros.parse(await searchParams);
  const vista = acceso.equipo && f.vista === "equipo" ? "equipo" : "mias";
  const estado = f.estado ?? "pendiente";
  const [tareas, personas] = await Promise.all([
    listarTareas(actor, {
      vista,
      estado,
      asignadaA: vista === "equipo" ? (f.persona ?? null) : null,
    }),
    acceso.equipo ? personasParaAsignar(actor) : Promise.resolve([]),
  ]);
  const verFicha = puedeEnAlgunLocal(actor, "clientes.ver");

  const href = (cambios: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const todo = { vista, estado, persona: f.persona, ...cambios };
    for (const [k, v] of Object.entries(todo)) if (v) q.set(k, v);
    return `/clientes/tareas?${q.toString()}`;
  };
  const pestana = (activa: boolean) =>
    activa
      ? "border-b-2 border-aspire-indigo pb-1 font-semibold text-aspire-indigo"
      : "pb-1 text-muted-foreground hover:text-foreground";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Tareas</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Clientes a los que hay que escribir. Las vencidas van primero. Al cerrar una tarea queda
          registrado el contacto.
        </p>
      </div>

      {acceso.equipo && (
        <nav className="flex gap-6 text-sm" aria-label="Vista">
          <Link
            href={href({ vista: "mias", persona: undefined })}
            className={pestana(vista === "mias")}
          >
            Mis tareas
          </Link>
          <Link href={href({ vista: "equipo" })} className={pestana(vista === "equipo")}>
            Del equipo
          </Link>
        </nav>
      )}

      <Filtros className="md:gap-4">
        <input type="hidden" name="vista" value={vista} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={estado} className="w-40">
            {Object.entries(NOMBRE_ESTADO).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        {vista === "equipo" && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Persona</span>
            <Selector name="persona" defaultValue={f.persona ?? ""} className="w-52">
              <option value="">Todas</option>
              <option value="sin_asignar">Sin asignar</option>
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <button
          type="submit"
          className="h-10 rounded-md border px-4 text-sm font-medium hover:bg-muted"
        >
          Filtrar
        </button>
      </Filtros>

      <p className="text-sm text-muted-foreground" data-testid="total-tareas">
        {tareas.length === 1 ? "1 tarea" : `${String(tareas.length)} tareas`}
        {tareas.length >= 200 &&
          " (se muestran las primeras 200; filtra por persona para ver el resto)"}
      </p>

      {tareas.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {estado === "pendiente" ? "No hay tareas pendientes." : "No hay tareas con este filtro."}
        </p>
      ) : (
        <ul className="space-y-3">
          {tareas.map((t) => (
            <TarjetaTarea
              key={t.id}
              t={t}
              verFicha={verFicha}
              equipo={vista === "equipo"}
              personas={personas}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function TarjetaTarea({
  t,
  verFicha,
  equipo,
  personas,
}: {
  t: FilaTareaCrm;
  verFicha: boolean;
  equipo: boolean;
  personas: { id: string; nombre: string }[];
}) {
  const pendiente = t.estado === "pendiente";
  return (
    <li
      className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_auto]"
      data-testid="fila-tarea"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {verFicha ? (
            <Link
              href={`/clientes/${t.clienteId}`}
              className="font-semibold text-aspire-indigo hover:underline"
            >
              {t.clienteNombre}
            </Link>
          ) : (
            <span className="font-semibold">{t.clienteNombre}</span>
          )}
          {t.segmento && <EtiquetaSegmento segmento={t.segmento} />}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
            {NOMBRE_ORIGEN_TAREA[t.origen]}
          </span>
        </div>
        <p className="text-sm">{t.motivo}</p>
        <p
          className={`text-xs ${t.vencida ? "font-semibold text-destructive" : "text-muted-foreground"}`}
        >
          {pendiente
            ? `${t.vencida ? "Venció" : "Vence"} el ${dia(t.venceEl)}`
            : `Cerrada el ${t.cerradaEn ? fechaCorta.format(t.cerradaEn) : "—"}${t.aTiempo === false ? " (tarde)" : ""}`}
          {equipo && ` · ${t.asignadaNombre ?? "Sin asignar"}`}
          {t.localNombre && ` · ${t.localNombre}`}
        </p>
        {t.sinMarketing && (
          <p className="text-xs font-semibold text-destructive">
            No aceptó mensajes de marketing: escríbele solo por lo que pidió.
          </p>
        )}
        {pendiente &&
          (t.enlaceWhatsapp ? (
            <a
              href={t.enlaceWhatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex h-9 items-center rounded-md bg-aspire-verde px-4 text-sm font-semibold text-aspire-noche hover:opacity-90"
              data-testid="boton-whatsapp"
            >
              Escribir por WhatsApp
            </a>
          ) : (
            <p className="text-sm font-semibold text-destructive">Teléfono no apto para WhatsApp</p>
          ))}
      </div>
      {pendiente && (
        <div className="grid w-full gap-3 md:w-72">
          <FormularioAccion
            accion={accionCerrarTarea.bind(null, t.id)}
            boton="Cerrar tarea"
            tamano="sm"
            className="grid gap-2"
          >
            <Selector name="resultado" defaultValue="" aria-label="Resultado" required>
              <option value="" disabled>
                Resultado…
              </option>
              {Object.entries(NOMBRE_RESULTADO_CONTACTO).map(([valor, nombre]) => (
                <option key={valor} value={valor}>
                  {nombre}
                </option>
              ))}
            </Selector>
            <textarea
              name="nota"
              maxLength={300}
              rows={2}
              placeholder="Nota (opcional)"
              aria-label="Nota"
              className="rounded-md border bg-background px-3 py-2 text-sm"
            />
          </FormularioAccion>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Descartar</summary>
            <FormularioAccion
              accion={accionDescartarTarea.bind(null, t.id)}
              boton="Descartar tarea"
              variante="outline"
              tamano="sm"
              className="mt-2 grid gap-2"
            >
              <input
                name="motivo"
                minLength={5}
                maxLength={200}
                placeholder="Por qué se descarta"
                aria-label="Motivo del descarte"
                className="h-9 rounded-md border bg-background px-3 text-sm"
              />
            </FormularioAccion>
          </details>
          {equipo && (
            <FormularioAccion
              accion={accionReasignarTarea.bind(null, t.id)}
              boton="Reasignar"
              variante="outline"
              tamano="sm"
              className="grid gap-2"
            >
              <Selector
                name="asignadaA"
                defaultValue={t.asignadaA ?? ""}
                aria-label="Asignar a"
                className="h-9"
              >
                <option value="">Sin asignar</option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </Selector>
            </FormularioAccion>
          )}
        </div>
      )}
    </li>
  );
}
