import {
  horaEnLima,
  horasMinutos,
  NOMBRE_ESTADO_DIA,
  type AsistenciaDeTrabajador,
  type DiaDeAsistencia,
  type ResumenMes,
} from "@aspire/core";
import { cn } from "@aspire/ui/utils";
import Link from "next/link";
import type { ReactNode } from "react";
import { hoyLima } from "@/componentes/nombres";
import { formatoDiaCorto, formatoMes, mesVecino } from "./fechas";

// Piezas compartidas de las pantallas de asistencia: el selector de mes, el resumen del mes y
// la tabla de días (trabajador.md, sección 8).

export function SelectorMes({ mes, ruta }: { mes: string; ruta: (mes: string) => string }) {
  return (
    <nav className="flex items-center gap-3 text-sm" aria-label="Mes">
      <Link className="rounded border px-2 py-1 hover:bg-muted" href={ruta(mesVecino(mes, -1))}>
        ← Anterior
      </Link>
      <span className="font-medium">{formatoMes(mes)}</span>
      <Link className="rounded border px-2 py-1 hover:bg-muted" href={ruta(mesVecino(mes, 1))}>
        Siguiente →
      </Link>
    </nav>
  );
}

function Dato({ etiqueta, valor }: { etiqueta: string; valor: ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{valor}</dd>
    </div>
  );
}

export function ResumenDelMes({ r }: { r: ResumenMes }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" data-testid="resumen-mes">
      <Dato etiqueta="Días trabajados" valor={`${r.diasTrabajados} de ${r.diasProgramados}`} />
      <Dato etiqueta="Faltas" valor={r.faltas} />
      <Dato etiqueta="Tardanzas" valor={`${r.tardanzas} (${r.tardanzaMinutos} min)`} />
      <Dato etiqueta="Horas trabajadas" valor={horasMinutos(r.minutosTrabajados)} />
      <Dato
        etiqueta="Horas extra"
        valor={`${horasMinutos(r.extraAutorizadaMinutos)} aut. · ${horasMinutos(r.extraPorAutorizarMinutos)} sin aut.`}
      />
      <Dato etiqueta="Sin salida" valor={r.sinSalida} />
      {r.feriadoMinutos > 0 && (
        <Dato etiqueta="En feriado" valor={horasMinutos(r.feriadoMinutos)} />
      )}
      {r.vacaciones > 0 && <Dato etiqueta="Vacaciones" valor={`${r.vacaciones} días`} />}
      {r.licencias > 0 && <Dato etiqueta="Licencias" valor={`${r.licencias} días`} />}
      {r.diasExtra > 0 && <Dato etiqueta="Días extra" valor={r.diasExtra} />}
    </dl>
  );
}

const COLOR_ESTADO: Record<DiaDeAsistencia["estado"], string> = {
  trabajado: "bg-emerald-50 text-emerald-800",
  falta: "bg-red-50 text-red-800",
  pendiente: "bg-muted text-muted-foreground",
  sin_salida: "bg-amber-50 text-amber-800",
  descanso: "bg-muted text-muted-foreground",
  vacaciones: "bg-sky-50 text-sky-800",
  licencia: "bg-sky-50 text-sky-800",
  feriado_no_laborable: "bg-sky-50 text-sky-800",
};

/** Una entrada sin salida de hoy es alguien que sigue en la tienda, no un pendiente. */
export function enCurso(d: Pick<DiaDeAsistencia, "estado" | "dia">): boolean {
  return d.estado === "sin_salida" && d.dia === hoyLima();
}

export function EstadoDelDia({ dia }: { dia: Pick<DiaDeAsistencia, "estado" | "dia"> }) {
  const trabajando = enCurso(dia);
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-medium",
        trabajando ? COLOR_ESTADO.trabajado : COLOR_ESTADO[dia.estado],
      )}
    >
      {trabajando ? "Trabajando" : NOMBRE_ESTADO_DIA[dia.estado]}
    </span>
  );
}

export function MarcasDelDia({
  dia,
  codigos,
}: {
  dia: DiaDeAsistencia;
  codigos: Readonly<Record<string, string>>;
}) {
  if (dia.marcas.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tabular-nums">
      {dia.marcas
        .map(
          (m) =>
            `${m.tipo === "entrada" ? "Entrada" : "Salida"} ${horaEnLima(m.hora)}${dia.otraTienda ? ` en ${codigos[m.localId] ?? "?"}` : ""}`,
        )
        .join(" · ")}
    </span>
  );
}

/** Avisos del día: tardanza, salida anticipada, extra, feriado, otra tienda. */
export function AvisosDelDia({ dia }: { dia: DiaDeAsistencia }) {
  const avisos: string[] = [];
  if (dia.tardanzaMinutos > 0) avisos.push(`Tardanza ${dia.tardanzaMinutos} min`);
  if (dia.salidaAnticipadaMinutos > 0)
    avisos.push(`Salió ${dia.salidaAnticipadaMinutos} min antes`);
  if (dia.extraMinutos > 0)
    avisos.push(
      `Extra ${horasMinutos(dia.extraMinutos)}${dia.extraAutorizada === null ? " (sin decidir)" : dia.extraAutorizada ? " (autorizada)" : " (no autorizada)"}`,
    );
  if (dia.diaExtra) avisos.push("Día sin turno");
  if (dia.feriadoMinutos > 0) avisos.push("Feriado trabajado");
  if (dia.otraTienda) avisos.push("Otra tienda");
  return <span className="text-xs text-muted-foreground">{avisos.join(" · ")}</span>;
}

/** La tabla del mes de un trabajador. `acciones` agrega una columna (autorizar extra, etc.). */
export function TablaDias({
  asistencia,
  codigos,
  acciones,
}: {
  asistencia: AsistenciaDeTrabajador;
  codigos: Readonly<Record<string, string>>;
  acciones?: (dia: DiaDeAsistencia) => ReactNode;
}) {
  const dias = [...asistencia.dias].reverse();
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2">Día</th>
            <th className="px-3 py-2">Estado</th>
            <th className="px-3 py-2">Marcas</th>
            <th className="px-3 py-2 text-right">Programado</th>
            <th className="px-3 py-2 text-right">Trabajado</th>
            <th className="px-3 py-2">Avisos</th>
            {acciones && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody>
          {dias.map((d) => (
            <tr key={d.dia} className="border-b last:border-0" data-testid={`dia-${d.dia}`}>
              <td className="px-3 py-2 whitespace-nowrap capitalize">{formatoDiaCorto(d.dia)}</td>
              <td className="px-3 py-2">
                <EstadoDelDia dia={d} />
              </td>
              <td className="px-3 py-2">
                <MarcasDelDia dia={d} codigos={codigos} />
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {d.minutosProgramados > 0 ? horasMinutos(d.minutosProgramados) : "—"}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {horasMinutos(d.minutosTrabajados)}
              </td>
              <td className="px-3 py-2">
                <AvisosDelDia dia={d} />
              </td>
              {acciones && <td className="px-3 py-2">{acciones(d)}</td>}
            </tr>
          ))}
          {dias.length === 0 && (
            <tr>
              <td
                colSpan={acciones ? 7 : 6}
                className="px-3 py-6 text-center text-muted-foreground"
              >
                Sin días en este mes (antes del ingreso o después del cese).
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
