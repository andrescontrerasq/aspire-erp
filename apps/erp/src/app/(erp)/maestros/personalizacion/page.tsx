import { listarTarifas, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Campo, Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearTarifa, accionEditarTarifa } from "./acciones";

export const metadata: Metadata = { title: "Tarifas de personalización" };

// Tarifas fijas de los servicios de personalización (personalizacion.md, PZ-P5): sublimado,
// nombre, número… Solo el admin las cambia; el pedido guarda el precio del momento.
export default async function PaginaTarifasPersonalizacion() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "personalizacion.tarifas")) return <SinPermiso />;
  const tarifas = await listarTarifas(false);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Tarifas de personalización
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Lo que se cobra por cada servicio (con IGV, múltiplo de S/ 0.10). Una tarifa inactiva ya
          no se ofrece en pedidos nuevos; los pedidos registrados mantienen su precio.
        </p>
      </div>

      <div className="space-y-3">
        {tarifas.map((t) => (
          <div
            key={t.id}
            className="rounded-xl border bg-card p-4"
            data-testid={`tarifa-${t.nombre}`}
          >
            <FormularioAccion
              accion={accionEditarTarifa.bind(null, t.id)}
              boton="Guardar"
              variante="outline"
              tamano="sm"
              className="grid items-end gap-3 sm:grid-cols-[1fr_10rem_auto_auto]"
            >
              <Campo id={`nombre-${t.id}`} etiqueta="Servicio">
                <Input id={`nombre-${t.id}`} name="nombre" defaultValue={t.nombre} maxLength={80} />
              </Campo>
              <Campo id={`precio-${t.id}`} etiqueta="Precio (S/)">
                <Input
                  id={`precio-${t.id}`}
                  name="precio"
                  inputMode="decimal"
                  defaultValue={t.precio}
                />
              </Campo>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input type="checkbox" name="activo" defaultChecked={t.activo} />
                Activa
              </label>
            </FormularioAccion>
          </div>
        ))}
        {tarifas.length === 0 && (
          <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
            Todavía no hay tarifas: sin ellas no se registra un pedido de personalización.
          </p>
        )}
      </div>

      <Tarjeta titulo="Nueva tarifa">
        <FormularioAccion accion={accionCrearTarifa} boton="Crear tarifa" limpiar>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="nombre" etiqueta="Servicio" ayuda="Por ejemplo «Sublimado nombre y número».">
              <Input id="nombre" name="nombre" maxLength={80} />
            </Campo>
            <Campo id="precio" etiqueta="Precio (S/)" ayuda="Con IGV.">
              <Input id="precio" name="precio" inputMode="decimal" />
            </Campo>
          </div>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
