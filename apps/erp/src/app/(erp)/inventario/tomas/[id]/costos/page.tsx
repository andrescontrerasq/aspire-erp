import {
  costosDeInventarioInicial,
  esErrorDeNegocio,
  obtenerToma,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionGuardarCostos } from "../../acciones";

export const metadata: Metadata = { title: "Costos del inventario inicial" };

/** Si todos los SKUs del producto tienen el mismo costo, ese es el del producto. */
function costoComun(skus: { costo: string | null; estimado: boolean }[]) {
  const [primero] = skus;
  if (!primero?.costo) return { costo: "", estimado: false };
  const iguales = skus.every((s) => s.costo === primero.costo && s.estimado === primero.estimado);
  return iguales
    ? { costo: primero.costo, estimado: primero.estimado }
    : { costo: "", estimado: false };
}

/** "25.000000" → "25.00" para el campo; mantiene los decimales que importan. */
function paraCampo(costo: string | null): string {
  if (!costo) return "";
  return costo.replace(/(\.\d{2}\d*?)0+$/, "$1");
}

export default async function PaginaCostos({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "costos.ver")) return <SinPermiso />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const toma = await obtenerToma(actor, id).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "TOMA_NO_EXISTE") notFound();
    throw error;
  });
  if (toma.tipo !== "inicial" || !toma.ajuste) notFound();
  const { ajuste, productos } = await costosDeInventarioInicial(actor, toma.ajuste.id);
  const pendiente = ajuste.estado === "borrador";

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={`/inventario/tomas/${toma.id}`} className="hover:underline">
            {toma.numero}
          </Link>{" "}
          / Costos
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Costos del inventario inicial
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Costo unitario <strong>sin IGV</strong> (si pagaste S/ 35.40 con IGV, son S/ 30.00). El
          del producto vale para todas sus tallas y colores; si alguna talla costó distinto, ponlo
          en su fila. Si no lo sabes, pon un costo aproximado y márcalo como estimado.
        </p>
      </div>

      {!pendiente && (
        <p className="text-sm" data-testid="costos-cerrados">
          El ajuste {ajuste.numero} ya no está pendiente: sus costos no se cambian.
        </p>
      )}

      <FormularioAccion
        accion={accionGuardarCostos.bind(null, ajuste.id, toma.id)}
        boton="Guardar costos"
        className="space-y-4"
      >
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">Producto o SKU</th>
                <th className="px-4 py-3 text-right font-semibold">Unidades</th>
                <th className="px-4 py-3 font-semibold">Costo sin IGV (S/)</th>
                <th className="px-4 py-3 font-semibold">Estimado</th>
              </tr>
            </thead>
            <tbody>
              {productos.flatMap((p) => {
                const comun = costoComun(p.skus);
                return [
                  <tr key={p.productoId} className="border-b bg-secondary/40">
                    <td className="px-4 py-3 font-semibold">
                      {p.nombre}{" "}
                      <span className="font-normal text-muted-foreground">{p.codigo}</span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{p.unidades}</td>
                    <td className="px-4 py-3">
                      <Input
                        name={`costo-producto-${p.productoId}`}
                        defaultValue={paraCampo(comun.costo)}
                        inputMode="decimal"
                        placeholder="0.00"
                        aria-label={`Costo de ${p.codigo}`}
                        disabled={!pendiente}
                        className="w-28"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        name={`estimado-producto-${p.productoId}`}
                        defaultChecked={comun.estimado}
                        aria-label={`Costo estimado de ${p.codigo}`}
                        disabled={!pendiente}
                        className="size-4"
                      />
                    </td>
                  </tr>,
                  ...p.skus.map((s) => (
                    <tr key={s.skuId} className="border-b last:border-0">
                      <td className="px-4 py-2 pl-8 text-muted-foreground">
                        {s.codigoSku} {s.detalle && `· ${s.detalle}`}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{s.cantidad}</td>
                      <td className="px-4 py-2">
                        <Input
                          name={`costo-sku-${s.skuId}`}
                          defaultValue={comun.costo ? "" : paraCampo(s.costo)}
                          inputMode="decimal"
                          placeholder="Igual al producto"
                          aria-label={`Costo de ${s.codigoSku}`}
                          disabled={!pendiente}
                          className="w-28"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="checkbox"
                          name={`estimado-sku-${s.skuId}`}
                          defaultChecked={!comun.costo && s.estimado}
                          aria-label={`Costo estimado de ${s.codigoSku}`}
                          disabled={!pendiente}
                          className="size-4"
                        />
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      </FormularioAccion>

      <p className="text-sm">
        Cuando todos tengan costo, otra persona aprueba el{" "}
        <Link
          href={`/inventario/ajustes/${ajuste.id}`}
          className="font-semibold text-aspire-indigo hover:underline"
        >
          ajuste {ajuste.numero}
        </Link>
        .
      </p>
    </div>
  );
}
