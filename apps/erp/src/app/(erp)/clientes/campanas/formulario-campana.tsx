import { SEGMENTOS_CRM, type CampanaCrm } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { Campo, Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { NOMBRE_CANAL_VENTA, NOMBRE_ROL_TAREA, NOMBRE_SEGMENTO } from "@/componentes/nombres";
import type { ResultadoAccion } from "@/servidor/acciones";

/** Formulario del borrador de una campaña (crm.md, S14). */
export function FormularioCampana({
  accion,
  boton,
  campana,
  tiendas,
  tope,
  hoy,
}: {
  accion: (previo: ResultadoAccion, formulario: FormData) => Promise<ResultadoAccion>;
  boton: string;
  campana?: CampanaCrm;
  tiendas: { id: string; nombre: string }[];
  /** S20: tope de puntos de regalo por cliente. */
  tope: number;
  hoy: string;
}) {
  const f = campana?.filtros;
  return (
    <FormularioAccion accion={accion} boton={boton} className="grid max-w-2xl gap-4">
      <Campo id="campana-nombre" etiqueta="Nombre">
        <Input
          id="campana-nombre"
          name="nombre"
          maxLength={80}
          defaultValue={campana?.nombre ?? ""}
          placeholder="Por ejemplo: En riesgo, San Miguel"
        />
      </Campo>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1 font-semibold">Segmento (vacío = todos)</legend>
        {SEGMENTOS_CRM.map((s) => (
          <label key={s} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              name="segmento"
              value={s}
              defaultChecked={f?.segmentos.includes(s) ?? false}
              className="size-4"
            />
            {NOMBRE_SEGMENTO[s]}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Tienda principal</span>
          <Selector name="localId" defaultValue={f?.localId ?? ""} className="w-44">
            <option value="">Todas</option>
            {tiendas.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Canal principal</span>
          <Selector name="canal" defaultValue={f?.canal ?? ""} className="w-40">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_CANAL_VENTA).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Tipo</span>
          <Selector name="tipo" defaultValue={f?.tipo ?? "persona"} className="w-36">
            <option value="persona">Personas</option>
            <option value="empresa">Empresas</option>
            <option value="todos">Todos</option>
          </Selector>
        </label>
      </div>
      <Campo
        id="campana-plantilla"
        etiqueta="Mensaje"
        ayuda="{nombre} = primer nombre, {tienda} = su tienda, {puntos} = los puntos de regalo (si hay)."
      >
        <textarea
          id="campana-plantilla"
          name="plantilla"
          rows={3}
          maxLength={1000}
          defaultValue={campana?.plantilla ?? "Hola {nombre}, te esperamos en {tienda}."}
          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
        />
      </Campo>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1 font-semibold">Reciben las tareas</legend>
        {Object.entries(NOMBRE_ROL_TAREA).map(([valor, nombre]) => (
          <label key={valor} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              name="roles"
              value={valor}
              defaultChecked={
                campana ? campana.roles.includes(valor as never) : valor !== "encargada"
              }
              className="size-4"
            />
            {nombre}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-4">
        <Campo id="campana-vence" etiqueta="Fecha límite de las tareas">
          <Input
            id="campana-vence"
            name="venceEl"
            type="date"
            min={hoy}
            defaultValue={campana?.venceEl ?? ""}
            className="w-48"
          />
        </Campo>
        <Campo id="campana-ventana" etiqueta="Medir durante (días)" ayuda="De 7 a 90.">
          <Input
            id="campana-ventana"
            name="ventanaDias"
            type="number"
            min={7}
            max={90}
            defaultValue={campana?.ventanaDias ?? 30}
            className="w-32"
          />
        </Campo>
        <Campo
          id="campana-regalo"
          etiqueta="Puntos de regalo (opcional)"
          ayuda={`De 1 a ${String(tope)} por cliente; solo a inscritos.`}
        >
          <Input
            id="campana-regalo"
            name="puntosRegalo"
            type="number"
            min={1}
            max={tope}
            defaultValue={campana?.puntosRegalo ?? ""}
            className="w-32"
          />
        </Campo>
      </div>
    </FormularioAccion>
  );
}
