import {
  esquemaFiltrosDevoluciones,
  LIMITE_REPORTE_DEVOLUCIONES,
  listarDevoluciones,
  localesPermitidos,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { tiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Devoluciones" };

/** Días hacia atrás que se muestran si no se elige el rango (incluido hoy). */
const DIAS_POR_DEFECTO = 30;

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

const NOMBRE_MOTIVO_DEVOLUCION = {
  cambio: "Cambio",
  falla: "Falla",
  cancelacion: "Cancelación",
  recojo_vencido: "Recojo no retirado",
  anticipo: "Adelanto devuelto",
} as const;

const prendas = (n: number) => `${String(n)} ${n === 1 ? "prenda" : "prendas"}`;

function Cifra({ titulo, valor, testId }: { titulo: string; valor: string; testId: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="text-lg font-semibold" data-testid={testId}>
        {valor}
      </p>
    </div>
  );
}

// «Devoluciones» (docs/modulos/pos.md, pantalla 13; entrega C5): por periodo, tienda, vendedora
// que vendió, SKU y motivo, con cuántas por falla, para detectar abusos y productos con
// problemas. Lo autoriza `core` (`reportes.ventas`; la encargada, solo su tienda). Sin costos.
export default async function PaginaDevoluciones({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "reportes.ventas")) return <SinPermiso />;

  const crudo = await searchParams;
  const ahora = new Date();
  const { tiendas, activa } = await tiendaActiva(actor);
  // Sin el parámetro, la tienda activa y los últimos 30 días; vacío es «Todas» o sin límite.
  const filtros = esquemaFiltrosDevoluciones.parse({
    localId: crudo.localId === undefined ? (activa?.id ?? null) : valor(crudo.localId),
    desde:
      crudo.desde === undefined
        ? hoyLima(new Date(ahora.getTime() - (DIAS_POR_DEFECTO - 1) * 86_400_000))
        : valor(crudo.desde),
    hasta: crudo.hasta === undefined ? hoyLima(ahora) : valor(crudo.hasta),
    vendedoraId: valor(crudo.vendedoraId),
    motivo: valor(crudo.motivo),
    sku: valor(crudo.sku) ?? "",
  });
  // Una tienda que no es suya (URL a mano) cae a las que puede ver.
  const localId = tiendas.some((t) => t.id === filtros.localId) ? filtros.localId : null;
  const { totales, lineas, vendedoras } = await listarDevoluciones(actor, {
    ...filtros,
    localId,
  });
  // La nota impresa pide `comprobantes.ver` (el gerente y operaciones no lo tienen).
  const verNota = localesPermitidos(actor, "comprobantes.ver");
  const puedeVerNota = (id: string) => verNota === "todos" || verNota.includes(id);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Devoluciones</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Lo devuelto por prenda, con quién la vendió y el motivo. Sirve para ver productos con
          fallas y cambios que se repiten.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        {tiendas.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Tienda</span>
            <Selector name="localId" defaultValue={localId ?? ""} className="w-48">
              <option value="">Todas</option>
              {tiendas.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nombre}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Desde</span>
          <Input type="date" name="desde" defaultValue={filtros.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={filtros.hasta ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Vendió</span>
          <Selector name="vendedoraId" defaultValue={filtros.vendedoraId ?? ""} className="w-48">
            <option value="">Todas</option>
            {vendedoras.map((v) => (
              <option key={v.id} value={v.id}>
                {v.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Motivo</span>
          <Selector name="motivo" defaultValue={filtros.motivo ?? ""} className="w-44">
            <option value="">Todos</option>
            <option value="cambio">Cambio</option>
            <option value="falla">Falla</option>
            <option value="cancelacion">Cancelación</option>
            <option value="recojo_vencido">Recojo no retirado</option>
            <option value="anticipo">Adelanto devuelto</option>
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">SKU o producto</span>
          <Input name="sku" defaultValue={filtros.sku ?? ""} className="w-48" maxLength={60} />
        </label>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Cifra
          titulo="Devoluciones"
          valor={String(totales.devoluciones)}
          testId="total-devoluciones"
        />
        <Cifra titulo="Prendas" valor={String(totales.unidades)} testId="total-unidades" />
        <Cifra titulo="Monto" valor={formatoSoles(totales.total)} testId="total-monto" />
        <Cifra
          titulo="Por falla"
          valor={`${String(totales.devolucionesPorFalla)} (${prendas(totales.unidadesPorFalla)})`}
          testId="total-falla"
        />
      </div>

      {lineas.length === 0 ? (
        <p
          className="rounded-xl border bg-card p-8 text-center text-muted-foreground"
          data-testid="sin-devoluciones"
        >
          No hay devoluciones con esos filtros.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" aria-label="Devoluciones">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="p-3 font-semibold">Fecha</th>
                {tiendas.length > 1 && <th className="p-3 font-semibold">Tienda</th>}
                <th className="p-3 font-semibold">Prenda</th>
                <th className="p-3 text-right font-semibold">Cant.</th>
                <th className="p-3 text-right font-semibold">Monto</th>
                <th className="p-3 font-semibold">Motivo</th>
                <th className="p-3 font-semibold">Vendió</th>
                <th className="p-3 font-semibold">Registró</th>
                <th className="p-3 font-semibold">Venta · Nota</th>
              </tr>
            </thead>
            <tbody>
              {lineas.map((l) => (
                <tr
                  key={l.devolucionLineaId}
                  className="border-b last:border-0"
                  data-testid="devolucion-linea"
                  data-devolucion-id={l.devolucionId}
                >
                  <td className="p-3 whitespace-nowrap">{formatoFechaHora(l.fecha)}</td>
                  {tiendas.length > 1 && <td className="p-3 whitespace-nowrap">{l.localNombre}</td>}
                  <td className="min-w-56 p-3">
                    <p>{l.descripcion}</p>
                    <p className="text-xs text-muted-foreground">{l.codigoSku}</p>
                  </td>
                  <td className="p-3 text-right">{l.cantidad}</td>
                  <td className="p-3 text-right whitespace-nowrap">{formatoSoles(l.total)}</td>
                  <td className="p-3 whitespace-nowrap">
                    {l.motivo === "falla" ? (
                      <span className="font-semibold text-destructive">
                        Falla{l.reembolso && " · reembolso"}
                      </span>
                    ) : (
                      NOMBRE_MOTIVO_DEVOLUCION[l.motivo]
                    )}
                  </td>
                  <td className="p-3 whitespace-nowrap">{l.vendedora}</td>
                  <td className="p-3 whitespace-nowrap">{l.registro}</td>
                  <td className="p-3 whitespace-nowrap">
                    {l.ventaOriginal ?? "—"}
                    {" · "}
                    {l.notaCreditoId && l.notaCredito && puedeVerNota(l.localId) ? (
                      // Carga completa: la hoja trae su propio <style> con el nonce (CSP).
                      <a
                        href={`/hojas/nota-credito/${l.notaCreditoId}?desde=devoluciones`}
                        className="font-semibold text-aspire-azul underline"
                        data-testid="ver-nota"
                      >
                        {l.notaCredito}
                      </a>
                    ) : (
                      (l.notaCredito ?? "—")
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {lineas.length === LIMITE_REPORTE_DEVOLUCIONES && (
        <p className="text-sm text-muted-foreground">
          Se muestran las {LIMITE_REPORTE_DEVOLUCIONES} más recientes (los totales cuentan todas):
          acorta el rango de fechas para verlas.
        </p>
      )}
    </div>
  );
}
