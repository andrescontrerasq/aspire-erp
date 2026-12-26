import {
  analisisGarantias,
  esquemaPeriodoGarantias,
  puedeEnAlgunLocal,
  type FilaCosto,
  type FilaTasa,
  type FilaTiempo,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFecha, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { CampoFiltro, formatoPct, parametro, type ParametrosUrl } from "../comunes";

export const metadata: Metadata = { title: "Análisis de garantías" };

/** Hace unos 6 meses: las fallas llegan con el tiempo, un período corto engaña. */
function haceSeisMeses(hoy: string): string {
  const [a, m, d] = hoy.split("-").map(Number) as [number, number, number];
  const f = new Date(Date.UTC(a, m - 7, d));
  return f.toISOString().slice(0, 10);
}

function TablaTasa({
  titulo,
  filas,
  testId,
}: {
  titulo: string;
  filas: FilaTasa[];
  testId: string;
}) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h2 className="font-display text-lg font-bold text-aspire-azul">{titulo}</h2>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 text-right font-semibold">Vendidas</th>
              <th className="px-4 py-3 text-right font-semibold">Casos procedentes</th>
              <th className="px-4 py-3 text-right font-semibold">Tasa de fallas</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.clave} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium">{f.nombre}</td>
                <td className="px-4 py-3 text-right tabular-nums">{f.unidades}</td>
                <td className="px-4 py-3 text-right tabular-nums">{f.procedentes}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatoPct(f.tasa)}
                  {f.pocosDatos && (
                    <span
                      className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold"
                      title="Menos de 20 unidades vendidas: la tasa no es confiable."
                    >
                      pocos datos
                    </span>
                  )}
                  {f.pocaMadurez && (
                    <span
                      className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold"
                      title="Aún no pasó la mitad del plazo de garantía: la tasa va a subir."
                    >
                      poca madurez
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  Sin ventas con garantía en el período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TablaCosto({
  titulo,
  filas,
  conPct,
}: {
  titulo: string;
  filas: FilaCosto[];
  conPct: boolean;
}) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg font-bold text-aspire-azul">{titulo}</h2>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 text-right font-semibold">Casos cerrados</th>
              <th className="px-4 py-3 text-right font-semibold">Unidades</th>
              <th className="px-4 py-3 text-right font-semibold">Reparación</th>
              <th className="px-4 py-3 text-right font-semibold">Costo total</th>
              <th className="px-4 py-3 text-right font-semibold">En riesgo</th>
              {conPct && <th className="px-4 py-3 text-right font-semibold">% de la venta</th>}
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.clave} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium">{f.nombre}</td>
                <td className="px-4 py-3 text-right tabular-nums">{f.casos}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatoSoles(f.costoUnidades)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatoSoles(f.costoReparacion)}
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">
                  {formatoSoles(f.costoTotal)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                  {formatoSoles(f.enRiesgo)}
                </td>
                {conPct && (
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatoPct(f.costoSobreVenta)}
                  </td>
                )}
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td
                  colSpan={conPct ? 7 : 6}
                  className="px-4 py-6 text-center text-muted-foreground"
                >
                  Sin garantías cerradas en el período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TablaTiempo({
  titulo,
  filas,
  nota,
}: {
  titulo: string;
  filas: FilaTiempo[];
  nota: string;
}) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-lg font-bold text-aspire-azul">{titulo}</h2>
      <p className="text-xs text-muted-foreground">{nota}</p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Nombre</th>
              <th className="px-4 py-3 text-right font-semibold">Casos</th>
              <th className="px-4 py-3 text-right font-semibold">Mediana (días)</th>
              <th className="px-4 py-3 text-right font-semibold">90 % en (días)</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.clave} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium">{f.nombre}</td>
                <td className="px-4 py-3 text-right tabular-nums">{f.casos}</td>
                <td className="px-4 py-3 text-right tabular-nums">{f.mediana ?? "—"}</td>
                <td className="px-4 py-3 text-right tabular-nums">{f.p90 ?? "—"}</td>
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  Sin casos cerrados en el período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function PaginaAnalisisGarantias({
  searchParams,
}: {
  searchParams: Promise<ParametrosUrl>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "garantias.analisis")) return <SinPermiso />;
  const p = await searchParams;
  const hoy = hoyLima();
  const periodo = esquemaPeriodoGarantias.safeParse({
    desde: parametro(p, "desde") ?? haceSeisMeses(hoy),
    hasta: parametro(p, "hasta") ?? hoy,
  });
  const valido = periodo.success ? periodo.data : { desde: haceSeisMeses(hoy), hasta: hoy };
  const r = await analisisGarantias(actor, valido);
  // Operaciones negocia con los proveedores sin ver montos de venta (11.1).
  const conPct = r.costoPorMarca.some((f) => f.costoSobreVenta !== null);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Garantías</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Qué marcas, modelos y proveedores fallan más, cuánto tarda en resolverse cada garantía y
          cuánto cuestan, del {formatoFecha(valido.desde)} al {formatoFecha(valido.hasta)}. Las
          fallas llegan con el tiempo: la tasa de un período reciente sube después.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Período">
        <CampoFiltro etiqueta="Desde">
          <Input type="date" name="desde" defaultValue={valido.desde} max={hoy} />
        </CampoFiltro>
        <CampoFiltro etiqueta="Hasta">
          <Input type="date" name="hasta" defaultValue={valido.hasta} max={hoy} />
        </CampoFiltro>
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </form>

      <section className="space-y-2" data-testid="a-revisar">
        <h2 className="font-display text-lg font-bold text-aspire-azul">
          Marcas y modelos a revisar
        </h2>
        <p className="text-xs text-muted-foreground">
          Los que superan el doble de la tasa promedio de su categoría.
        </p>
        {r.aRevisar.length > 0 ? (
          <ul className="space-y-1 rounded-xl border bg-card p-4 text-sm">
            {r.aRevisar.map((a) => (
              <li key={a.clave} className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">
                  {a.clave} <span className="text-muted-foreground">· {a.categoria}</span>
                </span>
                <span className="tabular-nums">
                  {formatoPct(a.tasa)} frente a {formatoPct(a.promedioCategoria)} de su categoría
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border bg-card px-4 py-4 text-sm text-muted-foreground">
            Ninguno supera el doble del promedio de su categoría.
          </p>
        )}
      </section>

      <TablaTasa titulo="Tasa de fallas por marca" filas={r.porMarca} testId="tasa-marca" />
      <TablaTasa titulo="Tasa de fallas por modelo" filas={r.porModelo} testId="tasa-modelo" />
      <TablaTasa
        titulo="Tasa de fallas por proveedor"
        filas={r.porProveedor}
        testId="tasa-proveedor"
      />
      <TablaTiempo
        titulo="Tiempo de resolución por proveedor"
        filas={r.tiempoPorProveedor}
        nota="Días desde que la tienda recibe el producto hasta que se cierra con el cliente."
      />
      <TablaTiempo
        titulo="Días con el proveedor"
        filas={r.diasConProveedor}
        nota="Días desde que se envía hasta que responde: quién deja al cliente esperando."
      />
      <TablaTiempo
        titulo="Tiempo de resolución por tienda"
        filas={r.tiempoPorTienda}
        nota="Mismo cálculo, por la tienda que recibió el caso."
      />
      <TablaCosto titulo="Costo por marca" filas={r.costoPorMarca} conPct={conPct} />
      <TablaCosto titulo="Costo por proveedor" filas={r.costoPorProveedor} conPct={conPct} />
      <p className="max-w-3xl text-xs text-muted-foreground">
        El costo cuenta las unidades que la empresa no recupera y las reparaciones que paga; una
        nota de crédito del proveedor que cubre el costo deja el costo en S/ 0.00. «En riesgo» es la
        unidad que sigue sin respuesta y no suma al costo.
      </p>
    </div>
  );
}
