// Piezas comunes de los reportes de Análisis: filtros por URL (así un reporte se comparte con
// su enlace y el Excel usa los mismos filtros), cifras destacadas y el enlace al Excel.
import { Button, variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { ReactNode } from "react";

export type ParametrosUrl = Record<string, string | string[] | undefined>;

/** Un parámetro de la URL como texto, o `null` si no vino. */
export function parametro(p: ParametrosUrl, nombre: string): string | null {
  const v = p[nombre];
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/** La misma consulta, para el enlace del Excel. */
export function consultaDe(valores: Record<string, string | number | null>): string {
  const limpios = Object.entries(valores).flatMap(([k, v]) =>
    v === null ? [] : [[k, String(v)] as [string, string]],
  );
  return new URLSearchParams(limpios).toString();
}

export function Filtros({ children, excel }: { children: ReactNode; excel: string }) {
  return (
    <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
      {children}
      <Button type="submit" variant="outline">
        Ver
      </Button>
      <a href={excel} className={cn(variantesBoton({ variant: "outline" }), "ml-auto")} download>
        Descargar Excel
      </a>
    </form>
  );
}

export function CampoFiltro({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">{etiqueta}</span>
      {children}
    </label>
  );
}

export function SelectorTienda({
  locales,
  valor,
}: {
  locales: readonly { id: string; codigo: string }[];
  valor: string | null;
}) {
  if (locales.length <= 1) return null;
  return (
    <CampoFiltro etiqueta="Tienda">
      <select
        name="localId"
        defaultValue={valor ?? ""}
        className="h-10 rounded-md border bg-background px-3 text-sm"
      >
        <option value="">Todas</option>
        {locales.map((l) => (
          <option key={l.id} value={l.id}>
            {l.codigo}
          </option>
        ))}
      </select>
    </CampoFiltro>
  );
}

/** Una cifra grande con su explicación corta. */
export function Cifra({
  titulo,
  valor,
  nota,
  testId,
  tono = "normal",
}: {
  titulo: string;
  valor: string;
  nota?: ReactNode;
  testId?: string;
  tono?: "normal" | "alerta";
}) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">{titulo}</p>
      <p
        className={cn(
          "mt-1 font-display text-2xl font-bold tabular-nums",
          tono === "alerta" ? "text-destructive" : "text-aspire-azul",
        )}
        data-testid={testId}
      >
        {valor}
      </p>
      {nota && <p className="mt-1 text-xs text-muted-foreground">{nota}</p>}
    </div>
  );
}

/** «50.8 %» o «—» si no hay porcentaje (venta neta 0, MR-05). */
export function formatoPct(v: string | null): string {
  return v === null ? "—" : `${v} %`;
}

const diaLima = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Instante → día en Lima («11 dic 2026»); «—» si no hay. */
export function formatoDia(f: Date | null): string {
  return f ? diaLima.format(f) : "—";
}

/** Un filtro de lista: «Todas» (vacío) y las opciones dadas. */
export function SelectorOpciones({
  nombre,
  etiqueta,
  opciones,
  valor,
  vacio,
}: {
  nombre: string;
  etiqueta: string;
  opciones: readonly { id: string; nombre: string }[];
  valor: string | null;
  /** El texto de la opción vacía; sin él, no hay opción vacía. */
  vacio?: string;
}) {
  return (
    <CampoFiltro etiqueta={etiqueta}>
      <select
        name={nombre}
        defaultValue={valor ?? ""}
        className="h-10 max-w-56 rounded-md border bg-background px-3 text-sm"
      >
        {vacio !== undefined && <option value="">{vacio}</option>}
        {opciones.map((o) => (
          <option key={o.id} value={o.id}>
            {o.nombre}
          </option>
        ))}
      </select>
    </CampoFiltro>
  );
}

/** Los canales de venta de los reportes (analisis.md, 11.1). */
export const OPCIONES_CANAL = [
  { id: "todos", nombre: "Todos" },
  { id: "caja", nombre: "Caja" },
  { id: "chat", nombre: "Chat" },
  { id: "web", nombre: "Web" },
] as const;
