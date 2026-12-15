import { accesoCrm, ORDEN_SEGMENTOS, resumenSegmentos, type SegmentoFicha } from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_CANAL_VENTA, NOMBRE_SEGMENTO } from "@/componentes/nombres";
import { EtiquetaSegmento } from "@/componentes/segmento";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Clientes por segmento" };

const QUE_HACER: Record<SegmentoFicha, string> = {
  en_riesgo:
    "Compraban seguido y llevan 3 a 6 meses sin volver: escríbeles antes de que se duerman.",
  dormido: "Más de 6 meses sin comprar: una novedad de temporada puede traerlos de vuelta.",
  nuevo: "Primera compra hace menos de 2 meses: la segunda compra decide si se quedan.",
  frecuente: "3 o más compras en el año: cuídalos con lo nuevo en su talla.",
  ocasional: "Compran de vez en cuando.",
  sin_compras: "Fichas registradas que aún no compran.",
};

function TablaCruzada({
  titulo,
  filas,
}: {
  titulo: string;
  filas: { nombre: string; porSegmento: Record<SegmentoFicha, number> }[];
}) {
  if (filas.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <thead className="border-b text-left text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-semibold">{titulo}</th>
            {ORDEN_SEGMENTOS.map((s) => (
              <th key={s} className="px-4 py-3 text-right font-semibold">
                {NOMBRE_SEGMENTO[s]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.nombre} className="border-b last:border-0">
              <td className="px-4 py-3 font-medium">{f.nombre}</td>
              {ORDEN_SEGMENTOS.map((s) => (
                <td key={s} className="px-4 py-3 text-right tabular-nums">
                  {f.porSegmento[s]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function PaginaClientesPorSegmento() {
  const { actor } = await requerirSesion();
  const acceso = accesoCrm(actor);
  if (!acceso.ver) return <SinPermiso />;
  const r = await resumenSegmentos(actor);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-aspire-azul">
            Clientes por segmento
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {r.total === 1 ? "1 cliente activo" : `${String(r.total)} clientes activos`} según
            cuándo y cuánto compran. Los segmentos se calculan cada vez con las compras de hoy.
          </p>
        </div>
        <div className="flex gap-2">
          {acceso.contactar && (
            <Link href="/clientes/contactar" className={variantesBoton()}>
              Para contactar
            </Link>
          )}
          <a
            href="/analisis/clientes/excel"
            className={cn(variantesBoton({ variant: "outline" }))}
            download
          >
            Descargar Excel
          </a>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ORDEN_SEGMENTOS.map((s) => (
          <div key={s} className="rounded-xl border bg-card p-4" data-testid={`segmento-${s}`}>
            <EtiquetaSegmento segmento={s} />
            <p className="mt-2 font-display text-3xl font-bold text-aspire-azul tabular-nums">
              {r.porSegmento[s].clientes}
            </p>
            <p className="text-sm text-muted-foreground">
              {formatoSoles(r.porSegmento[s].compradoUltimoAnio)} en 12 meses
            </p>
            <p className="mt-2 text-xs text-muted-foreground">{QUE_HACER[s]}</p>
          </div>
        ))}
      </div>

      <TablaCruzada
        titulo="Tienda principal"
        filas={r.porLocal.map((l) => ({ nombre: l.nombre, porSegmento: l.porSegmento }))}
      />
      <TablaCruzada
        titulo="Canal principal"
        filas={r.porCanal.map((c) => ({
          nombre: NOMBRE_CANAL_VENTA[c.canal] ?? c.canal,
          porSegmento: c.porSegmento,
        }))}
      />
    </div>
  );
}
