import {
  esErrorDeNegocio,
  listarClientes,
  listarProductos,
  puedeEnAlgunLocal,
  puedeVerListaComprobantes,
  type FilaClienteLista,
  type ProductoListado,
} from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Buscar" };

const MAX = 10;
const esquema = z.object({ q: z.string().trim().max(80).catch("") });
// «B001-15» o «F001-7»: un comprobante por su número.
const NUMERO_COMPROBANTE = /^[BF][A-Z0-9]{3}-\d{1,8}$/;

/**
 * Resultados del buscador general (revisión de diseño D5, 2026-12-19). Cada grupo sale solo si
 * la persona tiene el permiso de esa lista; las funciones de `core` lo vuelven a exigir.
 */
export default async function PaginaBuscar({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  const crudo = await searchParams;
  const { q } = esquema.parse({ q: Array.isArray(crudo.q) ? crudo.q[0] : (crudo.q ?? "") });

  const veProductos = puedeEnAlgunLocal(actor, "catalogo.ver");
  const veClientes = puedeEnAlgunLocal(actor, "clientes.ver");
  const numero = q.toUpperCase();
  const comprobante =
    NUMERO_COMPROBANTE.test(numero) && puedeVerListaComprobantes(actor) ? numero : null;

  let productos: ProductoListado[] = [];
  let clientes: FilaClienteLista[] = [];
  let avisoClientes: string | null = null;
  if (q.length >= 2) {
    const soloDigitos = /^\d+$/.test(q);
    [productos, clientes] = await Promise.all([
      veProductos ? listarProductos(actor, { texto: q, estado: "activos" }) : [],
      veClientes
        ? listarClientes(actor, {
            ...(soloDigitos ? { documento: q } : { nombre: q }),
            estado: "activos",
            pagina: 1,
          }).then(
            (l) => l.filas,
            (error: unknown) => {
              if (!esErrorDeNegocio(error) || error.codigo !== "BUSQUEDA_MUY_CORTA") throw error;
              avisoClientes = error.message;
              return [];
            },
          )
        : [],
    ]);
  }
  const nada =
    q.length >= 2 && productos.length === 0 && clientes.length === 0 && comprobante === null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Buscar</h1>
        <form action="/buscar" role="search" className="mt-3 flex gap-2">
          <label htmlFor="buscar-q" className="sr-only">
            Búsqueda general
          </label>
          <input
            id="buscar-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={80}
            autoComplete="off"
            placeholder="Producto, código, cliente, DNI o comprobante"
            className="h-11 flex-1 rounded-md border bg-card px-3 text-sm"
          />
          <button
            type="submit"
            className="rounded-md bg-aspire-azul px-4 text-sm font-semibold text-white"
          >
            Buscar
          </button>
        </form>
        {q.length < 2 && (
          <p className="mt-2 text-sm text-muted-foreground">Escribe al menos 2 letras o números.</p>
        )}
      </div>

      {comprobante && (
        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-2 font-display text-lg font-bold text-aspire-azul">Comprobante</h2>
          <Link
            href={`/ventas/comprobantes?numero=${encodeURIComponent(comprobante)}&desde=2020-01-01`}
            className="font-semibold text-aspire-indigo hover:underline"
          >
            Ver {comprobante} en Comprobantes
          </Link>
        </section>
      )}

      {veProductos && q.length >= 2 && (
        <section className="rounded-xl border bg-card p-4" aria-label="Productos encontrados">
          <h2 className="mb-2 font-display text-lg font-bold text-aspire-azul">Productos</h2>
          {productos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún producto activo coincide.</p>
          ) : (
            <ul className="divide-y">
              {productos.slice(0, MAX).map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/catalogo/productos/${p.id}`}
                    className="flex min-h-11 items-center justify-between gap-3 py-2 hover:underline"
                  >
                    <span>
                      <span className="font-semibold">{p.nombre}</span>{" "}
                      <span className="text-sm text-muted-foreground">{p.codigo}</span>
                    </span>
                    <span className="shrink-0 text-sm text-muted-foreground">{p.categoria}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {productos.length > MAX && (
            <Link
              href={`/catalogo/productos?texto=${encodeURIComponent(q)}`}
              className="mt-2 inline-block text-sm font-semibold text-aspire-indigo hover:underline"
            >
              Ver todos en Productos
            </Link>
          )}
        </section>
      )}

      {veClientes && q.length >= 2 && (
        <section className="rounded-xl border bg-card p-4" aria-label="Clientes encontrados">
          <h2 className="mb-2 font-display text-lg font-bold text-aspire-azul">Clientes</h2>
          {avisoClientes ? (
            <p className="text-sm text-muted-foreground">{avisoClientes}</p>
          ) : clientes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún cliente coincide.</p>
          ) : (
            <ul className="divide-y">
              {clientes.slice(0, MAX).map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/clientes/${c.id}`}
                    className="flex min-h-11 items-center justify-between gap-3 py-2 hover:underline"
                  >
                    <span className="font-semibold">{c.nombre}</span>
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {c.numeroDocumento}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {nada && (
        <p className="text-sm text-muted-foreground">
          No encontramos nada con «{q}». Prueba con otra palabra o con el código.
        </p>
      )}
    </div>
  );
}
