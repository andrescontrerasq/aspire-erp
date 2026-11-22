import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAbrirTurno } from "../acciones";
import { estadoDeEstaCaja, puedeEn } from "../estado";

export const metadata: Metadata = { title: "Abrir turno" };

export default async function PaginaAbrirTurno() {
  const { actor } = await requerirSesion();
  const caja = await estadoDeEstaCaja(actor);
  // Sin equipo, de otra tienda o con el turno ya abierto: la página de la caja lo explica.
  if (caja.tipo !== "lista" || caja.estado.turno) redirect("/caja");
  if (!puedeEn(actor, "caja.abrir_cerrar", caja.estado.caja.localId)) return <SinPermiso />;
  const fondo = caja.estado.caja.fondoFijo;

  return (
    <div className="space-y-6">
      <Link href="/caja" className="text-sm text-aspire-indigo hover:underline">
        ← Caja
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Abrir turno</h1>
      <Tarjeta>
        <p className="mb-4 text-sm text-muted-foreground">
          Cuenta el efectivo que hay en la caja y escribe cuánto es. El fondo de esta caja es de{" "}
          <span className="font-semibold text-foreground">{formatoSoles(fondo)}</span>; si cuentas
          otro monto, explica por qué.
        </p>
        <FormularioAccion accion={accionAbrirTurno} boton="Abrir turno">
          <Campo id="fondoContado" etiqueta="Fondo contado (S/)">
            <Input
              id="fondoContado"
              name="fondoContado"
              inputMode="decimal"
              defaultValue={fondo}
              className="w-40"
            />
          </Campo>
          <Campo
            id="observacion"
            etiqueta="Observación"
            ayuda="Obligatoria si lo contado no es el fondo de la caja."
          >
            <textarea
              id="observacion"
              name="observacion"
              rows={3}
              maxLength={300}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </Campo>
        </FormularioAccion>
      </Tarjeta>
    </div>
  );
}
