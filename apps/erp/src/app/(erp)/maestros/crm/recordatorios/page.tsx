import {
  listarCategorias,
  listarMarcas,
  listarRecordatorios,
  listarTiendasDelActor,
  puedeEnAlgunLocal,
  type RecordatorioCrm,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_ROL_TAREA } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { NavegacionCrm } from "../navegacion";
import {
  accionCorrerRecordatorio,
  accionCrearRecordatorio,
  accionEditarRecordatorio,
  accionEstadoRecordatorio,
} from "./acciones";

export const metadata: Metadata = { title: "Recordatorios de temporada" };

const MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "setiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

interface Opciones {
  categorias: { id: string; nombre: string }[];
  marcas: { id: string; nombre: string }[];
  tiendas: { id: string; nombre: string }[];
}

export default async function PaginaRecordatorios() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "crm.recordatorios")) return <SinPermiso />;
  const [recordatorios, arbol, marcas, tiendas] = await Promise.all([
    listarRecordatorios(actor),
    listarCategorias(actor),
    listarMarcas(actor),
    listarTiendasDelActor(actor),
  ]);
  const categorias = arbol.flatMap((r) => [
    { id: r.id, nombre: r.nombre },
    ...r.hijas.map((h) => ({ id: h.id, nombre: `${r.nombre} › ${h.nombre}` })),
  ]);
  const opciones: Opciones = {
    categorias,
    marcas: marcas.filter((m) => m.activo),
    tiendas,
  };
  const nombre = new Map([...categorias, ...marcas].map((x) => [x.id, x.nombre]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Parámetros del CRM</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Un recordatorio crea, cada año en la fecha de aviso, una tarea para escribir a quienes
          compraron esas categorías o marcas en la temporada (en alguno de los dos años anteriores).
        </p>
      </div>
      <NavegacionCrm activa="recordatorios" />

      {recordatorios.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Todavía no hay recordatorios.
        </p>
      ) : (
        <div className="space-y-4">
          {recordatorios.map((r) => (
            <Tarjeta key={r.id} titulo={r.nombre}>
              <div className="space-y-3 text-sm" data-testid="fila-recordatorio">
                <p className="text-muted-foreground">
                  {r.activo ? "Activo" : "Desactivado"} · compras de {MESES[r.mesDesde - 1]} a{" "}
                  {MESES[r.mesHasta - 1]} · aviso el {r.avisoDia} de {MESES[r.avisoMes - 1]} ·{" "}
                  {[...r.categorias, ...r.marcas].map((id) => nombre.get(id) ?? "—").join(", ")}
                </p>
                {r.corridas.length > 0 && (
                  <p className="text-muted-foreground">
                    Corrió:{" "}
                    {r.corridas
                      .map((c) => `${String(c.anio)} (${String(c.tareas)} tareas)`)
                      .join(", ")}
                  </p>
                )}
                <div className="flex flex-wrap gap-3">
                  {r.activo && (
                    <BotonAccion
                      accion={accionCorrerRecordatorio.bind(null, r.id)}
                      variante="outline"
                      tamano="sm"
                      confirmar="Se crearán ahora las tareas de este año (una sola vez por año). ¿Correrlo?"
                    >
                      Correr ahora
                    </BotonAccion>
                  )}
                  <BotonAccion
                    accion={accionEstadoRecordatorio.bind(null, r.id, !r.activo)}
                    variante="outline"
                    tamano="sm"
                  >
                    {r.activo ? "Desactivar" : "Activar"}
                  </BotonAccion>
                </div>
                <details>
                  <summary className="cursor-pointer font-semibold text-aspire-indigo">
                    Editar
                  </summary>
                  <div className="mt-3">
                    <FormularioRecordatorio
                      accion={accionEditarRecordatorio.bind(null, r.id)}
                      boton="Guardar cambios"
                      r={r}
                      opciones={opciones}
                    />
                  </div>
                </details>
              </div>
            </Tarjeta>
          ))}
        </div>
      )}

      <Tarjeta titulo="Nuevo recordatorio">
        <FormularioRecordatorio
          accion={accionCrearRecordatorio}
          boton="Crear recordatorio"
          opciones={opciones}
        />
      </Tarjeta>
    </div>
  );
}

function SelectorMes({ name, valor }: { name: string; valor?: number }) {
  return (
    <Selector
      name={name}
      defaultValue={valor ? String(valor) : ""}
      className="w-36"
      aria-label={name}
    >
      <option value="" disabled>
        Mes…
      </option>
      {MESES.map((m, i) => (
        <option key={m} value={String(i + 1)}>
          {m}
        </option>
      ))}
    </Selector>
  );
}

function FormularioRecordatorio({
  accion,
  boton,
  r,
  opciones,
}: {
  accion: Parameters<typeof FormularioAccion>[0]["accion"];
  boton: string;
  r?: RecordatorioCrm;
  opciones: Opciones;
}) {
  const sufijo = r?.id ?? "nuevo";
  return (
    <FormularioAccion accion={accion} boton={boton} className="grid max-w-3xl gap-4">
      <Campo id={`rec-nombre-${sufijo}`} etiqueta="Nombre">
        <Input
          id={`rec-nombre-${sufijo}`}
          name="nombre"
          maxLength={80}
          defaultValue={r?.nombre ?? ""}
          placeholder="Por ejemplo: Vuelta al cole"
        />
      </Campo>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo
          id={`rec-categorias-${sufijo}`}
          etiqueta="Categorías"
          ayuda="Ctrl o Cmd para elegir varias."
        >
          <select
            id={`rec-categorias-${sufijo}`}
            name="categorias"
            multiple
            size={6}
            defaultValue={r?.categorias ?? []}
            className="w-full rounded-md border bg-background p-2 text-sm"
          >
            {opciones.categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </Campo>
        <Campo id={`rec-marcas-${sufijo}`} etiqueta="Marcas">
          <select
            id={`rec-marcas-${sufijo}`}
            name="marcas"
            multiple
            size={6}
            defaultValue={r?.marcas ?? []}
            className="w-full rounded-md border bg-background p-2 text-sm"
          >
            {opciones.marcas.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nombre}
              </option>
            ))}
          </select>
        </Campo>
      </div>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <span className="font-semibold">Compras de</span>
        <SelectorMes name="mesDesde" valor={r?.mesDesde} />
        <span className="font-semibold">a</span>
        <SelectorMes name="mesHasta" valor={r?.mesHasta} />
      </div>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <span className="font-semibold">Aviso el día</span>
        <Input
          name="avisoDia"
          inputMode="numeric"
          aria-label="Día del aviso"
          defaultValue={r ? String(r.avisoDia) : ""}
          className="w-20"
        />
        <span className="font-semibold">de</span>
        <SelectorMes name="avisoMes" valor={r?.avisoMes} />
        <span className="font-semibold">con</span>
        <Input
          name="diasParaHacer"
          inputMode="numeric"
          aria-label="Días para hacerla"
          defaultValue={String(r?.diasParaHacer ?? 14)}
          className="w-20"
        />
        <span className="font-semibold">días para hacerla</span>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1 font-semibold">Reciben las tareas</legend>
        {Object.entries(NOMBRE_ROL_TAREA).map(([valor, nombre]) => (
          <label key={valor} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              name="roles"
              value={valor}
              defaultChecked={r ? r.roles.includes(valor as never) : valor !== "encargada"}
              className="size-4"
            />
            {nombre}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Solo clientes de la tienda</span>
        <Selector name="localId" defaultValue={r?.localId ?? ""} className="w-48">
          <option value="">Todas</option>
          {opciones.tiendas.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nombre}
            </option>
          ))}
        </Selector>
      </label>
      <Campo
        id={`rec-plantilla-${sufijo}`}
        etiqueta="Mensaje"
        ayuda="{nombre} = primer nombre, {tienda} = su tienda principal."
      >
        <textarea
          id={`rec-plantilla-${sufijo}`}
          name="plantilla"
          rows={3}
          maxLength={1000}
          defaultValue={
            r?.plantilla ??
            "Hola {nombre}, ya llegó la nueva temporada a {tienda}. ¿Te separamos tu talla?"
          }
          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
        />
      </Campo>
    </FormularioAccion>
  );
}
