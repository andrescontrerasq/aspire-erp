import {
  diaEnLima,
  leerParametrosCrm,
  listarCampanas,
  listarTiendasDelActor,
  puedeEnAlgunLocal,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { NOMBRE_ESTADO_CAMPANA, formatoFecha, formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearCampana } from "./acciones";
import { FormularioCampana } from "./formulario-campana";

export const metadata: Metadata = { title: "Campañas" };

export default async function PaginaCampanas() {
  const { actor } = await requerirSesion();
  const gestiona = puedeEnAlgunLocal(actor, "crm.campanas");
  if (!gestiona && !puedeEnAlgunLocal(actor, "crm.ver")) return <SinPermiso />;

  const [campanas, tiendas, parametros] = await Promise.all([
    listarCampanas(actor),
    gestiona ? listarTiendasDelActor(actor) : Promise.resolve([]),
    gestiona ? leerParametrosCrm(actor) : Promise.resolve(null),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Campañas</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Una campaña crea tareas para escribir a un grupo de clientes y mide cuántos volvieron a
          comprar, comparando con un grupo de control que no recibe nada.
        </p>
      </div>

      {campanas.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Todavía no hay campañas.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-2">Campaña</th>
              <th>Estado</th>
              <th>Lanzada</th>
              <th>Mide hasta</th>
              <th>Regalo</th>
            </tr>
          </thead>
          <tbody>
            {campanas.map((c) => (
              <tr key={c.id} className="border-t" data-testid="fila-campana">
                <td className="py-2">
                  <Link
                    href={`/clientes/campanas/${c.id}`}
                    className="font-semibold text-aspire-indigo hover:underline"
                  >
                    {c.nombre}
                  </Link>
                </td>
                <td>{NOMBRE_ESTADO_CAMPANA[c.estado]}</td>
                <td>{c.lanzadaEn ? formatoFechaHora(c.lanzadaEn) : "—"}</td>
                <td>{c.hasta ? formatoFecha(c.hasta) : "—"}</td>
                <td>{c.puntosRegalo === null ? "—" : `${String(c.puntosRegalo)} puntos`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {gestiona && parametros && (
        <Tarjeta titulo="Nueva campaña">
          <FormularioCampana
            accion={accionCrearCampana}
            boton="Guardar borrador"
            tiendas={tiendas}
            tope={parametros.puntosRegaloMax}
            hoy={diaEnLima(new Date())}
          />
        </Tarjeta>
      )}
    </div>
  );
}
