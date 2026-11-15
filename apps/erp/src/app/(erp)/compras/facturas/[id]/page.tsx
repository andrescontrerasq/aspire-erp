import { esCero, esErrorDeNegocio, monto, obtenerFactura, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Campo, Tarjeta } from "@/componentes/campos";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import {
  formatoFecha,
  formatoFechaHora,
  NOMBRE_AFECTACION_IGV,
  NOMBRE_ESTADO_FACTURA,
  NOMBRE_TIPO_DOCUMENTO_COMPRA,
} from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionAnularFactura } from "../acciones";

export const metadata: Metadata = { title: "Factura de proveedor" };

const AVISOS: Record<string, string> = {
  registrada: "Factura registrada.",
  anulada: "Factura anulada. Sus recepciones vuelven a figurar sin factura si no tienen otra.",
};

const afectacion = (codigo: string) =>
  NOMBRE_AFECTACION_IGV[codigo as keyof typeof NOMBRE_AFECTACION_IGV] ?? codigo;

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

export default async function PaginaFactura({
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
  const f = await obtenerFactura(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "FACTURA_NO_EXISTE") notFound();
    throw error;
  });
  const consulta = await searchParams;
  // `hasOwn`: un `?hecho=constructor` no debe alcanzar lo heredado del objeto.
  const aviso =
    typeof consulta.hecho === "string" && Object.hasOwn(AVISOS, consulta.hecho)
      ? AVISOS[consulta.hecho]
      : null;
  const anulable = f.estado === "registrada" && puedeEnAlgunLocal(actor, "compras.gestionar");
  const conRedondeo = !esCero(monto(f.diferenciaRedondeo));
  const documento = `${NOMBRE_TIPO_DOCUMENTO_COMPRA[f.tipoDocumento]} ${f.serie}-${f.numero}`;
  const sinDiferencias =
    f.diferencias !== null &&
    f.diferencias.costo.length === 0 &&
    f.diferencias.cantidad.length === 0;

  return (
    <div className="space-y-6">
      <Link href="/compras/facturas" className="text-sm text-aspire-indigo hover:underline">
        ← Facturas de proveedor
      </Link>
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        {documento}{" "}
        <span
          className="align-middle text-base font-semibold text-muted-foreground"
          data-testid="estado-factura"
        >
          {NOMBRE_ESTADO_FACTURA[f.estado]}
        </span>
      </h1>
      {aviso && <Mensaje estado={{ ok: aviso }} />}

      <Tarjeta>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <Dato etiqueta="Proveedor">
            {f.proveedor}
            <span className="block text-xs font-normal text-muted-foreground">
              RUC {f.rucProveedor}
            </span>
          </Dato>
          <Dato etiqueta="Emisión">{formatoFecha(f.fechaEmision)}</Dato>
          <Dato etiqueta="Vencimiento">
            {f.fechaVencimiento ? formatoFecha(f.fechaVencimiento) : "—"}
          </Dato>
          <Dato etiqueta="Registrada por">{f.creadoPor}</Dato>
          <div className="sm:col-span-2">
            <Dato etiqueta="Recepciones que cubre">
              {f.recepciones.map((r, i) => (
                <span key={r.id}>
                  {i > 0 && ", "}
                  <Link
                    href={`/compras/recepciones/${r.id}`}
                    className="text-aspire-indigo hover:underline"
                  >
                    {r.numero}
                  </Link>{" "}
                  <span className="font-normal text-muted-foreground">
                    ({formatoFechaHora(r.fecha)}, {formatoSoles(r.total)})
                  </span>
                </span>
              ))}
            </Dato>
          </div>
        </dl>
      </Tarjeta>

      <Tarjeta titulo="Líneas">
        {f.lineas === null ? (
          <p className="text-sm text-muted-foreground" data-testid="sin-lineas">
            El detalle por producto muestra costos y no está disponible para tu rol. Los montos del
            documento están abajo.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-semibold">SKU o gasto</th>
                  <th className="py-2 pr-3 font-semibold">Descripción</th>
                  <th className="py-2 pr-3 text-right font-semibold">Cantidad</th>
                  <th className="py-2 pr-3 text-right font-semibold">Unitario sin IGV</th>
                  <th className="py-2 pr-3 font-semibold">IGV</th>
                  <th className="py-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {f.lineas.map((l) => (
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
                    <td className="py-2 pr-3">{afectacion(l.afectacionIgv)}</td>
                    <td className="py-2 text-right whitespace-nowrap tabular-nums">
                      {formatoSoles(l.total)}
                    </td>
                  </tr>
                ))}
                {f.lineasGasto.map((l) => (
                  <tr key={l.id} className="border-b last:border-0" data-testid="linea-gasto">
                    <td className="py-2 pr-3 text-muted-foreground">Gasto</td>
                    <td className="py-2 pr-3">{l.descripcion}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{l.cantidad}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {formatoCosto(l.valorUnitario)}
                    </td>
                    <td className="py-2 pr-3">{afectacion(l.afectacionIgv)}</td>
                    <td className="py-2 text-right whitespace-nowrap tabular-nums">
                      {formatoSoles(l.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {f.lineas === null && f.lineasGasto.length > 0 && (
          <ul className="mt-3 text-sm" data-testid="gastos">
            {f.lineasGasto.map((l) => (
              <li key={l.id}>
                Gasto: {l.descripcion} · {formatoSoles(l.total)}
              </li>
            ))}
          </ul>
        )}
        <dl className="mt-4 ml-auto grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm tabular-nums">
          <dt className="text-muted-foreground">Base imponible</dt>
          <dd className="text-right" data-testid="base-factura">
            {formatoSoles(f.baseImponible)}
          </dd>
          <dt className="text-muted-foreground">IGV</dt>
          <dd className="text-right" data-testid="igv-factura">
            {formatoSoles(f.igv)}
          </dd>
          <dt className="text-muted-foreground">Suma de las líneas</dt>
          <dd className="text-right">{formatoSoles(f.total)}</dd>
          <dt className="font-semibold">Total impreso</dt>
          <dd className="text-right font-semibold" data-testid="total-factura">
            {formatoSoles(f.totalImpreso)}
          </dd>
          {conRedondeo && (
            <>
              <dt className="text-muted-foreground">Redondeo del proveedor</dt>
              <dd className="text-right">{formatoSoles(f.diferenciaRedondeo)}</dd>
            </>
          )}
          {f.percepcion && (
            <>
              <dt className="text-muted-foreground">Percepción del IGV</dt>
              <dd className="text-right">{formatoSoles(f.percepcion)}</dd>
              <dt className="font-semibold">Total a pagar</dt>
              <dd className="text-right font-semibold">{formatoSoles(f.totalAPagar)}</dd>
            </>
          )}
        </dl>
      </Tarjeta>

      {f.diferencias && (
        <Tarjeta titulo="Diferencias con lo recibido">
          {sinDiferencias ? (
            <p className="text-sm text-muted-foreground" data-testid="sin-diferencias">
              Costos y cantidades coinciden con lo recibido.
            </p>
          ) : (
            <div className="space-y-3 text-sm" data-testid="diferencias">
              <p className="max-w-3xl text-muted-foreground">
                Solo avisan: el kardex no cambia. El costo facturado es el valor sin IGV con factura
                y todo lo pagado con boleta.
              </p>
              <ul className="list-disc space-y-1 pl-5">
                {f.diferencias.costo.map((d) => (
                  <li key={`costo-${d.skuId}-${d.costoRecibido}`}>
                    <strong>{d.codigoSku}</strong> {d.producto}: recibido a{" "}
                    {formatoCosto(d.costoRecibido)}, facturado a {formatoCosto(d.costoFacturado)}.
                  </li>
                ))}
                {f.diferencias.cantidad.map((d) => (
                  <li key={`cantidad-${d.skuId}`}>
                    <strong>{d.codigoSku}</strong> {d.producto}: faltaban facturar {d.porFacturar},
                    se facturaron {d.facturado}.
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Tarjeta>
      )}

      {anulable && (
        <Tarjeta titulo="Anular">
          <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
            Solo si se digitó mal. Queda en la auditoría con su motivo; después se registra de nuevo
            como está en el papel. No mueve stock.
          </p>
          <FormularioAccion
            accion={accionAnularFactura.bind(null, f.id)}
            boton="Anular factura"
            variante="destructive"
            className="flex flex-wrap items-end gap-3"
          >
            <Campo id="motivo" etiqueta="Motivo de la anulación">
              <Input id="motivo" name="motivo" maxLength={500} className="w-72 max-w-full" />
            </Campo>
          </FormularioAccion>
        </Tarjeta>
      )}
    </div>
  );
}
