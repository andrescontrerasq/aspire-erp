import { Input } from "@aspire/ui/input";
import { Campo } from "@/componentes/campos";

export const NOMBRE_TIPO_ZONA = {
  lima_callao: "Lima y Callao",
  provincias: "Provincias",
} as const;

/** Tarifa, envío gratis y plazo: los mismos campos al crear la zona y al cambiar su tarifa. */
export function CamposTarifa({
  inicial,
}: {
  inicial?: { tarifa: string; envioGratisDesde: string | null; diasMin: number; diasMax: number };
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="tarifa" etiqueta="Tarifa (S/, con IGV)" ayuda="En múltiplos de S/ 0.10.">
          <Input
            id="tarifa"
            name="tarifa"
            inputMode="decimal"
            maxLength={10}
            defaultValue={inicial?.tarifa}
          />
        </Campo>
        <Campo
          id="envioGratisDesde"
          etiqueta="Envío gratis desde (S/)"
          ayuda="Total de productos ya con cupón. Vacío: nunca es gratis por monto."
        >
          <Input
            id="envioGratisDesde"
            name="envioGratisDesde"
            inputMode="decimal"
            maxLength={10}
            defaultValue={inicial?.envioGratisDesde ?? ""}
          />
        </Campo>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="diasMin" etiqueta="Llega en, como mínimo (días hábiles)">
          <Input
            id="diasMin"
            name="diasMin"
            inputMode="numeric"
            maxLength={2}
            defaultValue={inicial?.diasMin}
          />
        </Campo>
        <Campo id="diasMax" etiqueta="Como máximo (días hábiles)" ayuda="De 1 a 30.">
          <Input
            id="diasMax"
            name="diasMax"
            inputMode="numeric"
            maxLength={2}
            defaultValue={inicial?.diasMax}
          />
        </Campo>
      </div>
    </>
  );
}
