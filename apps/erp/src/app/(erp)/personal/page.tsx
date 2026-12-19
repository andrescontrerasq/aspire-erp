import {
  listarTrabajadores,
  localesParaPersonal,
  puedeEnAlgunLocal,
  usuariosSinFicha,
} from "@aspire/core";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Tarjeta } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionCrearTrabajador } from "./acciones";
import { NOMBRE_VINCULO } from "./fechas";
import { CamposFicha } from "./formulario-ficha";

export const metadata: Metadata = { title: "Trabajadores" };

// Fichas de trabajador (trabajador.md, sección 4). El admin las crea; la encargada ve las de su
// tienda para armar horarios y revisar la asistencia. Sin datos personales en la lista.
export default async function PaginaTrabajadores({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const gestiona = puedeEnAlgunLocal(actor, "personal.fichas");
  if (!gestiona && !puedeEnAlgunLocal(actor, "personal.asistencia")) return <SinPermiso />;
  const conCesados = (await searchParams).cesados === "1";
  const [trabajadores, locales, usuarios] = await Promise.all([
    listarTrabajadores(actor, { incluirCesados: conCesados }),
    gestiona ? localesParaPersonal(actor, "personal.fichas") : [],
    gestiona ? usuariosSinFicha(actor) : [],
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Trabajadores</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Quién trabaja en cada tienda, su horario y su asistencia. El documento, el teléfono y el
          contacto de emergencia solo los ven el admin y el contador.
        </p>
      </div>

      <nav className="flex gap-2 text-sm" aria-label="Filtro">
        {[
          ["", "Activos"],
          ["1", "Con cesados"],
        ].map(([v, nombre]) => (
          <Link
            key={v}
            href={v ? "/personal?cesados=1" : "/personal"}
            className={cn(
              "rounded-full border px-3 py-1",
              (v === "1") === conCesados
                ? "border-aspire-azul bg-aspire-azul text-white"
                : "hover:bg-muted",
            )}
          >
            {nombre}
          </Link>
        ))}
      </nav>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Trabajador</th>
              <th className="px-3 py-2">Cargo</th>
              <th className="px-3 py-2">Tienda</th>
              <th className="px-3 py-2">Vínculo</th>
              <th className="px-3 py-2">Usuario</th>
              <th className="px-3 py-2">Ingreso</th>
            </tr>
          </thead>
          <tbody>
            {trabajadores.map((t) => (
              <tr key={t.id} className="border-b last:border-0">
                <td className="px-3 py-2">
                  <Link
                    href={`/personal/${t.id}`}
                    className="font-medium text-aspire-azul hover:underline"
                  >
                    {t.nombres}
                  </Link>
                  {t.fechaCese && (
                    <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs">
                      Cesó el {formatoFecha(t.fechaCese)}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">{t.cargo}</td>
                <td className="px-3 py-2">{t.local}</td>
                <td className="px-3 py-2">{NOMBRE_VINCULO[t.vinculo] ?? t.vinculo}</td>
                <td className="px-3 py-2">
                  {t.usuario ?? <span className="text-muted-foreground">Sin usuario</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{formatoFecha(t.fechaIngreso)}</td>
              </tr>
            ))}
            {trabajadores.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  Todavía no hay fichas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {gestiona && (
        <Tarjeta titulo="Nueva ficha">
          <FormularioAccion
            accion={accionCrearTrabajador}
            boton="Crear ficha"
            className="grid gap-4"
          >
            <CamposFicha locales={locales} usuarios={usuarios} />
          </FormularioAccion>
        </Tarjeta>
      )}
    </div>
  );
}
