import {
  codigosDeLocales,
  horasMinutos,
  localesParaPersonal,
  puedeEnAlgunLocal,
  resumenDeAsistencia,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { formatoFecha } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { AvisosDelDia, enCurso, EstadoDelDia, MarcasDelDia, SelectorMes } from "../componentes";
import { diaDe, mesDe, rangoDelMes } from "../fechas";

export const metadata: Metadata = { title: "Asistencia" };

// Asistencia del día por tienda (para la encargada cada mañana) y resumen del mes por
// trabajador con su Excel para el contador (trabajador.md, sección 8).
export default async function PaginaAsistencia({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "personal.asistencia")) return <SinPermiso />;
  const p = await searchParams;
  const vista = p.vista === "mes" ? "mes" : "dia";
  const dia = diaDe(p.dia);
  const mes = mesDe(p.mes);
  const locales = await localesParaPersonal(actor, "personal.asistencia");
  const localPedido = z.uuid().safeParse(Array.isArray(p.local) ? p.local[0] : p.local);
  const localId =
    localPedido.success && locales.some((l) => l.id === localPedido.data)
      ? localPedido.data
      : locales.length === 1
        ? (locales[0]?.id ?? null)
        : null;
  const rango = vista === "dia" ? { desde: dia, hasta: dia } : rangoDelMes(mes);
  const [filas, codigos] = await Promise.all([
    resumenDeAsistencia(actor, { ...rango, localId }),
    codigosDeLocales(),
  ]);
  const consulta = (cambios: Record<string, string>) => {
    const q = new URLSearchParams({
      vista,
      dia,
      mes,
      ...(localId ? { local: localId } : {}),
      ...cambios,
    });
    return `/personal/asistencia?${q.toString()}`;
  };

  const delDia = filas.flatMap((f) =>
    f.dias.filter((d) => d.dia === dia).map((d) => ({ ...d, nombres: f.nombres })),
  );
  const cuenta = (estado: string) =>
    delDia.filter((d) => !enCurso(d) && d.estado === estado).length;
  const trabajando = delDia.filter(enCurso).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Asistencia</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Quién debía venir, quién marcó y a qué hora. Las correcciones se hacen en la ficha de cada
          trabajador.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <nav className="flex gap-2 text-sm" aria-label="Vista">
          {(
            [
              ["dia", "Del día"],
              ["mes", "Del mes"],
            ] as const
          ).map(([v, nombre]) => (
            <Link
              key={v}
              href={consulta({ vista: v })}
              className={cn(
                "rounded-full border px-3 py-1",
                v === vista ? "border-aspire-azul bg-aspire-azul text-white" : "hover:bg-muted",
              )}
            >
              {nombre}
            </Link>
          ))}
        </nav>
        <form className="flex flex-wrap items-end gap-2" action="/personal/asistencia">
          <input type="hidden" name="vista" value={vista} />
          <input
            type="hidden"
            name={vista === "dia" ? "mes" : "dia"}
            value={vista === "dia" ? mes : dia}
          />
          {vista === "dia" ? (
            <Input name="dia" type="date" defaultValue={dia} aria-label="Día" className="w-44" />
          ) : (
            <Input name="mes" type="month" defaultValue={mes} aria-label="Mes" className="w-44" />
          )}
          {locales.length > 1 && (
            <Selector
              name="local"
              defaultValue={localId ?? ""}
              aria-label="Tienda"
              className="w-48"
            >
              <option value="">Todas las tiendas</option>
              {locales.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.codigo} · {l.nombre}
                </option>
              ))}
            </Selector>
          )}
          <Button type="submit" variant="outline">
            Ver
          </Button>
        </form>
      </div>

      {vista === "dia" ? (
        <>
          <p className="text-sm">
            <strong>{formatoFecha(dia)}</strong>: {trabajando} en la tienda · {cuenta("trabajado")}{" "}
            con salida · {cuenta("pendiente")} pendientes · {cuenta("falta")} faltas ·{" "}
            {cuenta("sin_salida")} sin salida
          </p>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Trabajador</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2">Marcas</th>
                  <th className="px-3 py-2 text-right">Trabajado</th>
                  <th className="px-3 py-2">Avisos</th>
                </tr>
              </thead>
              <tbody>
                {delDia.map((d) => (
                  <tr
                    key={d.trabajadorId}
                    className="border-b last:border-0"
                    data-testid={`asistencia-${d.nombres}`}
                  >
                    <td className="px-3 py-2">
                      <Link
                        href={`/personal/${d.trabajadorId}?mes=${dia.slice(0, 7)}`}
                        className="font-medium text-aspire-azul hover:underline"
                      >
                        {d.nombres}
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      <EstadoDelDia dia={d} />
                    </td>
                    <td className="px-3 py-2">
                      <MarcasDelDia dia={d} codigos={codigos} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {horasMinutos(d.minutosTrabajados)}
                    </td>
                    <td className="px-3 py-2">
                      <AvisosDelDia dia={d} />
                    </td>
                  </tr>
                ))}
                {delDia.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                      Nadie trabaja en esta tienda ese día, o aún no hay fichas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SelectorMes mes={mes} ruta={(m) => consulta({ mes: m })} />
            <a
              href={`/personal/asistencia/excel?mes=${mes}${localId ? `&local=${localId}` : ""}`}
              className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
            >
              Descargar Excel
            </a>
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Trabajador</th>
                  <th className="px-3 py-2 text-right">Días</th>
                  <th className="px-3 py-2 text-right">Faltas</th>
                  <th className="px-3 py-2 text-right">Tardanzas</th>
                  <th className="px-3 py-2 text-right">Horas</th>
                  <th className="px-3 py-2 text-right">Extra aut.</th>
                  <th className="px-3 py-2 text-right">Extra sin aut.</th>
                  <th className="px-3 py-2 text-right">Feriado</th>
                  <th className="px-3 py-2 text-right">Sin salida</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const r = f.resumen;
                  return (
                    <tr
                      key={f.trabajadorId}
                      className="border-b last:border-0"
                      data-testid={`resumen-${f.nombres}`}
                    >
                      <td className="px-3 py-2">
                        <Link
                          href={`/personal/${f.trabajadorId}?mes=${mes}`}
                          className="font-medium text-aspire-azul hover:underline"
                        >
                          {f.nombres}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {r.diasTrabajados}/{r.diasProgramados}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.faltas}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {r.tardanzas} ({r.tardanzaMinutos} min)
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {horasMinutos(r.minutosTrabajados)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {horasMinutos(r.extraAutorizadaMinutos)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {horasMinutos(r.extraPorAutorizarMinutos)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {horasMinutos(r.feriadoMinutos)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.sinSalida}</td>
                    </tr>
                  );
                })}
                {filas.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">
                      Sin trabajadores en este mes.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
