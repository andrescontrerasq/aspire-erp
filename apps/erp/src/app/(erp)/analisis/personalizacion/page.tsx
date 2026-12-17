import {
  esquemaFiltrosLecturaPersonalizacion,
  localesPersonalizacion,
  puedeEnAlgunLocal,
  reportePersonalizacion,
  type PendienteEnLectura,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima, NOMBRE_ESTADO_PERSONALIZACION } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  CampoFiltro,
  Cifra,
  consultaDe,
  Filtros,
  formatoDia,
  formatoPct,
  parametro,
  SelectorTienda,
  type ParametrosUrl,
} from "../comunes";

export const metadata: Metadata = { title: "Personalización" };

const NOMBRE_MES = new Intl.DateTimeFormat("es-PE", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const formatoMes = (mes: string) => NOMBRE_MES.format(new Date(`${mes}-15T12:00:00Z`));

const celda = "whitespace-nowrap px-3 py-2 text-right tabular-nums";
const cabecera = "px-3 py-3 text-right font-semibold";

export default async function PaginaPersonalizacion({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.margen")) return <SinPermiso />;
  const p = await searchParams;
  const filtros = esquemaFiltrosLecturaPersonalizacion.parse({
    desde: parametro(p, "desde"),
    hasta: parametro(p, "hasta"),
    localId: parametro(p, "localId"),
  });
  const r = await reportePersonalizacion(actor, filtros);
  const excel = `/analisis/personalizacion/excel?${consultaDe({ ...filtros, desde: r.desde, hasta: r.hasta })}`;
  const veBandeja = localesPersonalizacion(actor).length !== 0;
  const hoy = hoyLima();
  const t = r.total;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Personalización</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Pedidos con adelanto del {formatoFecha(r.desde)} al {formatoFecha(r.hasta)}. Cada hecho
          cuenta en el mes en que pasó: el registro, la entrega (con su margen real, sin IGV), la
          cancelación y el «no recogido». Atrasados y por recoger son de hoy.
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Cifra
          titulo="Pedidos entregados"
          valor={String(t.entregados)}
          nota={`${String(t.registrados)} registrados y ${String(t.cancelados)} cancelados en el periodo.`}
          testId="pz-entregados"
        />
        <Cifra
          titulo="Margen de lo entregado"
          valor={formatoSoles(t.margen)}
          nota={`${formatoPct(t.margenPct)} de ${formatoSoles(t.ventaNeta)} sin IGV.`}
          testId="pz-margen"
        />
        <Cifra
          titulo="Atrasados hoy"
          valor={String(r.atrasados.length)}
          nota={`Falta cobrar ${formatoSoles(r.pendiente.atrasados.saldo)} al entregar.`}
          tono={r.atrasados.length === 0 ? "normal" : "alerta"}
          testId="pz-atrasados"
        />
        <Cifra
          titulo="Por recoger (30+ días)"
          valor={String(r.porRecoger.length)}
          nota={`${formatoSoles(r.pendiente.porRecoger.saldo)} sin cobrar; ${formatoSoles(r.pendiente.porRecoger.adelanto)} de adelanto.`}
          tono={r.porRecoger.length === 0 ? "normal" : "alerta"}
          testId="pz-por-recoger"
        />
      </div>

      <section className="space-y-2">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Por mes</h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="tabla-pz-meses">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-semibold">Mes</th>
                <th className={cabecera}>Registrados</th>
                <th className={cabecera}>Entregados</th>
                <th className={cabecera}>Cancelados</th>
                <th className={cabecera}>Venta</th>
                <th className={cabecera}>Costo prendas</th>
                <th className={cabecera}>Costo sublimado</th>
                <th className={cabecera}>Margen</th>
                <th className={cabecera}>Margen %</th>
                <th className={cabecera}>No recogidos</th>
                <th className={cabecera}>Adelanto retenido</th>
                <th className={cabecera}>Prendas perdidas</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...r.meses.map((m) => ({ nombre: formatoMes(m.mes), ...m })),
                { nombre: "Total", mes: "total", ...t },
              ].map((m) => (
                <tr
                  key={m.mes}
                  className={cn(
                    "border-b last:border-0",
                    m.mes === "total" && "bg-secondary/50 font-semibold",
                  )}
                >
                  <td className="px-3 py-2 font-medium capitalize">{m.nombre}</td>
                  <td className={celda}>{m.registrados}</td>
                  <td className={celda}>{m.entregados}</td>
                  <td className={celda}>{m.cancelados}</td>
                  <td className={celda}>{formatoSoles(m.ventaNeta)}</td>
                  <td className={celda}>{formatoSoles(m.costoPrendas)}</td>
                  <td className={celda}>{formatoSoles(m.costoSublimado)}</td>
                  <td
                    className={cn(
                      celda,
                      "font-semibold",
                      m.margen.startsWith("-") && "text-destructive",
                    )}
                  >
                    {formatoSoles(m.margen)}
                  </td>
                  <td className={celda}>{formatoPct(m.margenPct)}</td>
                  <td className={celda}>{m.abandonados}</td>
                  <td className={celda}>{formatoSoles(m.adelantoRetenido)}</td>
                  <td className={celda}>{formatoSoles(m.prendasPerdidas)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Montos sin IGV. El margen es el de la venta final al entregar; una devolución por falla
          después resta en «Margen real». En un pedido no recogido el adelanto se queda como ingreso
          y la prenda del stock sale con ajuste, a su costo.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-lg font-bold text-aspire-azul">Talleres</h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="tabla-pz-talleres">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-semibold">Taller</th>
                <th className={cabecera}>Vueltas</th>
                <th className={cabecera}>Días promedio</th>
                <th className={cabecera}>Días máximo</th>
                <th className={cabecera}>Rehechos</th>
                <th className={cabecera}>En el taller ahora</th>
                <th className={cabecera}>Costo sublimado</th>
              </tr>
            </thead>
            <tbody>
              {r.talleres.map((x) => (
                <tr key={x.taller} className="border-b last:border-0">
                  <td className="px-3 py-2 font-medium">{x.taller}</td>
                  <td className={celda}>{x.vueltas}</td>
                  <td className={celda}>{x.diasPromedio ?? "—"}</td>
                  <td className={celda}>{x.diasMaximo ?? "—"}</td>
                  <td className={cn(celda, x.rehechos !== 0 && "font-semibold text-destructive")}>
                    {x.rehechos}
                  </td>
                  <td className={celda}>
                    {x.enTallerAhora}
                    {x.diasMasLargoAhora !== null && (
                      <span className="block text-xs text-muted-foreground">
                        el más largo, {x.diasMasLargoAhora} días
                      </span>
                    )}
                  </td>
                  <td className={celda}>{formatoSoles(x.costoSublimado)}</td>
                </tr>
              ))}
              {r.talleres.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                    Ningún pedido fue al taller en este periodo.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Una vuelta va del envío (o del «rehacer») a la recepción, en días de calendario. El costo
          es el de los pedidos que volvieron en el periodo, sin IGV si el taller dio factura.
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Pendientes
          titulo="Atrasados"
          explicacion="Aún no vuelven del taller y la fecha prometida ya pasó. Días de atraso."
          filas={r.atrasados}
          veBandeja={veBandeja}
          testId="tabla-pz-atrasados"
        />
        <Pendientes
          titulo="Por recoger"
          explicacion="Listos hace 30 días o más. Desde los 60 se pueden marcar como no recogidos."
          filas={r.porRecoger}
          veBandeja={veBandeja}
          testId="tabla-pz-por-recoger"
        />
      </div>

      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-1 font-display text-lg font-bold text-aspire-azul">Rehechos</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Veces que un pedido volvió al taller en el periodo, con su motivo.
        </p>
        {r.rehechos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ninguno en el periodo.</p>
        ) : (
          <table className="w-full text-sm" data-testid="tabla-pz-rehechos">
            <tbody>
              {r.rehechos.map((x, i) => (
                <tr key={i} className="border-b last:border-0">
                  <td className="py-1.5 pr-3 tabular-nums">{formatoDia(x.fecha)}</td>
                  <td className="py-1.5 pr-3">
                    <NumeroPedido id={x.pedidoId} numero={x.numero} veBandeja={veBandeja} />
                    <span className="text-muted-foreground"> · {x.local}</span>
                  </td>
                  <td className="py-1.5 pr-3">{x.taller}</td>
                  <td className="py-1.5 text-muted-foreground">{x.motivo ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function NumeroPedido({
  id,
  numero,
  veBandeja,
}: {
  id: string;
  numero: string;
  veBandeja: boolean;
}) {
  if (!veBandeja) return <span className="font-medium">{numero}</span>;
  return (
    <Link href={`/ventas/personalizacion/${id}`} className="font-medium text-aspire-azul underline">
      {numero}
    </Link>
  );
}

function Pendientes({
  titulo,
  explicacion,
  filas,
  veBandeja,
  testId,
}: {
  titulo: string;
  explicacion: string;
  filas: readonly PendienteEnLectura[];
  veBandeja: boolean;
  testId: string;
}) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <h2 className="mb-1 font-display text-lg font-bold text-aspire-azul">{titulo}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{explicacion}</p>
      {filas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Ninguno hoy.</p>
      ) : (
        <table className="w-full text-sm" data-testid={testId}>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="pb-1 font-semibold">Pedido</th>
              <th className="pb-1 text-right font-semibold">Días</th>
              <th className="pb-1 text-right font-semibold">Adelanto</th>
              <th className="pb-1 text-right font-semibold">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.pedidoId} className="border-t">
                <td className="py-1.5 pr-2">
                  <NumeroPedido id={f.pedidoId} numero={f.numero} veBandeja={veBandeja} />
                  <span className="block text-xs text-muted-foreground">
                    {f.local} · {NOMBRE_ESTADO_PERSONALIZACION[f.estado]}
                    {f.puedeAbandonar ? " · ya se puede marcar no recogido" : ""}
                  </span>
                </td>
                <td className="py-1.5 text-right tabular-nums">{f.dias}</td>
                <td className="py-1.5 text-right tabular-nums">{formatoSoles(f.adelanto)}</td>
                <td className="py-1.5 text-right font-semibold tabular-nums">
                  {formatoSoles(f.saldo)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
