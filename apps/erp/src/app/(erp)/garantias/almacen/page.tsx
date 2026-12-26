import {
  bandejaGarantias,
  listarAlmacenes,
  listarProveedores,
  puedeEnAlgunLocal,
  unidadesEnAlmacenGarantia,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { formatoSoles } from "@/componentes/formatos";
import { formatoFechaHora } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { FormularioLiquidar } from "./formulario";

export const metadata: Metadata = { title: "Almacén de garantía" };

// Las unidades falladas que siguen dentro de la empresa (garantias.md, 6.4): las de un caso con el
// cliente y las que llegan por la devolución por falla del POS (GS-42), para liquidarlas con el
// proveedor. A los 60 días sin proveedor se avisa.
export default async function PaginaAlmacenGarantia() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "garantias.gestionar")) return <SinPermiso />;
  const [unidades, casos, almacenes, proveedores] = await Promise.all([
    unidadesEnAlmacenGarantia(actor),
    bandejaGarantias(actor),
    listarAlmacenes(actor).catch(() => []),
    listarProveedores(actor).catch(() => []),
  ]);
  const sinRecoger = casos.filter((c) => c.sinRecoger);
  const destinos = almacenes
    .filter((a) => a.tipo === "normal")
    .map((a) => ({ id: a.id, nombre: `${a.localNombre ?? a.local ?? ""} · ${a.nombre}` }));
  const verCostos = unidades.some((u) => u.costoEnRiesgo !== null);

  return (
    <div className="space-y-6">
      <Link href="/garantias" className="text-sm text-aspire-indigo hover:underline">
        ← Garantías
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Almacén de garantía</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Lo que está aquí no se vende ni se transfiere. Cuando el proveedor responde por la unidad,
        se liquida: la repone, da una nota de crédito o no la cubre.
      </p>

      {sinRecoger.length > 0 && (
        <section className="space-y-2 rounded-xl border bg-card p-4" data-testid="sin-recoger">
          <h2 className="font-display text-lg font-bold text-aspire-azul">Sin recoger</h2>
          <ul className="text-sm">
            {sinRecoger.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/garantias/${c.id}`}
                  className="font-medium text-aspire-indigo hover:underline"
                >
                  {c.numero}
                </Link>{" "}
                · {c.productoNombre} · el cliente no lo recoge desde hace 90 días o más.
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul className="space-y-4">
        {unidades.map((u) => (
          <li
            key={`${u.origen}-${u.id}`}
            className="space-y-3 rounded-xl border bg-card p-4"
            data-testid={`unidad-${u.numero ?? u.id}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">
                  {u.productoNombre}
                  {u.cantidad > 1 && ` × ${String(u.cantidad)}`}
                </p>
                <p className="text-sm text-muted-foreground">
                  {u.localNombre} · entró {formatoFechaHora(u.desde)} ·{" "}
                  {u.numero ? (
                    <Link
                      href={`/garantias/${u.id}`}
                      className="text-aspire-indigo hover:underline"
                    >
                      Caso {u.numero}
                    </Link>
                  ) : (
                    "Devolución por falla del POS (sin caso)"
                  )}
                  {u.serie && ` · S/N ${u.serie}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {u.olvidada && (
                  <span
                    className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive"
                    data-testid="olvidada"
                  >
                    Olvidada: 60 días o más
                  </span>
                )}
                {verCostos && u.costoEnRiesgo && (
                  <span className="tabular-nums">En riesgo {formatoSoles(u.costoEnRiesgo)}</span>
                )}
              </div>
            </div>
            <FormularioLiquidar
              origen={u.origen}
              id={u.id}
              proveedores={proveedores.map((p) => ({ id: p.id, nombre: p.razonSocial }))}
              almacenes={destinos}
              proveedorInicial={u.proveedorId ?? ""}
              conSerie={u.serie !== null}
            />
          </li>
        ))}
        {unidades.length === 0 && (
          <li className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            No hay unidades en el almacén de garantía.
          </li>
        )}
      </ul>
    </div>
  );
}
