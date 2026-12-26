import { listarFeriados, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCambiarFeriado, accionGuardarFeriado } from "../acciones";

export const metadata: Metadata = { title: "Feriados" };

// Feriados nacionales del año (trabajador.md, AS-P9). No cambian el horario: el resumen solo
// informa las horas trabajadas en feriado para el contador.
export default async function PaginaFeriados({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "personal.fichas")) return <SinPermiso />;
  const pedido = (await searchParams).anio;
  const anio =
    typeof pedido === "string" && /^\d{4}$/.test(pedido)
      ? Number(pedido)
      : Number(hoyLima().slice(0, 4));
  const feriados = await listarFeriados(`${anio}-01-01`, `${anio}-12-31`);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Feriados {anio}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          La tienda abre igual: el resumen de asistencia marca las horas trabajadas en feriado y el
          pago lo calcula el contador. Un feriado inactivo ya no cuenta.
        </p>
        <nav className="mt-3 flex gap-3 text-sm">
          <Link href={`/personal/feriados?anio=${anio - 1}`} className="hover:underline">
            ← {anio - 1}
          </Link>
          <Link href={`/personal/feriados?anio=${anio + 1}`} className="hover:underline">
            {anio + 1} →
          </Link>
        </nav>
      </div>

      <div className="space-y-2">
        {feriados.map((f) => (
          <div
            key={f.id}
            className="rounded-xl border bg-card p-3"
            data-testid={`feriado-${f.dia}`}
          >
            <FormularioAccion
              accion={accionCambiarFeriado.bind(null, f.id)}
              boton="Guardar"
              variante="outline"
              tamano="sm"
              className="grid items-end gap-3 sm:grid-cols-[10rem_1fr_auto_auto]"
            >
              <span className="pb-2 text-sm font-medium">{formatoFecha(f.dia)}</span>
              <Input name="nombre" defaultValue={f.nombre} maxLength={80} aria-label="Nombre" />
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input type="checkbox" name="activo" defaultChecked={f.activo} />
                Activo
              </label>
            </FormularioAccion>
          </div>
        ))}
        {feriados.length === 0 && (
          <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
            Todavía no hay feriados de {anio}.
          </p>
        )}
      </div>

      <Tarjeta titulo="Agregar feriado">
        <FormularioAccion accion={accionGuardarFeriado} boton="Agregar" limpiar>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="dia" etiqueta="Día">
              <Input id="dia" name="dia" type="date" />
            </Campo>
            <Campo id="nombre" etiqueta="Nombre" ayuda="Por ejemplo «Fiestas Patrias».">
              <Input id="nombre" name="nombre" maxLength={80} />
            </Campo>
          </div>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
