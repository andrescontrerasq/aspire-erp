import { aTexto, monto, obtenerPoliticaLiberacion, puedeEnAlgunLocal, sumar } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarLiberacion } from "../acciones";

export const metadata: Metadata = { title: "Liberación de compras" };

export default async function PaginaLiberacion() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) return <SinPermiso />;
  const politica = await obtenerPoliticaLiberacion(actor);
  const desdeNivel2 = aTexto(sumar(monto(politica.limiteNivel1), monto("0.01")));
  const filas = [
    {
      total: `Hasta ${formatoSoles(politica.limiteNivel1)}`,
      cuantas: 1,
      quien: "Operaciones (gerencia, si la creó operaciones)",
    },
    {
      total: `De ${formatoSoles(desdeNivel2)} a ${formatoSoles(politica.limiteNivel2)}`,
      cuantas: 2,
      quien: "Operaciones y una persona de gerencia",
    },
    {
      total: `Más de ${formatoSoles(politica.limiteNivel2)}`,
      cuantas: 3,
      quien: "Operaciones y dos personas distintas de gerencia",
    },
  ];

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Liberación de compras</h1>

      <Tarjeta titulo="Vigente">
        <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
          Toda compra se libera antes de valer: la orden, antes de emitirse; la compra sin orden,
          antes de entrar al stock. Cuántas liberaciones necesita depende de su total con IGV.
          Gerencia es el admin y el gerente. Nadie libera una compra que creó.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full max-w-2xl text-sm" data-testid="tabla-liberacion">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-semibold">Total de la compra</th>
                <th className="py-2 pr-4 text-center font-semibold">Liberaciones</th>
                <th className="py-2 font-semibold">Quién</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.cuantas} className="border-b last:border-0">
                  <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{f.total}</td>
                  <td className="py-2 pr-4 text-center tabular-nums">{f.cuantas}</td>
                  <td className="py-2">{f.quien}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tarjeta>

      <Tarjeta titulo="Cambiar los montos">
        <p className="mb-5 max-w-2xl text-sm text-muted-foreground">
          El cambio rige para las compras que se envíen a liberación desde ahora. Las que ya esperan
          su liberación siguen con los montos con que entraron. Queda en la auditoría.
        </p>
        <FormularioAccion accion={accionGuardarLiberacion} boton="Guardar montos">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo
              id="limiteNivel1"
              etiqueta="Una liberación hasta (S/)"
              ayuda="Total con IGV. Por encima se piden dos."
            >
              <Input
                id="limiteNivel1"
                name="limiteNivel1"
                inputMode="decimal"
                defaultValue={politica.limiteNivel1}
              />
            </Campo>
            <Campo
              id="limiteNivel2"
              etiqueta="Dos liberaciones hasta (S/)"
              ayuda="Total con IGV. Por encima se piden tres."
            >
              <Input
                id="limiteNivel2"
                name="limiteNivel2"
                inputMode="decimal"
                defaultValue={politica.limiteNivel2}
              />
            </Campo>
          </div>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
