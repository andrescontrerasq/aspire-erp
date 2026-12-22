import {
  consultarGarantia,
  esErrorDeNegocio,
  puedeEnAlgunLocal,
  type UnidadConsultada,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { ZodError } from "zod";
import { Tarjeta } from "@/componentes/campos";
import { formatoFecha, formatoFechaHora, NOMBRE_ESTADO_CASO } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { Button } from "@aspire/ui/button";

export const metadata: Metadata = { title: "Consultar garantía" };

const COMPROBANTE = /^[A-Za-z0-9]{4}-\d{1,8}$/;

// Consulta de garantía por serie o comprobante (garantias.md, sección 8): el producto, la venta
// y si la garantía sigue vigente. La serie y el plazo se ven en todas las tiendas; el cliente,
// solo en la de la venta (11.1 y 11.3).
export default async function PaginaConsultaGarantia({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "series.consultar")) return <SinPermiso />;
  const p = await searchParams;
  const crudo = (
    typeof p.comprobante === "string" ? p.comprobante : typeof p.q === "string" ? p.q : ""
  ).trim();
  let resultado: UnidadConsultada[] | null = null;
  let error: string | null = null;
  if (crudo !== "") {
    try {
      resultado = await consultarGarantia(
        actor,
        COMPROBANTE.test(crudo) ? { comprobante: crudo } : { serie: crudo },
      );
    } catch (e) {
      if (esErrorDeNegocio(e)) error = e.message;
      else if (e instanceof ZodError) error = e.issues[0]?.message ?? "Revisa lo que escribiste.";
      else throw e;
    }
  }
  const recibe = puedeEnAlgunLocal(actor, "garantias.recibir");

  return (
    <div className="space-y-6">
      <Link href="/garantias" className="text-sm text-aspire-indigo hover:underline">
        ← Garantías
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">Consultar garantía</h1>
      <Tarjeta>
        <form
          className="flex flex-wrap items-end gap-3"
          role="search"
          aria-label="Consultar garantía"
        >
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Serie o comprobante</span>
            <Input
              name="q"
              defaultValue={crudo}
              placeholder="B001-123 o el número de serie"
              className="w-72"
              autoComplete="off"
              autoFocus
            />
          </label>
          <Button type="submit">Consultar</Button>
        </form>
      </Tarjeta>

      {error && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive"
          data-testid="consulta-error"
        >
          {error}
        </p>
      )}
      {resultado?.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="consulta-vacia">
          No se encontró una venta con ese dato. Revisa la serie o el comprobante.
        </p>
      )}
      <ul className="space-y-4">
        {resultado?.map((u) => (
          <li key={`${u.ventaLineaId}-${u.serie ?? ""}`}>
            <Tarjeta className="space-y-3" titulo={u.productoNombre}>
              <div data-testid="unidad-consultada" className="space-y-3">
                <p
                  className={
                    u.vigente
                      ? "font-semibold text-success-foreground"
                      : "font-semibold text-destructive"
                  }
                  data-testid="vigencia"
                >
                  {u.vence === null
                    ? "Sin garantía comercial: este producto no tiene plazo cargado."
                    : u.vigente
                      ? `Garantía vigente hasta el ${formatoFecha(u.vence)}`
                      : `Garantía vencida desde el ${formatoFecha(u.vence)}`}
                </p>
                <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                  {u.serie && (
                    <>
                      <dt className="mt-2 text-xs uppercase tracking-wide text-muted-foreground sm:mt-0 sm:text-sm sm:normal-case sm:tracking-normal">
                        Serie
                      </dt>
                      <dd>
                        {u.serie} · {u.estadoSerie}
                      </dd>
                    </>
                  )}
                  <dt className="mt-2 text-xs uppercase tracking-wide text-muted-foreground sm:mt-0 sm:text-sm sm:normal-case sm:tracking-normal">
                    Comprobante
                  </dt>
                  <dd>{u.comprobante ?? "—"}</dd>
                  <dt className="mt-2 text-xs uppercase tracking-wide text-muted-foreground sm:mt-0 sm:text-sm sm:normal-case sm:tracking-normal">
                    Venta
                  </dt>
                  <dd>
                    {formatoFechaHora(u.fechaVenta)} · {u.localNombre}
                  </dd>
                  <dt className="mt-2 text-xs uppercase tracking-wide text-muted-foreground sm:mt-0 sm:text-sm sm:normal-case sm:tracking-normal">
                    Cantidad vendida
                  </dt>
                  <dd>{u.cantidad}</dd>
                  {u.clienteNombre && (
                    <>
                      <dt className="mt-2 text-xs uppercase tracking-wide text-muted-foreground sm:mt-0 sm:text-sm sm:normal-case sm:tracking-normal">
                        Cliente
                      </dt>
                      <dd>
                        {u.clienteNombre}
                        {u.clienteTelefono && ` · ${u.clienteTelefono}`}
                      </dd>
                    </>
                  )}
                </dl>
                {u.casos.length > 0 && (
                  <div className="text-sm">
                    <p className="font-semibold">Casos anteriores</p>
                    <ul className="list-disc pl-5">
                      {u.casos.map((c) => (
                        <li key={c.id}>
                          <Link
                            href={`/garantias/${c.id}`}
                            className="text-aspire-indigo hover:underline"
                          >
                            {c.numero}
                          </Link>{" "}
                          · {NOMBRE_ESTADO_CASO[c.estado]} · {formatoFechaHora(c.recibidoEn)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {recibe && (
                  <Link
                    href={`/garantias/recibir?linea=${u.ventaLineaId}&q=${encodeURIComponent(crudo)}`}
                    className={variantesBoton()}
                    data-testid="recibir-en-garantia"
                  >
                    Recibir en garantía
                  </Link>
                )}
              </div>
            </Tarjeta>
          </li>
        ))}
      </ul>
    </div>
  );
}
