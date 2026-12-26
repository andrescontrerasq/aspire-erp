import { listarEsquemas, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { mesVecino } from "../../fechas";
import { accionAnularEsquema, accionGuardarEsquema } from "../acciones";
import { textoPorcentaje } from "../formatos";

export const metadata: Metadata = { title: "Esquema de comisión" };

// Esquema y tasas (comisiones.md, sección 6; CM-P1). Solo el admin. Un esquema nuevo vale desde un
// mes que aún no empieza; los meses cerrados conservan el suyo.
export default async function PaginaEsquemaComision() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "comisiones.esquema")) return <SinPermiso />;
  const esquemas = await listarEsquemas(actor);
  const hoy = hoyLima();
  const primero = esquemas.every((e) => e.anulado);
  const mesSugerido = primero ? hoy.slice(0, 7) : mesVecino(hoy.slice(0, 7), 1);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/personal/comisiones" className="text-sm text-muted-foreground hover:underline">
          ← Comisiones
        </Link>
        <h1 className="mt-1 font-display text-2xl font-bold text-aspire-azul">
          Esquema de comisión
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          La tasa del tramo alcanzado se aplica a toda la venta neta del mes (sin IGV). Sin meta, la
          vendedora gana la tasa base. La venta en liquidación comisiona con el factor indicado.
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Desde</th>
              <th className="px-3 py-2 text-right">Tasa base</th>
              <th className="px-3 py-2">Tramos por cumplimiento de la meta</th>
              <th className="px-3 py-2 text-right">Liquidación</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {esquemas.map((e) => (
              <tr
                key={e.id}
                className={e.anulado ? "border-b text-muted-foreground line-through" : "border-b"}
                data-testid={`esquema-${e.vigenteDesde}`}
              >
                <td className="px-3 py-2">{formatoFecha(e.vigenteDesde)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{textoPorcentaje(e.tasaBase)}</td>
                <td className="px-3 py-2">
                  {e.tramos.length === 0
                    ? "Sin tramos"
                    : e.tramos
                        .map(
                          (t) =>
                            `${textoPorcentaje(t.tasa)} desde el ${textoPorcentaje(t.desdeCumplimiento)}`,
                        )
                        .join(" · ")}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">× {e.factorLiquidacion}</td>
                <td className="px-3 py-2 text-right">
                  {!e.anulado && e.vigenteDesde > hoy && (
                    <BotonAccion
                      accion={accionAnularEsquema.bind(null, e.id)}
                      variante="outline"
                      tamano="sm"
                      confirmar="¿Anular este esquema? Sigue valiendo el anterior."
                    >
                      Anular
                    </BotonAccion>
                  )}
                </td>
              </tr>
            ))}
            {esquemas.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  Aún no hay esquema: sin él no se calculan comisiones.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Tarjeta titulo="Nuevo esquema">
        <p className="mb-4 text-sm text-muted-foreground">
          {primero
            ? "El primero puede empezar este mes."
            : "Vale desde el mes que indiques (uno que aún no empieza) y reemplaza al anterior desde entonces."}{" "}
          Los números sugeridos son los aprobados de arranque (CM-P1). Hasta 3 tramos; deja vacíos
          los que no uses.
        </p>
        <FormularioAccion
          accion={accionGuardarEsquema}
          boton="Guardar esquema"
          confirmar="¿Guardar este esquema? Las vendedoras verán estas tasas en «Mi comisión»."
          className="grid max-w-2xl gap-4"
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <Campo id="vigenteDesde" etiqueta="Vale desde (mes)">
              <Input
                id="vigenteDesde"
                name="vigenteDesde"
                type="month"
                defaultValue={mesSugerido}
              />
            </Campo>
            <Campo id="tasaBase" etiqueta="Tasa base (%)">
              <Input id="tasaBase" name="tasaBase" inputMode="decimal" defaultValue="1" />
            </Campo>
            <Campo
              id="factorLiquidacion"
              etiqueta="Factor en liquidación"
              ayuda="0.5 = mitad de la tasa"
            >
              <Input
                id="factorLiquidacion"
                name="factorLiquidacion"
                inputMode="decimal"
                defaultValue="0.5"
              />
            </Campo>
          </div>
          {[1, 2, 3].map((n) => (
            <div key={n} className="grid gap-4 sm:grid-cols-3">
              <Campo id={`desde-${n}`} etiqueta={`Tramo ${n}: desde (% de la meta)`}>
                <Input
                  id={`desde-${n}`}
                  name={`desde-${n}`}
                  inputMode="decimal"
                  defaultValue={n === 1 ? "100" : n === 2 ? "120" : ""}
                />
              </Campo>
              <Campo id={`tasa-${n}`} etiqueta={`Tramo ${n}: tasa (%)`}>
                <Input
                  id={`tasa-${n}`}
                  name={`tasa-${n}`}
                  inputMode="decimal"
                  defaultValue={n === 1 ? "1.5" : n === 2 ? "2" : ""}
                />
              </Campo>
            </div>
          ))}
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
