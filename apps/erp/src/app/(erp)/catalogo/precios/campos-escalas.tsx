import type { FilaEscala } from "@aspire/core";
import { Input } from "@aspire/ui/input";

const MAX_ESCALAS = 4;

/**
 * Hasta 4 filas "desde N unidades → precio con IGV". La primera trae cantidad 1.
 * Las filas vacías se ignoran; una fila con solo cantidad o solo precio es un error.
 */
export function CamposEscalas({ valores, prefijo }: { valores: FilaEscala[]; prefijo: string }) {
  const filas = Array.from({ length: MAX_ESCALAS }, (_, i) => valores[i]);
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-[6rem_8rem] gap-2 text-xs font-semibold text-muted-foreground">
        <span>Desde (unid.)</span>
        <span>Precio con IGV</span>
      </div>
      {filas.map((fila, i) => (
        <div key={i} className="grid grid-cols-[6rem_8rem] gap-2">
          <Input
            name={`cantidad_${String(i)}`}
            aria-label={`${prefijo}: desde cuántas unidades, escala ${String(i + 1)}`}
            inputMode="numeric"
            defaultValue={fila ? String(fila.cantidadMinima) : i === 0 ? "1" : ""}
            className="h-8"
          />
          <Input
            name={`precio_${String(i)}`}
            aria-label={`${prefijo}: precio con IGV, escala ${String(i + 1)}`}
            inputMode="decimal"
            placeholder={i === 0 ? "59.90" : ""}
            defaultValue={fila?.precio ?? ""}
            className="h-8"
          />
        </div>
      ))}
    </div>
  );
}
