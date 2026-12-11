import {
  esErrorDeNegocio,
  listarUsosDeCupon,
  obtenerCupon,
  puedeEnAlgunLocal,
  type CuponParaEditar,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { cn } from "@aspire/ui/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { NOMBRE_TIPO_DOCUMENTO_IDENTIDAD } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionDesactivarCupon, accionEditarCupon } from "../acciones";
import {
  alcanceCupon,
  canalesCupon,
  NOMBRE_CANAL_CUPON,
  NOMBRE_ESTADO_CUPON,
  NOMBRE_ESTADO_USO,
  NOMBRE_TIPO_CUPON,
  textoVigencia,
  tonoEstado,
  valorCupon,
} from "../formato";
import { FormularioCupon, type ValoresCupon } from "../formulario-cupon";
import { opcionesDeAlcance } from "../opciones";

export const metadata: Metadata = { title: "Cupón" };

const POR_PAGINA = 50;

const esquemaParams = z.object({
  guardado: z.enum(["activo", "por_aprobar", "desactivado"]).optional().catch(undefined),
  bajoCosto: z.coerce.number().int().min(1).optional().catch(undefined),
  desde: z.coerce.number().int().min(0).max(1_000_000).optional().catch(undefined),
});

const fechaHora = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Lima",
});

function aFormulario(c: CuponParaEditar): ValoresCupon {
  return {
    codigo: c.codigo,
    descripcion: c.descripcion,
    tipo: c.tipo,
    valor: c.valor ?? "",
    alcance: c.alcance,
    categoriaId: c.categoriaId ?? "",
    marcaId: c.marcaId ?? "",
    canalWeb: c.canalWeb,
    canalTienda: c.canalTienda,
    canalChat: c.canalChat,
    vigenteDesde: c.vigenteDesde ?? "",
    vigenteHasta: c.vigenteHasta ?? "",
    usosMaximos: c.usosMaximos === null ? "" : String(c.usosMaximos),
    usosPorDocumento: c.usosPorDocumento === null ? "" : String(c.usosPorDocumento),
    compraMinima: c.compraMinima ?? "",
    topeDescuento: c.topeDescuento ?? "",
  };
}

/**
 * Lo que pasó al guardar (CU-57 a CU-59). La confirmación sale siempre; si el cupón deja productos
 * bajo costo, se suma el aviso: por aprobar (lo guardó un gerente) o ya aprobado (un admin).
 */
function AvisoGuardado({
  estado,
  bajoCosto,
}: {
  estado: "activo" | "por_aprobar" | "desactivado";
  bajoCosto: number | undefined;
}) {
  const productos = bajoCosto === 1 ? "1 producto" : `${String(bajoCosto)} productos`;
  return (
    <div className="space-y-2">
      <p
        role="status"
        data-testid="mensaje-ok"
        className="rounded-md bg-success px-4 py-3 text-sm font-semibold text-success-foreground"
      >
        Cupón guardado.
      </p>
      {estado === "por_aprobar" ? (
        <p
          data-testid="aviso-por-aprobar"
          className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <strong>Deja productos bajo costo</strong>
          {bajoCosto ? ` (${productos})` : ""}. El cupón queda <strong>por aprobar</strong>: no se
          puede usar hasta que un admin lo apruebe en «Por aprobar».
        </p>
      ) : (
        bajoCosto !== undefined && (
          <p
            data-testid="aviso-bajo-costo"
            className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <strong>Deja productos bajo costo</strong> ({productos}). Como lo guardaste con el rol
            de admin, queda aprobado.
          </p>
        )
      )}
    </div>
  );
}

// La ficha de un cupón (docs/modulos/cupones.md, sección 5): sus reglas, la edición, desactivarlo
// y sus usos. El documento de cada uso sigue la regla de clientes.md (completo con `clientes.ver`).
export default async function PaginaCupon({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "cupones.gestionar")) return <SinPermiso />;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const p = esquemaParams.parse(await searchParams);
  const desde = p.desde ?? 0;

  let cupon: CuponParaEditar;
  try {
    cupon = await obtenerCupon(actor, id);
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "CUPON_NO_EXISTE") notFound();
    throw error;
  }
  const [usos, opciones] = await Promise.all([
    listarUsosDeCupon(actor, id, { limite: POR_PAGINA, desde }),
    opcionesDeAlcance(actor, [cupon.categoriaId, cupon.marcaId]),
  ]);
  const href = (d: number) => `/ventas/cupones/${id}${d > 0 ? `?desde=${String(d)}` : ""}#usos`;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link href="/ventas/cupones" className="text-sm text-aspire-indigo hover:underline">
        ← Cupones
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono font-display text-2xl font-bold text-aspire-azul">
          {cupon.codigo}
        </h1>
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs font-semibold",
            tonoEstado[cupon.estado],
          )}
          data-testid="estado-cupon"
        >
          {NOMBRE_ESTADO_CUPON[cupon.estado]}
        </span>
      </div>
      {p.guardado && <AvisoGuardado estado={p.guardado} bajoCosto={p.bajoCosto} />}

      <Tarjeta titulo="Resumen">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Descuento</dt>
            <dd className="font-semibold">
              {NOMBRE_TIPO_CUPON[cupon.tipo]} · {valorCupon(cupon.tipo, cupon.valor)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Alcance</dt>
            <dd className="font-semibold">
              {alcanceCupon(cupon.alcance, cupon.categoriaNombre ?? cupon.marcaNombre)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Canales</dt>
            <dd className="font-semibold">{canalesCupon(cupon)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Vigencia</dt>
            <dd className="font-semibold">
              {textoVigencia(cupon.vigenteDesde, cupon.vigenteHasta)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Usos</dt>
            <dd className="font-semibold">
              {cupon.usosMaximos ?? "Sin límite"} en total ·{" "}
              {cupon.usosPorDocumento ?? "sin límite"} por documento
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Compra mínima · tope</dt>
            <dd className="font-semibold">
              {cupon.compraMinima ? formatoSoles(cupon.compraMinima) : "—"} ·{" "}
              {cupon.topeDescuento ? formatoSoles(cupon.topeDescuento) : "—"}
            </dd>
          </div>
        </dl>
        {cupon.descripcion && (
          <p className="mt-4 text-sm text-muted-foreground">{cupon.descripcion}</p>
        )}
        <div className="mt-4 border-t pt-4">
          {cupon.estado === "desactivado" ? (
            <p className="text-sm text-muted-foreground" data-testid="nota-desactivado">
              Cupón desactivado: ya no se puede usar. Los usos registrados se quedan.
            </p>
          ) : (
            <BotonAccion
              accion={accionDesactivarCupon.bind(null, cupon.id)}
              variante="destructive"
              confirmar={`¿Desactivar ${cupon.codigo}? Ya no se podrá usar; los usos registrados se quedan.`}
            >
              Desactivar cupón
            </BotonAccion>
          )}
        </div>
      </Tarjeta>

      <Tarjeta titulo="Usos" className="scroll-mt-4">
        <div id="usos" className="-mx-6 overflow-x-auto">
          <table className="w-full text-sm" data-testid="tabla-usos">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-6 py-2 font-semibold">Fecha</th>
                <th className="px-3 py-2 font-semibold">Canal</th>
                <th className="px-3 py-2 font-semibold">Documento</th>
                <th className="px-3 py-2 font-semibold">Venta o pedido</th>
                <th className="px-3 py-2 font-semibold">Estado</th>
                <th className="px-6 py-2 text-right font-semibold">Descuento</th>
              </tr>
            </thead>
            <tbody>
              {usos.filas.map((u) => (
                <tr key={u.id} className="border-b last:border-0">
                  <td className="px-6 py-2 whitespace-nowrap">{fechaHora.format(u.fecha)}</td>
                  <td className="px-3 py-2">{NOMBRE_CANAL_CUPON[u.canal]}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {u.numeroDocumento === null
                      ? "Sin documento"
                      : `${
                          NOMBRE_TIPO_DOCUMENTO_IDENTIDAD[
                            u.tipoDocumento as keyof typeof NOMBRE_TIPO_DOCUMENTO_IDENTIDAD
                          ] ?? u.tipoDocumento
                        } ${u.numeroDocumento}`}
                  </td>
                  <td className="px-3 py-2">
                    {[u.comprobante, u.pedidoNumero].filter(Boolean).join(" · ") || "—"}
                  </td>
                  <td className="px-3 py-2">{NOMBRE_ESTADO_USO[u.estado]}</td>
                  <td className="px-6 py-2 text-right tabular-nums">
                    {formatoSoles(u.descuentoTotal)}
                  </td>
                </tr>
              ))}
              {usos.filas.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-6 text-center text-muted-foreground">
                    Este cupón todavía no se ha usado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {(desde > 0 || usos.hayMas) && (
          <nav className="mt-4 flex items-center gap-3 text-sm" aria-label="Páginas de usos">
            {desde > 0 && (
              <Link
                href={href(Math.max(0, desde - POR_PAGINA))}
                className={variantesBoton({ variant: "outline", size: "sm" })}
              >
                ← Más recientes
              </Link>
            )}
            {usos.hayMas && (
              <Link
                href={href(desde + POR_PAGINA)}
                className={variantesBoton({ variant: "outline", size: "sm" })}
              >
                Más antiguos →
              </Link>
            )}
          </nav>
        )}
      </Tarjeta>

      <Tarjeta titulo="Editar">
        {cupon.estado === "desactivado" && (
          <p className="mb-4 text-sm text-muted-foreground">
            Está desactivado: los cambios se guardan, pero sigue sin poder usarse.
          </p>
        )}
        <FormularioCupon
          accion={accionEditarCupon.bind(null, cupon.id)}
          inicial={aFormulario(cupon)}
          categorias={opciones.categorias}
          marcas={opciones.marcas}
          boton="Guardar cambios"
        />
      </Tarjeta>
    </div>
  );
}
