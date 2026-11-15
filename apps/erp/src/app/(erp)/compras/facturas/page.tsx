import {
  aTexto,
  esquemaFiltrosFacturas,
  listarFacturas,
  listarProveedores,
  monto,
  puedeEnAlgunLocal,
  sumar,
  type FacturaResumen,
} from "@aspire/core";
import { Button, variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import {
  formatoFecha,
  hoyLima,
  NOMBRE_ESTADO_FACTURA,
  NOMBRE_TIPO_DOCUMENTO_COMPRA,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";

export const metadata: Metadata = { title: "Facturas de proveedor" };

const LIMITE = 500;

function valor(v: string | string[] | undefined): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  return x && x.trim() !== "" ? x : null;
}

/** El mes en curso en Lima: del día 1 a hoy. */
function mesEnCurso(): { desde: string; hasta: string } {
  const hoy = hoyLima();
  return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy };
}

/** Suma de un campo de las facturas, con core/dinero (sin `number`). */
function suma(facturas: FacturaResumen[], campo: (f: FacturaResumen) => string | null): string {
  return aTexto(sumar(monto("0"), ...facturas.map((f) => monto(campo(f) ?? "0"))));
}

/**
 * Facturas del proveedor por periodo (sección 8 de compras.md), con base, IGV y total: lo que
 * usará el contador para el registro de compras. Por defecto, el mes en curso.
 */
export default async function PaginaFacturas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const crudo = await searchParams;
  // Sin filtros en la URL se abre en el mes en curso; con el formulario enviado, lo que diga.
  const enviado = "desde" in crudo || "hasta" in crudo;
  const porDefecto = mesEnCurso();
  const filtros = esquemaFiltrosFacturas.parse({
    desde: enviado ? valor(crudo.desde) : porDefecto.desde,
    hasta: enviado ? valor(crudo.hasta) : porDefecto.hasta,
    proveedorId: valor(crudo.proveedorId),
    estado: valor(crudo.estado),
  });
  const gestiona = puedeEnAlgunLocal(actor, "compras.gestionar");
  // Listar proveedores pide `proveedores.gestionar`: el contador filtra por periodo y estado.
  const [facturas, proveedores] = await Promise.all([
    listarFacturas(actor, filtros),
    puedeEnAlgunLocal(actor, "proveedores.gestionar") ? listarProveedores(actor) : [],
  ]);
  const registradas = facturas.filter((f) => f.estado === "registrada");
  const conPercepcion = registradas.some((f) => f.percepcion !== null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Facturas de proveedor</h1>
        <div className="flex flex-wrap gap-2">
          {puedeEnAlgunLocal(actor, "costos.ver") && (
            <Link href="/compras/diferencias" className={variantesBoton({ variant: "outline" })}>
              Diferencias de costo
            </Link>
          )}
          {gestiona && (
            <Link href="/compras/facturas/nueva" className={variantesBoton()}>
              Registrar factura
            </Link>
          )}
        </div>
      </div>

      <form className="flex flex-wrap items-end gap-3" aria-label="Filtros">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Emitidas desde</span>
          <Input type="date" name="desde" defaultValue={filtros.desde ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Hasta</span>
          <Input type="date" name="hasta" defaultValue={filtros.hasta ?? ""} className="w-40" />
        </label>
        {proveedores.length > 0 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Proveedor</span>
            <Selector
              name="proveedorId"
              defaultValue={filtros.proveedorId ?? ""}
              className="w-72 max-w-full"
            >
              <option value="">Todos</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.razonSocial}
                </option>
              ))}
            </Selector>
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Estado</span>
          <Selector name="estado" defaultValue={filtros.estado ?? ""} className="w-40">
            <option value="">Todas</option>
            {Object.entries(NOMBRE_ESTADO_FACTURA).map(([estado, nombre]) => (
              <option key={estado} value={estado}>
                {nombre}
              </option>
            ))}
          </Selector>
        </label>
        <Button type="submit" variant="outline">
          Filtrar
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Emisión</th>
              <th className="px-4 py-3 font-semibold">Documento</th>
              <th className="px-4 py-3 font-semibold">Proveedor</th>
              <th className="px-4 py-3 font-semibold">Estado</th>
              <th className="px-4 py-3 text-right font-semibold">Base imponible</th>
              <th className="px-4 py-3 text-right font-semibold">IGV</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
              {conPercepcion && <th className="px-4 py-3 text-right font-semibold">Percepción</th>}
            </tr>
          </thead>
          <tbody>
            {facturas.map((f) => (
              <tr
                key={f.id}
                className={`border-b last:border-0 ${f.estado === "anulada" ? "text-muted-foreground line-through decoration-1" : ""}`}
                data-testid={`factura-${f.serie}-${f.numero}`}
              >
                <td className="px-4 py-3 whitespace-nowrap">{formatoFecha(f.fechaEmision)}</td>
                <td className="px-4 py-3 font-medium whitespace-nowrap">
                  <Link
                    href={`/compras/facturas/${f.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {NOMBRE_TIPO_DOCUMENTO_COMPRA[f.tipoDocumento]} {f.serie}-{f.numero}
                  </Link>
                </td>
                <td className="px-4 py-3">
                  {f.proveedor}
                  <span className="block text-xs text-muted-foreground">RUC {f.rucProveedor}</span>
                </td>
                <td className="px-4 py-3 whitespace-nowrap no-underline">
                  {NOMBRE_ESTADO_FACTURA[f.estado]}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.baseImponible)}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.igv)}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(f.total)}
                </td>
                {conPercepcion && (
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                    {f.percepcion ? formatoSoles(f.percepcion) : "—"}
                  </td>
                )}
              </tr>
            ))}
            {facturas.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  No hay facturas con estos filtros.
                </td>
              </tr>
            )}
          </tbody>
          {registradas.length > 0 && (
            <tfoot className="border-t font-semibold" data-testid="totales-periodo">
              <tr>
                <td colSpan={4} className="px-4 py-3">
                  Registradas ({registradas.length})
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(suma(registradas, (f) => f.baseImponible))}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(suma(registradas, (f) => f.igv))}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  {formatoSoles(suma(registradas, (f) => f.total))}
                </td>
                {conPercepcion && (
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                    {formatoSoles(suma(registradas, (f) => f.percepcion))}
                  </td>
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Base, IGV y total son la suma de las líneas de cada documento; las anuladas no suman.
        {facturas.length === LIMITE &&
          " Se muestran las 500 más recientes: acota el periodo para ver todas."}
      </p>
    </div>
  );
}
