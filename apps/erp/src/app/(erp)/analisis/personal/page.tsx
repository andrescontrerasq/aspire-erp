import {
  esquemaFiltrosLecturaPersonal,
  horasMinutos,
  nombreFranja,
  puedeEnAlgunLocal,
  reportePersonal,
  type FranjaPersonal,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  CampoFiltro,
  Cifra,
  consultaDe,
  Filtros,
  parametro,
  SelectorTienda,
  type ParametrosUrl,
} from "../comunes";

export const metadata: Metadata = { title: "Venta por persona" };

const celda = "whitespace-nowrap px-3 py-2 text-right tabular-nums";
const cabecera = "px-3 py-3 text-right font-semibold";
const DIAS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function TablaFranjas({
  titulo,
  ayuda,
  franjas,
  codigos,
  testId,
}: {
  titulo: string;
  ayuda: string;
  franjas: readonly FranjaPersonal[];
  codigos: Readonly<Record<string, string>>;
  testId: string;
}) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg font-bold text-aspire-azul">{titulo}</h2>
      <p className="text-sm text-muted-foreground">{ayuda}</p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid={testId}>
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-3 font-semibold">Tienda</th>
              <th className="px-3 py-3 font-semibold">Franja</th>
              <th className={cabecera}>Venta</th>
              <th className={cabecera}>Horas-persona</th>
              <th className={cabecera}>Por hora-persona</th>
            </tr>
          </thead>
          <tbody>
            {franjas.map((f) => (
              <tr key={`${f.localId}-${f.diaSemana}-${f.hora}`} className="border-b last:border-0">
                <td className="px-3 py-2">{codigos[f.localId]}</td>
                <td className="px-3 py-2">{nombreFranja(f)}</td>
                <td className={celda}>{formatoSoles(f.venta)}</td>
                <td className={celda}>{f.horasPersona}</td>
                <td className={celda}>
                  {f.ventaPorHoraPersona ? formatoSoles(f.ventaPorHoraPersona) : "—"}
                </td>
              </tr>
            ))}
            {franjas.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  Aún no hay franjas con al menos 2 horas-persona marcadas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Mapa de la semana de una tienda: filas = hora, columnas = día, celda = venta por hora-persona. */
function MapaSemana({ franjas, local }: { franjas: readonly FranjaPersonal[]; local: string }) {
  const horas = [...new Set(franjas.map((f) => f.hora))].sort((a, b) => a - b);
  if (horas.length === 0) return null;
  // Solo para el tono de la celda (no es cálculo de dinero).
  const maximo = Math.max(...franjas.map((f) => Number(f.ventaPorHoraPersona ?? 0)), 1);
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{local}</h3>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[40rem] table-fixed text-xs" data-testid={`mapa-${local}`}>
          <thead className="border-b text-muted-foreground">
            <tr>
              <th className="px-2 py-2 text-left">Hora</th>
              {DIAS.map((d) => (
                <th key={d} className="px-2 py-2 text-right">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {horas.map((h) => (
              <tr key={h} className="border-b last:border-0">
                <td className="px-2 py-1.5 tabular-nums">{String(h).padStart(2, "0")}:00</td>
                {DIAS.map((_, i) => {
                  const f = franjas.find((x) => x.diaSemana === i + 1 && x.hora === h);
                  const valor = f?.ventaPorHoraPersona;
                  const sinGente = f && valor === null && f.venta !== "0.00";
                  return (
                    <td
                      key={i}
                      className="px-2 py-1.5 text-right tabular-nums"
                      style={
                        valor
                          ? {
                              backgroundColor: `rgb(0 0 128 / ${String(Math.round((Number(valor) / maximo) * 35))}%)`,
                            }
                          : undefined
                      }
                      title={
                        f ? `${formatoSoles(f.venta)} · ${f.horasPersona} h-persona` : undefined
                      }
                    >
                      {valor ? formatoSoles(valor) : sinGente ? "sin marcas" : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Análisis → Personal (trabajador.md, sección 8): venta sin IGV por hora-persona, para ver en
// qué franjas falta o sobra gente, y la venta por hora de cada persona (base para comisiones).
export default async function PaginaAnalisisPersonal({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "personal.analisis")) return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosLecturaPersonal.parse({
    desde: parametro(p, "desde"),
    hasta: parametro(p, "hasta"),
    localId: parametro(p, "localId"),
  });
  const r = await reportePersonal(actor, filtros);
  const excel = `/analisis/personal/excel?${consultaDe({ ...filtros, desde: r.desde, hasta: r.hasta })}`;
  const hoy = hoyLima();
  const localesConFranjas = [...new Set(r.franjas.map((f) => f.localId))].sort((a, b) =>
    (r.codigos[a] ?? "").localeCompare(r.codigos[b] ?? ""),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Venta por persona</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Venta de caja sin IGV del {formatoFecha(r.desde)} al {formatoFecha(r.hasta)} dividida
          entre las personas presentes según sus marcas, por día de la semana y hora. Mucha venta
          por persona: falta gente; poca: sobra.
        </p>
      </div>

      <Filtros excel={excel}>
        <CampoFiltro etiqueta="Desde">
          <Input type="date" name="desde" defaultValue={r.desde} max={hoy} className="w-40" />
        </CampoFiltro>
        <CampoFiltro etiqueta="Hasta">
          <Input type="date" name="hasta" defaultValue={r.hasta} max={hoy} className="w-40" />
        </CampoFiltro>
        <SelectorTienda locales={r.locales} valor={filtros.localId} />
      </Filtros>

      <div className="grid gap-4 sm:grid-cols-3">
        <Cifra
          titulo="Venta de caja sin IGV"
          valor={formatoSoles(r.ventaTotal)}
          nota="Ventas completadas en la caja del periodo."
          testId="ps-venta"
        />
        <Cifra
          titulo="Venta sin nadie marcado"
          valor={formatoSoles(r.ventaSinPresencia)}
          nota="Venta en horas sin marcas: alguien no marcó o marcó en otra tienda."
          tono={r.ventaSinPresencia === "0.00" ? "normal" : "alerta"}
          testId="ps-sin-presencia"
        />
        <Cifra
          titulo="Personas con marcas"
          valor={String(r.personas.filter((x) => x.minutosPresente > 0).length)}
          nota="Con al menos una entrada y su salida en el periodo."
          testId="ps-personas"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <TablaFranjas
          titulo="Más venta por persona"
          ayuda="Las franjas donde quizá falta gente."
          franjas={r.masVentaPorPersona}
          codigos={r.codigos}
          testId="tabla-ps-mas"
        />
        <TablaFranjas
          titulo="Menos venta por persona"
          ayuda="Las franjas donde quizá sobra gente."
          franjas={r.menosVentaPorPersona}
          codigos={r.codigos}
          testId="tabla-ps-menos"
        />
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Semana por tienda</h2>
        <p className="text-sm text-muted-foreground">
          Venta por hora-persona de cada franja, sumando todas las semanas del periodo.
        </p>
        {localesConFranjas.map((id) => (
          <MapaSemana
            key={id}
            local={r.codigos[id] ?? ""}
            franjas={r.franjas.filter((f) => f.localId === id)}
          />
        ))}
        {localesConFranjas.length === 0 && (
          <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
            Sin ventas ni marcas en el periodo.
          </p>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Por persona</h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="tabla-ps-personas">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-semibold">Trabajador</th>
                <th className={cabecera}>Horas presente</th>
                <th className={cabecera}>Venta atendida</th>
                <th className={cabecera}>Venta por hora</th>
              </tr>
            </thead>
            <tbody>
              {r.personas.map((x) => (
                <tr key={x.trabajadorId} className="border-b last:border-0">
                  <td className="px-3 py-2">{x.nombres}</td>
                  <td className={celda}>{horasMinutos(x.minutosPresente)}</td>
                  <td className={celda}>{formatoSoles(x.ventaAtendida)}</td>
                  <td className={celda}>{x.ventaPorHora ? formatoSoles(x.ventaPorHora) : "—"}</td>
                </tr>
              ))}
              {r.personas.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                    Sin personas con marcas o ventas en el periodo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Horas presente: de la entrada a la salida, sin descontar refrigerio. Venta atendida: las
          ventas de caja donde figura como vendedora.
        </p>
      </section>
    </div>
  );
}
