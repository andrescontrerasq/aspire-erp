import {
  esErrorDeNegocio,
  leerFichaComercial,
  puedeEnAlgunLocal,
  type Actor,
  type FichaComercial,
} from "@aspire/core";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import {
  NOMBRE_CANAL_VENTA,
  NOMBRE_RESULTADO_CONTACTO,
  NOMBRE_SEGMENTO,
  formatoFechaHora,
} from "@/componentes/nombres";
import { EtiquetaSegmento } from "@/componentes/segmento";

const fechaCorta = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeZone: "America/Lima",
});

function Dato({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-semibold tabular-nums">{valor}</dd>
    </div>
  );
}

/**
 * Bloque «Compras» de la ficha (crm.md, sección 6): indicadores, segmento y lo que suele
 * comprar; el margen con `crm.ver_margen` y los contactos con `clientes.ver_contacto`. La
 * encargada solo lo ve si el cliente es de su tienda (CR-P1): si no, el bloque no aparece.
 */
export async function FichaComercialCliente({ actor, id }: { actor: Actor; id: string }) {
  if (!puedeEnAlgunLocal(actor, "crm.ver")) return null;
  let f: FichaComercial;
  try {
    f = await leerFichaComercial(actor, id);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    throw error;
  }
  const i = f.indicadores;
  const habitos = [
    ...f.habitos.categorias,
    ...f.habitos.marcas,
    ...f.habitos.tallas.map((t) => `Talla ${t}`),
  ];

  return (
    <Tarjeta titulo="Compras">
      <div className="space-y-4" data-testid="ficha-comercial">
        <div className="flex flex-wrap items-center gap-3">
          {f.segmento && <EtiquetaSegmento segmento={f.segmento} />}
          {f.telefonoARevisar && (
            <span
              className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-destructive"
              data-testid="telefono-a-revisar"
            >
              Número a revisar
            </span>
          )}
        </div>
        {i.numeroCompras === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no tiene compras.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Dato etiqueta="Total comprado" valor={formatoSoles(i.totalComprado)} />
            <Dato etiqueta="Compras" valor={String(i.numeroCompras)} />
            <Dato etiqueta="Ticket promedio" valor={formatoSoles(i.ticketPromedio ?? "0")} />
            <Dato
              etiqueta="Última compra"
              valor={
                i.ultimaCompra
                  ? `${fechaCorta.format(i.ultimaCompra)} (${hace(i.diasDesdeUltima)})`
                  : "—"
              }
            />
            <Dato
              etiqueta="Primera compra"
              valor={i.primeraCompra ? fechaCorta.format(i.primeraCompra) : "—"}
            />
            <Dato
              etiqueta="Canal principal"
              valor={
                i.canalPrincipal ? (NOMBRE_CANAL_VENTA[i.canalPrincipal] ?? i.canalPrincipal) : "—"
              }
            />
            <Dato etiqueta="Tienda principal" valor={i.localPrincipalNombre ?? "—"} />
            {f.margen && (
              <Dato
                etiqueta="Margen (sin IGV)"
                valor={`${formatoSoles(f.margen.margen)}${f.margen.margenPct ? ` · ${f.margen.margenPct} %` : ""}`}
              />
            )}
          </dl>
        )}
        {habitos.length > 0 && (
          <p className="text-sm">
            <span className="font-semibold">Suele llevar:</span> {habitos.join(" · ")}
          </p>
        )}
        {f.contactos && (
          <div>
            <h3 className="mb-2 text-sm font-semibold">Contactos</h3>
            {f.contactos.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nadie le ha escrito desde el CRM.</p>
            ) : (
              <ul className="space-y-2 text-sm" data-testid="contactos">
                {f.contactos.map((c) => (
                  <li key={`${c.fecha.toISOString()}-${c.usuario}`} className="border-l-2 pl-3">
                    <span className="font-semibold">{NOMBRE_RESULTADO_CONTACTO[c.resultado]}</span>{" "}
                    <span className="text-muted-foreground">
                      · {formatoFechaHora(c.fecha)} · {c.usuario} · era{" "}
                      {NOMBRE_SEGMENTO[c.segmento].toLowerCase()}
                    </span>
                    {c.nota && <p className="text-muted-foreground">{c.nota}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

/** «hoy», «hace 1 día» o «hace N días». */
function hace(dias: number | null): string {
  if (dias === null || dias <= 0) return "hoy";
  return dias === 1 ? "hace 1 día" : `hace ${String(dias)} días`;
}
