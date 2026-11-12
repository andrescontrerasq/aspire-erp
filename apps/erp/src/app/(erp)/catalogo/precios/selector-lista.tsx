import type { ListaResumen } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Selector } from "@/componentes/campos";

/** Cambia la lista que se está editando (formulario GET: queda en la URL). */
export function SelectorLista({
  listas,
  actual,
  extra,
}: {
  listas: ListaResumen[];
  actual: string;
  extra?: Record<string, string>;
}) {
  return (
    <form className="flex flex-wrap items-end gap-3" aria-label="Lista de precios">
      {Object.entries(extra ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Lista</span>
        <Selector name="lista" defaultValue={actual} className="w-64">
          {listas
            .filter((l) => l.activo)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.nombre}
                {l.tipo === "cliente" ? " · especial" : ""}
              </option>
            ))}
        </Selector>
      </label>
      <Button type="submit" variant="outline">
        Ver
      </Button>
    </form>
  );
}

/** La lista pedida en la URL si existe y está activa; si no, la base. */
export function elegirLista(listas: ListaResumen[], pedida: string | undefined): ListaResumen {
  const activa = listas.find((l) => l.id === pedida && l.activo);
  const base = listas.find((l) => l.tipo === "base");
  const elegida = activa ?? base;
  if (!elegida) throw new Error("No existe la lista base: corre pnpm db:seed.");
  return elegida;
}
