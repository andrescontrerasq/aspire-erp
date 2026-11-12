import { Selector } from "@/componentes/campos";
import type { OpcionCategoria } from "../opciones";

export function SelectorCategoria({
  opciones,
  valor,
}: {
  opciones: OpcionCategoria[];
  valor?: string;
}) {
  return (
    <Selector id="categoriaId" name="categoriaId" defaultValue={valor ?? ""}>
      <option value="">Elige…</option>
      {opciones.map((g) =>
        g.grupo === null ? (
          g.opciones.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nombre}
            </option>
          ))
        ) : (
          <optgroup key={g.grupo} label={g.grupo}>
            {g.opciones.map((o) => (
              <option key={o.id} value={o.id}>
                {o.nombre}
              </option>
            ))}
          </optgroup>
        ),
      )}
    </Selector>
  );
}
