import {
  esquemaFiltrosBolsas,
  puedeEnAlgunLocal,
  reporteBolsas,
  type MontosBolsas,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { CampoFiltro, Cifra, consultaDe, Filtros, parametro, type ParametrosUrl } from "../comunes";

export const metadata: Metadata = { title: "Bolsas (ICBPER)" };

const montoONada = (v: string | null) => (v === null ? "—" : formatoSoles(v));

function Celdas({ m, conCostos }: { m: MontosBolsas; conCostos: boolean }) {
  return (
    <>
      <td className="px-4 py-3 text-right tabular-nums">{m.bolsas}</td>
      <td className="px-4 py-3 text-right tabular-nums">{formatoSoles(m.impuesto)}</td>
      <td className="px-4 py-3 text-right tabular-nums">{formatoSoles(m.ventaNeta)}</td>
      {conCostos && (
        <>
          <td className="px-4 py-3 text-right tabular-nums">{montoONada(m.costo)}</td>
          <td className="px-4 py-3 text-right tabular-nums">{montoONada(m.margen)}</td>
        </>
      )}
    </>
  );
}

// Bolsas plásticas del mes (docs/modulos/bolsas.md, BO-11): el ICBPER que se declara en el
// formulario 1670 y cuánto dejan o cuestan las bolsas en cada tienda.
export default async function PaginaBolsas({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.ventas")) return <SinPermiso />;
  const r = await reporteBolsas(
    actor,
    esquemaFiltrosBolsas.parse({ mes: parametro(await searchParams, "mes") }),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Bolsas (ICBPER)</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Bolsas plásticas vendidas del {formatoFecha(r.desde)} al {formatoFecha(r.hasta)} y el
          impuesto cobrado, para la declaración mensual (formulario 1670).
        </p>
      </div>

      <Filtros excel={`/analisis/bolsas/excel?${consultaDe({ mes: r.mes })}`}>
        <CampoFiltro etiqueta="Mes">
          <Input type="month" name="mes" defaultValue={r.mes} max={hoyLima().slice(0, 7)} />
        </CampoFiltro>
      </Filtros>

      {r.enCurso && (
        <p
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          data-testid="mes-en-curso"
        >
          El mes todavía no termina: el total puede cambiar. Declara con el mes cerrado.
        </p>
      )}
      {!r.todosLosLocales && (
        <p className="text-sm text-muted-foreground" data-testid="solo-su-tienda">
          Ves solo tu tienda: la declaración suma todas.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Cifra
          titulo="Bolsas"
          valor={String(r.total.bolsas)}
          testId="bolsas-total"
          nota={
            r.anuladas > 0
              ? `${String(r.anuladas)} más en ventas anuladas, que no suman.`
              : undefined
          }
        />
        <Cifra
          titulo="ICBPER"
          valor={formatoSoles(r.total.impuesto)}
          testId="icbper-total"
          nota="Se paga a SUNAT: no es venta de la tienda."
        />
        <Cifra
          titulo="Venta de bolsas"
          valor={formatoSoles(r.total.ventaNeta)}
          nota="Sin IGV ni ICBPER."
        />
        {r.conCostos && (
          <Cifra
            titulo="Margen de las bolsas"
            valor={montoONada(r.total.margen)}
            testId="margen-bolsas"
            nota={`Costaron ${montoONada(r.total.costo)}.`}
            tono={r.total.margen?.startsWith("-") ? "alerta" : "normal"}
          />
        )}
      </div>

      {r.porTienda.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="sin-bolsas">
          No se vendieron bolsas plásticas en este mes.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="tabla-bolsas">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">Tienda</th>
                <th className="px-4 py-3 text-right font-semibold">Bolsas</th>
                <th className="px-4 py-3 text-right font-semibold">ICBPER</th>
                <th className="px-4 py-3 text-right font-semibold">Venta sin impuestos</th>
                {r.conCostos && (
                  <>
                    <th className="px-4 py-3 text-right font-semibold">Costo</th>
                    <th className="px-4 py-3 text-right font-semibold">Margen</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {r.porTienda.map((t) => (
                <tr key={t.localId} className="border-b">
                  <td className="px-4 py-3 font-medium">
                    {t.codigo} · {t.nombre}
                  </td>
                  <Celdas m={t} conCostos={r.conCostos} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="px-4 py-3">Total</td>
                <Celdas m={r.total} conCostos={r.conCostos} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
