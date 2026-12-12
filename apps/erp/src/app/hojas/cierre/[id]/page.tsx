import {
  comparar,
  esErrorDeNegocio,
  leerReporteCierre,
  monto,
  type ReporteCierre,
} from "@aspire/core";
import { MEDIOS_ARQUEO, MEDIOS_TURNO } from "@aspire/core/cliente";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, NOMBRE_MEDIO_PAGO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { ESTILOS_ROLLO, Fila } from "../../rollo";
import { AccionesCierre } from "./imprimir";

export const metadata: Metadata = { title: "Reporte de cierre" };

const positivo = (valor: string) => comparar(monto(valor), monto("0")) > 0;

function VistaCierre({ r }: { r: ReporteCierre }) {
  const conPagos = MEDIOS_TURNO.filter((m) => r.resumen.porMedio[m].pagos > 0);
  const conReembolso = MEDIOS_ARQUEO.filter((m) => positivo(r.resumen.reembolsos[m]));
  return (
    <article className="ticket" data-testid="reporte-cierre">
      <div className="centro">
        <p className="grande">REPORTE DE CIERRE</p>
        <p>
          {r.localNombre} · {r.cajaNombre}
        </p>
      </div>
      <div className="separador" />
      <Fila izquierda="Abrió" derecha={r.abiertoPor} />
      <Fila izquierda="" derecha={formatoFechaHora(r.abiertoEn)} />
      <Fila izquierda="Cerró" derecha={r.cerradoPor} />
      <Fila izquierda="" derecha={formatoFechaHora(r.cerradoEn)} />
      <Fila izquierda="Fondo inicial" derecha={formatoSoles(r.fondoInicial)} />
      {r.observacionApertura && <p>Apertura: {r.observacionApertura}</p>}

      <div className="separador" />
      <p className="fuerte">VENTAS</p>
      <Fila
        izquierda={`${String(r.resumen.ventas.cantidad)} venta(s)`}
        derecha={formatoSoles(r.resumen.ventas.total)}
        testId="cierre-ventas"
      />
      {conPagos.map((m) => (
        <Fila
          key={m}
          izquierda={`  ${NOMBRE_MEDIO_PAGO[m]} (${String(r.resumen.porMedio[m].pagos)})`}
          derecha={formatoSoles(r.resumen.porMedio[m].total)}
        />
      ))}
      {r.resumen.anuladas.cantidad > 0 && (
        <Fila
          izquierda={`Anuladas (${String(r.resumen.anuladas.cantidad)})`}
          derecha={formatoSoles(r.resumen.anuladas.total)}
        />
      )}
      {r.resumen.porMedio.nota_credito.pagos > 0 && (
        <p>Lo pagado con nota de crédito no es dinero: no se cuenta.</p>
      )}

      {(r.movimientos.length > 0 || conReembolso.length > 0) && (
        <>
          <div className="separador" />
          <p className="fuerte">MOVIMIENTOS</p>
          {r.movimientos.map((m, i) => (
            <Fila
              key={i}
              izquierda={`${m.tipo === "ingreso" ? "+" : "−"} ${m.motivo}`}
              derecha={formatoSoles(m.monto)}
            />
          ))}
          {conReembolso.map((m) => (
            <Fila
              key={m}
              izquierda={`− Reembolsos por falla (${NOMBRE_MEDIO_PAGO[m].toLowerCase()})`}
              derecha={formatoSoles(r.resumen.reembolsos[m])}
            />
          ))}
        </>
      )}

      <div className="separador" />
      <p className="fuerte">ARQUEO</p>
      {/* Sin los medios en cero (ni esperado ni contado): el rollo queda corto. */}
      {r.arqueo.map((f) => {
        const hay = comparar(monto(f.diferencia), monto("0")) !== 0;
        if (f.medio !== "efectivo" && !positivo(f.esperado) && !positivo(f.contado)) return null;
        return (
          <div key={f.medio} className="mb-1" data-testid={`cierre-arqueo-${f.medio}`}>
            <p className="fuerte">{NOMBRE_MEDIO_PAGO[f.medio]}</p>
            <Fila izquierda="  Esperado" derecha={formatoSoles(f.esperado)} />
            <Fila izquierda="  Contado" derecha={formatoSoles(f.contado)} />
            <Fila izquierda="  Diferencia" derecha={hay ? formatoSoles(f.diferencia) : "0.00"} />
          </div>
        );
      })}
      {r.observacion && <p data-testid="cierre-observacion">Observación: {r.observacion}</p>}
      {r.hayDiferencia && <p className="marca">CON DIFERENCIAS</p>}

      <div className="separador" />
      <Fila izquierda="Queda en la caja" derecha={formatoSoles(r.fondoQueda)} />
      <div className="fila grande" data-testid="cierre-retiro">
        <span>RETIRO A BÓVEDA</span>
        <span>{formatoSoles(r.retiroBoveda)}</span>
      </div>
      {r.faltaFondo && (
        <p>No alcanzó para el fondo de {formatoSoles(r.fondoFijo)}: quedó todo en la caja.</p>
      )}
      <div className="separador" />
      <p className="centro">Firma de quien cerró</p>
      <p className="centro firma">______________________</p>
    </article>
  );
}

/**
 * Reporte de cierre para la ticketera de 80 mm (pos.md, sección 10). Solo de un turno cerrado.
 * Con `?imprimir=1` (recién cerrado) abre la impresión sola y muestra «Terminar»; con
 * `?desde=turnos` (desde «Turnos» del ERP), vuelve a esa lista y no muestra «Terminar». Lo autoriza
 * `core` (`caja.abrir_cerrar` o `reportes.ventas` en la tienda).
 */
export default async function HojaCierrePagina({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ imprimir?: string | string[]; desde?: string | string[] }>;
}) {
  const { actor } = await requerirSesion();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const reporte = await leerReporteCierre(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && ["TURNO_NO_EXISTE", "TURNO_ABIERTO"].includes(error.codigo)) {
      notFound();
    }
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  });
  if (!reporte) {
    return (
      <main className="p-8">
        <SinPermiso />
      </main>
    );
  }
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const consulta = await searchParams;
  const alAbrir = consulta.imprimir === "1";
  const desdeTurnos = consulta.desde === "turnos";

  return (
    <main className="min-h-dvh bg-white">
      <style nonce={nonce}>{ESTILOS_ROLLO}</style>
      <div className="no-imprimir mx-auto flex max-w-2xl flex-col items-center gap-4 p-6">
        <p className="text-sm text-muted-foreground" data-testid="cierre-registrado">
          Turno de {reporte.cajaNombre} cerrado el {formatoFechaHora(reporte.cerradoEn)}
        </p>
        <AccionesCierre
          alAbrir={alAbrir}
          enCaja={alAbrir && !desdeTurnos}
          desdeTurnos={desdeTurnos}
        />
      </div>
      <VistaCierre r={reporte} />
    </main>
  );
}
