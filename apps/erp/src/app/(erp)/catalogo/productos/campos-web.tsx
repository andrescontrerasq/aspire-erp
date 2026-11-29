import { Campo, Selector } from "@/componentes/campos";

// Lo que el ERP dice del producto para la tienda (docs/modulos/tienda.md, 4.1b): a quién va
// dirigido y para qué deportes. La tienda decide cómo se ve.

const ETIQUETA_PUBLICO = {
  hombre: "Hombre",
  mujer: "Mujer",
  nino: "Niño",
  nina: "Niña",
  unisex: "Unisex",
} as const;

export interface DeporteOpcion {
  id: string;
  nombre: string;
  activo: boolean;
}

/**
 * «Público» y «Deportes» del producto. Un deporte desactivado solo se muestra si el producto ya
 * lo tiene, para que guardar no se lo quite sin querer.
 */
export function CamposWeb({
  deportes,
  seleccionados = [],
  publico = "unisex",
}: {
  deportes: readonly DeporteOpcion[];
  seleccionados?: readonly string[];
  publico?: keyof typeof ETIQUETA_PUBLICO;
}) {
  const visibles = deportes.filter((d) => d.activo || seleccionados.includes(d.id));
  return (
    <>
      <Campo id="publico" etiqueta="Público" ayuda="A quién va dirigido en la tienda web.">
        <Selector id="publico" name="publico" defaultValue={publico} className="sm:w-56">
          {Object.entries(ETIQUETA_PUBLICO).map(([valor, nombre]) => (
            <option key={valor} value={valor}>
              {nombre}
            </option>
          ))}
        </Selector>
      </Campo>
      <fieldset className="space-y-2" data-testid="deportes-producto">
        <legend className="text-sm font-semibold">Deportes (opcional)</legend>
        {visibles.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay deportes: créalos en Categorías y tallas.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {visibles.map((d) => (
              <label
                key={d.id}
                className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm"
              >
                <input
                  type="checkbox"
                  name="deporteIds"
                  value={d.id}
                  defaultChecked={seleccionados.includes(d.id)}
                  className="size-4 accent-aspire-azul"
                />
                {d.nombre}
                {!d.activo && <span className="text-xs text-muted-foreground">(inactivo)</span>}
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </>
  );
}
