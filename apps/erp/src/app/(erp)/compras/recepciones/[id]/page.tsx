import {
  esErrorDeNegocio,
  listarPorLiberar,
  obtenerRecepcion,
  puedeEnAlgunLocal,
  type RecepcionDetalle,
} from "@aspire/core";
import { variantesBoton } from "@aspire/ui/button";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BotonAccion } from "@/componentes/boton-accion";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import {
  formatoFechaHora,
  NOMBRE_AFECTACION_IGV,
  NOMBRE_ESTADO_RECEPCION,
  NOMBRE_TIPO_DOCUMENTO_COMPRA,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionLiberarRecepcion, accionRechazarRecepcion } from "../acciones";

export const metadata: Metadata = { title: "Recepción" };

const liberaciones = (n: number | null) => (n === 1 ? "1 liberación" : `${String(n)} liberaciones`);

/** El aviso tras registrar, liberar o rechazar (`?hecho=`), según cómo quedó la recepción. */
const AVISO_DE_ACCION: Record<string, (r: RecepcionDetalle) => string> = {
  registrada: (r) =>
    `Compra registrada. Necesita ${liberaciones(r.nivelesRequeridos)} y no entra al stock hasta ${r.nivelesRequeridos === 1 ? "tenerla" : "tenerlas"}.`,
  liberada: (r) =>
    r.estado === "por_liberar"
      ? "Diste tu liberación. Falta la siguiente."
      : "Liberada. La mercadería entró al stock.",
  rechazada: () => "Compra rechazada. No entra al stock.",
};

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

export default async function PaginaRecepcion({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.ver_documentos")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const r = await obtenerRecepcion(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "RECEPCION_NO_EXISTE") notFound();
    throw error;
  });
  // «Le toca liberar» usa la misma regla que liberar: lo que lista «Por liberar» para quien mira.
  const pendiente =
    r.estado === "por_liberar" && puedeEnAlgunLocal(actor, "compras.liberar")
      ? (await listarPorLiberar(actor)).find((c) => c.tipo === "recepcion" && c.id === r.id)
      : undefined;
  // La pantalla de etiquetas vuelve a verificar el local.
  const etiquetas = r.ingresadaEn !== null && puedeEnAlgunLocal(actor, "etiquetas.imprimir");
  const consulta = await searchParams;
  // `hasOwn`: un `?hecho=constructor` no debe alcanzar lo heredado del objeto.
  const aviso =
    typeof consulta.hecho === "string" && Object.hasOwn(AVISO_DE_ACCION, consulta.hecho)
      ? (AVISO_DE_ACCION[consulta.hecho]?.(r) ?? null)
      : null;
  const dadas = r.liberaciones.filter((l) => l.decision === "liberada").length;
  const registraFactura = r.estado === "liberada" && puedeEnAlgunLocal(actor, "compras.gestionar");

  return (
    <div className="space-y-6">
      <Link href="/compras/recepciones" className="text-sm text-aspire-indigo hover:underline">
        ← Recepciones
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-aspire-azul">
          Recepción {r.numero}{" "}
          <span
            className="align-middle text-base font-semibold text-muted-foreground"
            data-testid="estado-recepcion"
          >
            {NOMBRE_ESTADO_RECEPCION[r.estado]}
          </span>
        </h1>
        <div className="flex flex-wrap gap-2">
          {r.ordenCompraId && (
            <Link
              href={`/compras/ordenes/${r.ordenCompraId}`}
              className={variantesBoton({ variant: "outline" })}
            >
              Ver la orden
            </Link>
          )}
          {registraFactura && (
            <Link
              href={`/compras/facturas/nueva?proveedorId=${r.proveedorId}&recepcion=${r.id}`}
              className={variantesBoton({ variant: "outline" })}
            >
              Registrar factura
            </Link>
          )}
          {etiquetas && (
            <Link
              href={`/catalogo/etiquetas?recepcion=${r.id}`}
              className={variantesBoton({ variant: "outline" })}
            >
              Imprimir etiquetas
            </Link>
          )}
        </div>
      </div>
      {aviso && <Mensaje estado={{ ok: aviso }} />}

      <Tarjeta>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <Dato etiqueta="Proveedor">{r.proveedor}</Dato>
          <Dato etiqueta="Entra en">{r.local}</Dato>
          <Dato etiqueta="Registrada">{formatoFechaHora(r.fecha)}</Dato>
          <Dato etiqueta="Tipo">{r.ordenCompraId ? "Contra una orden" : "Compra sin orden"}</Dato>
          <Dato etiqueta="Comprobante">
            {r.conCreditoFiscal ? "Factura" : "Boleta o sin comprobante"}
          </Dato>
          <Dato etiqueta="Guía o comprobante del proveedor">{r.guiaProveedor ?? "—"}</Dato>
          <Dato etiqueta="Registrada por">{r.creadoPor}</Dato>
          {!r.ordenCompraId && (
            <Dato etiqueta="Liberaciones">
              {String(dadas)} de {String(r.nivelesRequeridos)}
            </Dato>
          )}
          <Dato etiqueta="Entró al stock">
            {r.ingresadaEn
              ? formatoFechaHora(r.ingresadaEn)
              : r.estado === "rechazada"
                ? "No (rechazada)"
                : "Todavía no: espera su liberación"}
          </Dato>
          {r.estado === "liberada" && (r.conCreditoFiscal || r.facturas.length > 0) && (
            <Dato etiqueta="Factura del proveedor">
              {r.facturas.length === 0
                ? "Sin registrar"
                : r.facturas.map((f, i) => (
                    <span key={f.id}>
                      {i > 0 && ", "}
                      <Link
                        href={`/compras/facturas/${f.id}`}
                        className={
                          f.estado === "anulada"
                            ? "text-muted-foreground line-through"
                            : "text-aspire-indigo hover:underline"
                        }
                      >
                        {NOMBRE_TIPO_DOCUMENTO_COMPRA[f.tipoDocumento]} {f.documento}
                      </Link>
                      {f.estado === "anulada" && " (anulada)"}
                    </span>
                  ))}
            </Dato>
          )}
          {r.observacion && (
            <div className="sm:col-span-3">
              <Dato etiqueta="Observación">
                <span className="whitespace-pre-line">{r.observacion}</span>
              </Dato>
            </div>
          )}
        </dl>
      </Tarjeta>

      <Tarjeta titulo="Productos">
        {r.lineas === null ? (
          <p className="text-sm text-muted-foreground" data-testid="sin-lineas">
            El detalle por producto muestra costos y no está disponible para tu rol. Los montos del
            documento están abajo.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-semibold">SKU</th>
                  <th className="py-2 pr-3 font-semibold">Producto</th>
                  <th className="py-2 pr-3 text-right font-semibold">Cantidad</th>
                  <th className="py-2 pr-3 text-right font-semibold">Unitario sin IGV</th>
                  <th className="py-2 pr-3 font-semibold">IGV</th>
                  <th className="py-2 pr-3 text-right font-semibold">Total</th>
                  <th className="py-2 text-right font-semibold">Costo al kardex</th>
                </tr>
              </thead>
              <tbody>
                {r.lineas.map((l) => (
                  <tr
                    key={l.id}
                    className="border-b last:border-0"
                    data-testid={`linea-${l.codigoSku}`}
                  >
                    <td className="py-2 pr-3 font-medium whitespace-nowrap">{l.codigoSku}</td>
                    <td className="py-2 pr-3">{l.producto}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{l.cantidad}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoCosto(l.valorUnitario)}
                    </td>
                    <td className="py-2 pr-3">
                      {NOMBRE_AFECTACION_IGV[
                        l.afectacionIgv as keyof typeof NOMBRE_AFECTACION_IGV
                      ] ?? l.afectacionIgv}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoSoles(l.total)}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap tabular-nums">
                      {formatoCosto(l.costoUnitario)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <dl className="mt-4 ml-auto grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm tabular-nums">
          {r.lineas && (
            <>
              <dt className="text-muted-foreground">Unidades</dt>
              <dd className="text-right">{r.lineas.reduce((n, l) => n + l.cantidad, 0)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Base imponible</dt>
          <dd className="text-right">{formatoSoles(r.baseImponible)}</dd>
          <dt className="text-muted-foreground">IGV</dt>
          <dd className="text-right">{formatoSoles(r.igv)}</dd>
          <dt className="font-semibold">Total</dt>
          <dd className="text-right font-semibold" data-testid="total-recepcion">
            {formatoSoles(r.total)}
          </dd>
        </dl>
      </Tarjeta>

      {pendiente && (
        <Tarjeta titulo="Te toca liberarla">
          <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
            Darías la liberación {pendiente.nivel} de {pendiente.nivelesRequeridos}.
            {pendiente.nivel === pendiente.nivelesRequeridos &&
              " Es la última: al liberar, la mercadería entra al stock."}{" "}
            Revisa proveedor, productos, precios y total antes de liberar.
          </p>
          <div className="flex flex-wrap items-start gap-6">
            <BotonAccion accion={accionLiberarRecepcion.bind(null, r.id)} variante="default">
              Liberar
            </BotonAccion>
            <FormularioAccion
              accion={accionRechazarRecepcion.bind(null, r.id)}
              boton="Rechazar"
              variante="destructive"
              className="flex flex-wrap items-end gap-3"
            >
              <Campo id="motivo" etiqueta="Motivo del rechazo">
                <Input id="motivo" name="motivo" maxLength={500} className="w-72 max-w-full" />
              </Campo>
            </FormularioAccion>
          </div>
        </Tarjeta>
      )}

      {r.liberaciones.length > 0 && (
        <Tarjeta titulo="Liberaciones">
          <ul className="divide-y text-sm" data-testid="historial-liberaciones">
            {r.liberaciones.map((l) => (
              <li key={`${String(l.nivel)}-${l.usuarioId}`} className="py-2">
                <span className="font-medium">
                  {l.decision === "liberada" ? "Liberó" : "Rechazó"}
                </span>{" "}
                {l.usuario} · nivel {l.nivel} · {formatoFechaHora(l.fecha)}
                {l.motivo && <span className="block">Motivo: {l.motivo}</span>}
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
    </div>
  );
}
