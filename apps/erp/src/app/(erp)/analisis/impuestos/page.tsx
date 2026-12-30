import {
  esquemaFiltrosImpuestos,
  puedeEnAlgunLocal,
  reporteImpuestos,
  type AvisoLimiteRer,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { formatoSoles } from "@/componentes/formatos";
import { hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { CampoFiltro, Cifra, consultaDe, Filtros, parametro, type ParametrosUrl } from "../comunes";

export const metadata: Metadata = { title: "Impuestos del mes" };

const MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

function nombreMes(mes: string): string {
  const [anio, m] = mes.split("-");
  return `${MESES[Number(m) - 1] ?? mes} de ${anio ?? ""}`;
}

function conMayuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function textoAviso(aviso: AvisoLimiteRer, que: string): string {
  if (aviso === "superado") {
    return `Las ${que} del año pasaron el tope del RER. Habla con el contador cuanto antes: corresponde cambiar de régimen.`;
  }
  return `Las ${que} del año ya llegan al ${aviso} % del tope del RER. Conviene ver con el contador si toca cambiar de régimen.`;
}

// Impuestos del mes y límite del RER (docs/modulos/contabilidad.md §12, entrega 9.2b): cuánto
// separar para SUNAT y cuánto falta para el tope del régimen. Son estimados: declara el contador.
export default async function PaginaImpuestos({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "impuestos.ver")) return <SinPermiso />;
  const r = await reporteImpuestos(
    actor,
    esquemaFiltrosImpuestos.parse({ mes: parametro(await searchParams, "mes") }),
  );
  const m = r.actual;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Impuestos del mes</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          IGV y cuota del Régimen Especial (RER) estimados para {nombreMes(r.mes)}, con lo que ya
          está registrado en el sistema. Sirven para separar la plata: la cifra que se paga es la
          que declara el contador.
        </p>
      </div>

      <Filtros excel={`/analisis/impuestos/excel?${consultaDe({ mes: r.mes })}`}>
        <CampoFiltro etiqueta="Mes">
          <Input type="month" name="mes" defaultValue={r.mes} max={hoyLima().slice(0, 7)} />
        </CampoFiltro>
      </Filtros>

      {puedeEnAlgunLocal(actor, "impuestos.registros") && (
        <p className="text-sm">
          <a
            href={`/analisis/impuestos/registros?${consultaDe({ mes: r.mes })}`}
            className="font-semibold text-aspire-azul underline underline-offset-4"
            download
          >
            Descargar registros de ventas y compras para el contador
          </a>
          <span className="text-muted-foreground">
            {" "}
            (un renglón por comprobante, con lo pendiente o rechazado ante SUNAT aparte).
          </span>
        </p>
      )}

      {[
        r.avisoVentas && textoAviso(r.avisoVentas, "ventas"),
        r.avisoCompras && textoAviso(r.avisoCompras, "compras"),
      ]
        .filter((t): t is string => Boolean(t))
        .map((t) => (
          <p
            key={t}
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="aviso-tope-rer"
          >
            {t}
          </p>
        ))}

      {r.enCurso && (
        <p className="text-sm text-muted-foreground" data-testid="mes-en-curso">
          El mes todavía no termina: las cifras pueden cambiar.
        </p>
      )}

      {r.antesDelInicio || !m ? (
        <p className="text-sm text-muted-foreground" data-testid="antes-del-inicio">
          La empresa declara desde diciembre de 2026: no hay cifras de meses anteriores.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Cifra
              titulo="Total a separar"
              valor={formatoSoles(m.totalAPagar)}
              testId="total-a-pagar"
              nota="IGV más la cuota del RER."
            />
            <Cifra
              titulo="IGV a pagar"
              valor={formatoSoles(m.igvAPagar)}
              testId="igv-a-pagar"
              nota={
                m.saldoAFavorSiguiente !== "0.00"
                  ? `Queda ${formatoSoles(m.saldoAFavorSiguiente)} a favor para el mes siguiente.`
                  : `Ventas ${formatoSoles(m.igvVentas)} menos compras ${formatoSoles(m.igvCompras)}.`
              }
            />
            <Cifra
              titulo="Cuota del RER"
              valor={formatoSoles(m.cuotaRer, 0)}
              testId="cuota-rer"
              nota={`1.5 % de ${formatoSoles(m.baseVentas)} vendidos sin IGV.`}
            />
            <Cifra
              titulo="Ventas del año frente al tope"
              valor={formatoSoles(r.ventasDelAnio)}
              testId="ventas-del-anio"
              nota={`Tope del RER: ${formatoSoles(r.tope)} al año. Compras del año: ${formatoSoles(r.comprasDelAnio)}.`}
              tono={r.avisoVentas ? "alerta" : "normal"}
            />
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm whitespace-nowrap" data-testid="tabla-impuestos">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">Mes</th>
                  <th className="px-4 py-3 text-right font-semibold">Ventas sin IGV</th>
                  <th className="px-4 py-3 text-right font-semibold">IGV de ventas</th>
                  <th className="px-4 py-3 text-right font-semibold">IGV de compras</th>
                  <th className="px-4 py-3 text-right font-semibold">Percepciones</th>
                  <th className="px-4 py-3 text-right font-semibold">IGV a pagar</th>
                  <th className="px-4 py-3 text-right font-semibold">Cuota RER</th>
                  <th className="px-4 py-3 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {r.mesesDelAnio.map((f) => (
                  <tr key={f.mes} className="border-b">
                    <td className="px-4 py-3 font-medium">{conMayuscula(nombreMes(f.mes))}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatoSoles(f.baseVentas)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatoSoles(f.igvVentas)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatoSoles(f.igvCompras)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatoSoles(f.percepciones)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatoSoles(f.igvAPagar)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatoSoles(f.cuotaRer, 0)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      {formatoSoles(f.totalAPagar)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Ventas: boletas y facturas emitidas menos notas de crédito, sin las anuladas ni las
            rechazadas por SUNAT. Compras: facturas de proveedor, DUA y gastos de importación con
            factura; las boletas de proveedor no dan crédito.
          </p>
        </>
      )}
    </div>
  );
}
