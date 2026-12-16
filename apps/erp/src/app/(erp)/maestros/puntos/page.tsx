import { leerParametrosPuntos, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarParametrosPuntos } from "./acciones";

export const metadata: Metadata = { title: "Parámetros de puntos" };

const CAMPOS = [
  ["puntosPorSol", "Puntos por cada sol pagado", "numeric"],
  ["valorPunto", "Valor de un punto (S/)", "decimal"],
  ["minimoCanje", "Mínimo de puntos para canjear", "numeric"],
  ["multiploCanje", "Se canjea de (puntos en puntos)", "numeric"],
  ["topePorcentaje", "Tope del canje (% de los productos)", "numeric"],
  ["diasDisponible", "Días para que lo ganado se pueda usar", "numeric"],
  ["diasVencer", "Días sin comprar para que venzan", "numeric"],
  ["diasAviso", "Días antes de vencer para avisar por correo", "numeric"],
] as const;

export default async function PaginaParametrosPuntos() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "puntos.parametros")) return <SinPermiso />;
  const { vigentes, historial } = await leerParametrosPuntos(actor);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Parámetros de puntos</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Cuánto se gana, cuánto vale un punto y cuándo vencen. Guardar crea una versión nueva y la
          anterior queda en el historial: lo ganado usa los valores del día de la venta y el canje,
          los del día en que se canjea. El múltiplo de canje debe valer un múltiplo de S/ 0.10.
        </p>
      </div>
      <Tarjeta>
        <FormularioAccion
          accion={accionGuardarParametrosPuntos}
          boton="Guardar parámetros"
          confirmar="Los nuevos valores rigen desde ahora para todas las tiendas, el chat y la web. ¿Guardar?"
          className="grid max-w-3xl gap-4 sm:grid-cols-2"
        >
          {CAMPOS.map(([campo, etiqueta, modo]) => (
            <Campo key={campo} id={campo} etiqueta={etiqueta}>
              <Input
                id={campo}
                name={campo}
                inputMode={modo}
                defaultValue={String(vigentes[campo])}
                className="w-32"
              />
            </Campo>
          ))}
        </FormularioAccion>
      </Tarjeta>
      {historial.length > 0 && (
        <Tarjeta titulo="Historial">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="historial-puntos">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-semibold">Vigencia</th>
                  <th className="py-2 pr-4 font-semibold">Gana</th>
                  <th className="py-2 pr-4 font-semibold">Punto</th>
                  <th className="py-2 pr-4 font-semibold">Canje</th>
                  <th className="py-2 pr-4 font-semibold">Tope</th>
                  <th className="py-2 pr-4 font-semibold">Plazos (días)</th>
                  <th className="py-2 font-semibold">Quién</th>
                </tr>
              </thead>
              <tbody>
                {historial.map((h) => (
                  <tr key={h.vigenteDesde.toISOString()} className="border-b last:border-0">
                    <td className="py-2 pr-4">
                      Desde {formatoFechaHora(h.vigenteDesde)}
                      {h.vigenteHasta ? ` hasta ${formatoFechaHora(h.vigenteHasta)}` : " (vigente)"}
                    </td>
                    <td className="py-2 pr-4 whitespace-nowrap">{h.puntosPorSol} por sol</td>
                    <td className="py-2 pr-4 whitespace-nowrap">S/ {h.valorPunto}</td>
                    <td className="py-2 pr-4">
                      desde {h.minimoCanje}, de {h.multiploCanje} en {h.multiploCanje}
                    </td>
                    <td className="py-2 pr-4">{h.topePorcentaje} %</td>
                    <td className="py-2 pr-4">
                      usar {h.diasDisponible} · vencer {h.diasVencer} · aviso {h.diasAviso}
                    </td>
                    <td className="py-2">{h.creadoPor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Tarjeta>
      )}
    </div>
  );
}
