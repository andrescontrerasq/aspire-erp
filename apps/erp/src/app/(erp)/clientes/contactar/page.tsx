import { accesoCrm, listarParaContactar, SEGMENTOS_CRM } from "@aspire/core";
import { Button } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_CANAL_VENTA,
  NOMBRE_RESULTADO_CONTACTO,
  NOMBRE_SEGMENTO,
} from "@/componentes/nombres";
import { EtiquetaSegmento } from "@/componentes/segmento";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionRegistrarContacto } from "./acciones";
import { Filtros } from "@/componentes/filtros";

export const metadata: Metadata = { title: "Para contactar" };

const fechaCorta = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});

const lista = (v: unknown): unknown[] =>
  v === undefined ? [] : Array.isArray(v) ? (v as unknown[]) : [v];
const esquemaFiltros = z.object({
  segmento: z.preprocess(lista, z.array(z.enum(SEGMENTOS_CRM))).catch([]),
  tienda: z.uuid().optional().catch(undefined),
  canal: z
    .enum(["tienda", "whatsapp", "instagram", "facebook", "telefono", "web"])
    .optional()
    .catch(undefined),
  tipo: z.enum(["persona", "empresa", "todos"]).optional().catch(undefined),
  sinWhatsapp: z.literal("1").optional().catch(undefined),
  pagina: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});

export default async function PaginaParaContactar({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!accesoCrm(actor).contactar) return <SinPermiso />;

  const f = esquemaFiltros.parse(await searchParams);
  const r = await listarParaContactar(actor, {
    segmentos: f.segmento,
    localId: f.tienda ?? null,
    canal: f.canal ?? null,
    tipo: f.tipo ?? "persona",
    incluirSinWhatsapp: f.sinWhatsapp === "1",
    pagina: f.pagina ?? 1,
  });

  const hrefPagina = (pagina: number) => {
    const q = new URLSearchParams();
    for (const s of f.segmento) q.append("segmento", s);
    if (f.tienda) q.set("tienda", f.tienda);
    if (f.canal) q.set("canal", f.canal);
    if (f.tipo) q.set("tipo", f.tipo);
    if (f.sinWhatsapp) q.set("sinWhatsapp", "1");
    q.set("pagina", String(pagina));
    return `/clientes/contactar?${q.toString()}`;
  };
  const paginas = Math.max(1, Math.ceil(r.total / r.porPagina));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Para contactar</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Solo clientes que aceptaron recibir mensajes. Primero los que están en riesgo; dentro de
          cada grupo, los que más compraron. Quien ya recibió un mensaje no vuelve a aparecer por
          unos días.
        </p>
      </div>

      <Filtros className="md:gap-4">
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 font-semibold">Segmento</legend>
          {SEGMENTOS_CRM.map((s) => (
            <label key={s} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                name="segmento"
                value={s}
                defaultChecked={f.segmento.includes(s)}
                className="size-4"
              />
              {NOMBRE_SEGMENTO[s]}
            </label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Tienda principal</span>
          <Selector name="tienda" defaultValue={f.tienda ?? ""} className="w-44">
            <option value="">Todas</option>
            {r.locales.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Canal principal</span>
          <Selector name="canal" defaultValue={f.canal ?? ""} className="w-40">
            <option value="">Todos</option>
            {Object.entries(NOMBRE_CANAL_VENTA).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Tipo</span>
          <Selector name="tipo" defaultValue={f.tipo ?? "persona"} className="w-36">
            <option value="persona">Personas</option>
            <option value="empresa">Empresas</option>
            <option value="todos">Todos</option>
          </Selector>
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            name="sinWhatsapp"
            value="1"
            defaultChecked={f.sinWhatsapp === "1"}
            className="size-4"
          />
          Mostrar también sin WhatsApp
        </label>
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </Filtros>

      <p className="text-sm text-muted-foreground" data-testid="total-contactar">
        {r.total === 1 ? "1 cliente" : `${String(r.total)} clientes`}
      </p>

      {r.filas.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No hay clientes para contactar con estos filtros.
        </p>
      ) : (
        <ul className="space-y-3">
          {r.filas.map((c) => (
            <li
              key={c.clienteId}
              className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_auto]"
              data-testid="fila-contactar"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/clientes/${c.clienteId}`}
                    className="font-semibold text-aspire-indigo hover:underline"
                  >
                    {c.nombre}
                  </Link>
                  <EtiquetaSegmento segmento={c.segmento} />
                </div>
                <p className="text-sm text-muted-foreground">
                  {formatoSoles(c.totalComprado)} en {String(c.numeroCompras)}{" "}
                  {c.numeroCompras === 1 ? "compra" : "compras"}
                  {c.ultimaCompra && ` · última el ${fechaCorta.format(c.ultimaCompra)}`}
                  {c.tiendaPrincipal && ` · ${c.tiendaPrincipal}`}
                  {c.canalPrincipal &&
                    ` · ${NOMBRE_CANAL_VENTA[c.canalPrincipal] ?? c.canalPrincipal}`}
                </p>
                {c.ultimoContacto && (
                  <p className="text-xs text-muted-foreground">
                    Último contacto: {fechaCorta.format(c.ultimoContacto)}
                  </p>
                )}
                {c.enlaceWhatsapp ? (
                  <a
                    href={c.enlaceWhatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex h-9 items-center rounded-md bg-aspire-verde px-4 text-sm font-semibold text-aspire-noche hover:opacity-90"
                    data-testid="boton-whatsapp"
                  >
                    Escribir por WhatsApp
                  </a>
                ) : (
                  <p className="text-sm font-semibold text-destructive">
                    Teléfono no apto para WhatsApp
                  </p>
                )}
              </div>
              <FormularioAccion
                accion={accionRegistrarContacto.bind(null, c.clienteId)}
                boton="Guardar resultado"
                variante="outline"
                tamano="sm"
                limpiar
                className="grid w-full gap-2 md:w-72"
              >
                <Selector name="resultado" defaultValue="" aria-label="Resultado" required>
                  <option value="" disabled>
                    Resultado…
                  </option>
                  {Object.entries(NOMBRE_RESULTADO_CONTACTO).map(([valor, nombre]) => (
                    <option key={valor} value={valor}>
                      {nombre}
                    </option>
                  ))}
                </Selector>
                <textarea
                  name="nota"
                  maxLength={300}
                  rows={2}
                  placeholder="Nota (opcional)"
                  aria-label="Nota"
                  className="rounded-md border bg-background px-3 py-2 text-sm"
                />
              </FormularioAccion>
            </li>
          ))}
        </ul>
      )}

      {paginas > 1 && (
        <nav className="flex items-center gap-3 text-sm" aria-label="Páginas">
          {r.pagina > 1 && (
            <Link href={hrefPagina(r.pagina - 1)} className="text-aspire-indigo hover:underline">
              ← Anterior
            </Link>
          )}
          <span>
            Página {String(r.pagina)} de {String(paginas)}
          </span>
          {r.pagina < paginas && (
            <Link href={hrefPagina(r.pagina + 1)} className="text-aspire-indigo hover:underline">
              Siguiente →
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
