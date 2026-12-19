import { esCero, miComision, monto } from "@aspire/core";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { formatoSoles } from "@/componentes/formatos";
import { requerirSesion } from "@/servidor/sesion";
import { textoPorcentaje } from "../comisiones/formatos";
import { SelectorMes } from "../componentes";
import { mesDe } from "../fechas";

export const metadata: Metadata = { title: "Mi comisión" };

function Dato({ etiqueta, valor, nota }: { etiqueta: string; valor: ReactNode; nota?: ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{valor}</dd>
      {nota && <dd className="text-xs text-muted-foreground">{nota}</dd>}
    </div>
  );
}

// «Mi comisión» (comisiones.md, sección 8; CM-26): cada vendedora ve solo la suya, cuánto lleva en
// el mes y cuánto le falta para el siguiente tramo.
export default async function PaginaMiComision({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const mes = mesDe((await searchParams).mes);
  const r = await miComision(actor, mes);
  const m = r?.mia ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Mi comisión</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Tu venta del mes sin IGV, menos lo devuelto, frente a tu meta. Mientras el mes está
          abierto es un estimado; el monto final se fija al cerrar el mes.
        </p>
      </div>
      {!r ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          Tu ficha no está marcada para comisionar. Si crees que es un error, consúltalo con tu
          encargada.
        </p>
      ) : (
        <>
          <SelectorMes mes={mes} ruta={(x) => `/personal/mi-comision?mes=${x}`} />
          {!r.esquema || !m ? (
            <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
              {r.esquema
                ? "No trabajaste con comisión en este mes."
                : "Aún no hay un esquema de comisión para este mes."}
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="estado-mi-comision">
                {r.estado === "abierto" ? (
                  <strong>Estimado al momento</strong>
                ) : (
                  <strong>Mes cerrado</strong>
                )}
                {r.siguiente && (
                  <>
                    {" "}
                    · te faltan <strong>{formatoSoles(r.siguiente.falta)}</strong> de venta neta
                    para llegar al {textoPorcentaje(r.siguiente.desdeCumplimiento)} de tu meta y
                    ganar el {textoPorcentaje(r.siguiente.tasa)} sobre todo el mes.
                  </>
                )}
              </p>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <Dato etiqueta="Venta neta" valor={formatoSoles(m.ventaNeta)} />
                <Dato
                  etiqueta="Meta"
                  valor={m.meta ? formatoSoles(m.meta) : "Sin meta"}
                  nota={m.meta ? undefined : "Ganas la tasa base"}
                />
                <Dato
                  etiqueta="Avance"
                  valor={m.cumplimiento === null ? "—" : textoPorcentaje(m.cumplimiento, 2)}
                />
                <Dato etiqueta="Tasa alcanzada" valor={textoPorcentaje(m.tasa)} />
                <Dato
                  etiqueta={r.estado === "abierto" ? "Comisión estimada" : "Comisión"}
                  valor={formatoSoles(m.comision)}
                />
                <Dato
                  etiqueta="Total con ajustes"
                  valor={formatoSoles(m.total)}
                  nota={
                    !esCero(monto(m.ajustes)) ? `Ajustes: ${formatoSoles(m.ajustes)}` : undefined
                  }
                />
              </dl>
              <p className="text-xs text-muted-foreground">
                Vendido {formatoSoles(m.comisionable)} (en liquidación {formatoSoles(m.liquidacion)}
                , que comisiona con factor {r.esquema.factorLiquidacion}) · devuelto{" "}
                {formatoSoles(m.devoluciones)}. No comisionan las ventas bajo costo, los servicios
                ni la web.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
