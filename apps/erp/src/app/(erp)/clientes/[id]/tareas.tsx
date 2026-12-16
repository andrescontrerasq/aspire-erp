import {
  accesoTareas,
  diaEnLima,
  listarTareas,
  personasParaAsignar,
  type Actor,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import Link from "next/link";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_ORIGEN_TAREA } from "@/componentes/nombres";
import { accionCrearTarea } from "../tareas/acciones";

const fechaCorta = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});
const dia = (d: string) => fechaCorta.format(new Date(`${d}T12:00:00-05:00`));

const NOMBRE_ESTADO = { pendiente: "Pendiente", hecha: "Hecha", descartada: "Descartada" };

/** Bloque «Tareas» de la ficha (crm.md, sección 13.10): las del cliente y «Crear tarea». */
export async function TareasDeCliente({
  actor,
  id,
  activo,
}: {
  actor: Actor;
  id: string;
  activo: boolean;
}) {
  const acceso = accesoTareas(actor);
  if (!acceso.tareas) return null;
  const vista = acceso.equipo ? "equipo" : "mias";
  const [pendientes, hechas, descartadas, personas] = await Promise.all([
    listarTareas(actor, { vista, estado: "pendiente", clienteId: id }),
    listarTareas(actor, { vista, estado: "hecha", clienteId: id }),
    listarTareas(actor, { vista, estado: "descartada", clienteId: id }),
    acceso.equipo ? personasParaAsignar(actor) : Promise.resolve([]),
  ]);
  const tareas = [...pendientes, ...hechas, ...descartadas];

  return (
    <Tarjeta titulo="Tareas">
      <div className="space-y-4" data-testid="tareas-cliente">
        {tareas.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay tareas para este cliente.</p>
        ) : (
          <ul className="divide-y text-sm">
            {tareas.map((t) => (
              <li key={t.id} className="flex flex-wrap items-baseline gap-x-3 py-2">
                <span className="font-medium">{t.motivo}</span>
                <span className="text-xs text-muted-foreground">
                  {NOMBRE_ORIGEN_TAREA[t.origen]} · {NOMBRE_ESTADO[t.estado]}
                  {t.estado === "pendiente"
                    ? ` · vence el ${dia(t.venceEl)}`
                    : t.cerradaEn && ` · ${fechaCorta.format(t.cerradaEn)}`}
                  {acceso.equipo && ` · ${t.asignadaNombre ?? "Sin asignar"}`}
                </span>
                {t.vencida && (
                  <span className="text-xs font-semibold text-destructive">Vencida</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {pendientes.length > 0 && (
          <Link href="/clientes/tareas" className="text-sm text-aspire-indigo hover:underline">
            Ir a mis tareas
          </Link>
        )}
        {activo && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-aspire-indigo">
              Crear tarea
            </summary>
            <FormularioAccion
              accion={accionCrearTarea.bind(null, id)}
              boton="Crear tarea"
              limpiar
              className="mt-3 grid max-w-xl gap-3"
            >
              <Campo id="tarea-motivo" etiqueta="Motivo">
                <Input
                  id="tarea-motivo"
                  name="motivo"
                  maxLength={200}
                  placeholder="Por ejemplo: avisar que llegó la talla 42"
                />
              </Campo>
              <Campo id="tarea-vence" etiqueta="Fecha límite">
                <Input
                  id="tarea-vence"
                  name="venceEl"
                  type="date"
                  min={diaEnLima(new Date())}
                  className="w-48"
                />
              </Campo>
              {acceso.equipo && (
                <Campo id="tarea-para" etiqueta="Para">
                  <Selector id="tarea-para" name="asignadaA" defaultValue="" className="w-64">
                    <option value="">Para mí</option>
                    {personas
                      .filter((p) => p.id !== actor.id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre}
                        </option>
                      ))}
                  </Selector>
                </Campo>
              )}
            </FormularioAccion>
          </details>
        )}
      </div>
    </Tarjeta>
  );
}
