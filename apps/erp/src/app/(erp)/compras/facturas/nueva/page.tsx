import {
  esErrorDeNegocio,
  listarProveedores,
  listarRecepciones,
  obtenerRecepcion,
  proponerFactura,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { Button } from "@aspire/ui/button";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Campo, Selector, Tarjeta } from "@/componentes/campos";
import { formatoSoles } from "@/componentes/formatos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { Mensaje } from "@/componentes/mensaje";
import { formatoFechaHora, hoyLima } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionRegistrarFactura } from "../acciones";
import { CamposFactura } from "../campos-factura";
import type { LineaFacturaInicial } from "../tipos";

export const metadata: Metadata = { title: "Registrar factura" };

const LIMITE_RECEPCIONES = 50;

function lista(v: string | string[] | undefined): string[] {
  const valores = Array.isArray(v) ? v : v ? [v] : [];
  return [...new Set(valores.filter((x) => z.uuid().safeParse(x).success))].slice(
    0,
    LIMITE_RECEPCIONES,
  );
}

function Volver() {
  return (
    <Link href="/compras/facturas" className="text-sm text-aspire-indigo hover:underline">
      ← Facturas de proveedor
    </Link>
  );
}

/**
 * Registrar la factura o boleta del proveedor (sección 7 de compras.md), en tres pasos por URL:
 * proveedor, recepciones que cubre y las líneas como en el papel.
 */
export default async function PaginaRegistrarFactura({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) return <SinPermiso />;
  const crudo = await searchParams;
  const proveedores = (await listarProveedores(actor)).filter((p) => p.activo);
  const proveedorId = z.uuid().safeParse(crudo.proveedorId).data ?? null;
  const proveedor = proveedores.find((p) => p.id === proveedorId) ?? null;
  const elegidas = lista(crudo.recepcion);

  const encabezado = (
    <>
      <Volver />
      <h1 className="font-display text-2xl font-bold text-aspire-azul">
        Registrar factura de proveedor
      </h1>
    </>
  );

  // Paso 1: el proveedor.
  if (!proveedor) {
    return (
      <div className="space-y-6">
        {encabezado}
        <Tarjeta titulo="1. Proveedor">
          <form className="flex flex-wrap items-end gap-3" aria-label="Elegir proveedor">
            <div className="w-96 max-w-full">
              <Campo id="proveedorId" etiqueta="Proveedor de la factura">
                <Selector id="proveedorId" name="proveedorId" defaultValue="">
                  <option value="">Elige el proveedor</option>
                  {proveedores.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.razonSocial} · {p.ruc}
                    </option>
                  ))}
                </Selector>
              </Campo>
            </div>
            <Button type="submit">Continuar</Button>
          </form>
        </Tarjeta>
      </div>
    );
  }

  const nombreProveedor = `${proveedor.razonSocial} · ${proveedor.ruc}`;

  // Paso 2: las recepciones que cubre (ya en stock, del mismo proveedor).
  if (elegidas.length === 0) {
    const recepciones = await listarRecepciones(actor, {
      proveedorId: proveedor.id,
      estado: "liberada",
    });
    return (
      <div className="space-y-6">
        {encabezado}
        <Tarjeta titulo="2. Recepciones que cubre">
          <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
            Proveedor: <strong className="text-foreground">{nombreProveedor}</strong> (
            <Link href="/compras/facturas/nueva" className="text-aspire-indigo hover:underline">
              cambiar
            </Link>
            ). Marca las entregas que cubre la factura. Solo se facturan las que ya entraron al
            stock.
          </p>
          {recepciones.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="sin-recepciones">
              Este proveedor no tiene recepciones en stock.
            </p>
          ) : (
            <form className="space-y-4" aria-label="Elegir recepciones">
              <input type="hidden" name="proveedorId" value={proveedor.id} />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3" />
                      <th className="py-2 pr-3 font-semibold">Número</th>
                      <th className="py-2 pr-3 font-semibold">Entró al stock</th>
                      <th className="py-2 pr-3 font-semibold">Local</th>
                      <th className="py-2 pr-3 font-semibold">Comprobante</th>
                      <th className="py-2 pr-3 font-semibold">Factura</th>
                      <th className="py-2 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recepciones.map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="py-2 pr-3">
                          <input
                            type="checkbox"
                            name="recepcion"
                            value={r.id}
                            id={`recepcion-${r.id}`}
                            aria-label={`Incluir ${r.numero}`}
                          />
                        </td>
                        <td className="py-2 pr-3 font-medium whitespace-nowrap">
                          <label htmlFor={`recepcion-${r.id}`}>{r.numero}</label>
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {r.ingresadaEn ? formatoFechaHora(r.ingresadaEn) : "—"}
                        </td>
                        <td className="py-2 pr-3">{r.local}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {r.conCreditoFiscal ? "Factura" : "Boleta o sin comprobante"}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {r.conFactura ? "Ya tiene una" : "Sin registrar"}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap tabular-nums">
                          {formatoSoles(r.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button type="submit">Proponer líneas</Button>
            </form>
          )}
        </Tarjeta>
      </div>
    );
  }

  // Paso 3: las líneas, propuestas desde lo recibido.
  let error: string | null = null;
  let lineas: LineaFacturaInicial[] = [];
  let recepciones: Awaited<ReturnType<typeof obtenerRecepcion>>[] = [];
  try {
    const [propuesta, detalles] = await Promise.all([
      proponerFactura(actor, { proveedorId: proveedor.id, recepcionIds: elegidas }),
      Promise.all(elegidas.map((id) => obtenerRecepcion(actor, id))),
    ]);
    recepciones = detalles;
    const nombres = new Map(
      detalles.flatMap((r) => r.lineas ?? []).map((l) => [l.skuId, l] as const),
    );
    lineas = propuesta.lineas.map((l) => ({
      clave: `${l.skuId}|${l.afectacionIgv}`,
      skuId: l.skuId,
      codigoSku: nombres.get(l.skuId)?.codigoSku ?? "",
      producto: nombres.get(l.skuId)?.producto ?? "",
      descripcion: "",
      cantidad: l.cantidad,
      afectacionIgv: l.afectacionIgv,
      precio: l.precio,
    }));
  } catch (e) {
    if (!esErrorDeNegocio(e)) throw e;
    error = e.message;
  }
  const volverARecepciones = `/compras/facturas/nueva?proveedorId=${proveedor.id}`;

  return (
    <div className="space-y-6">
      {encabezado}
      {error ? (
        <Tarjeta>
          <Mensaje estado={{ error }} />
          <Link
            href={volverARecepciones}
            className="mt-4 inline-block text-sm text-aspire-indigo hover:underline"
          >
            Elegir otras recepciones
          </Link>
        </Tarjeta>
      ) : (
        <Tarjeta titulo="3. La factura como en el papel">
          <p className="mb-5 max-w-3xl text-sm text-muted-foreground">
            Proveedor: <strong className="text-foreground">{nombreProveedor}</strong>. Cubre{" "}
            {recepciones.map((r, i) => (
              <span key={r.id}>
                {i > 0 && ", "}
                <strong className="text-foreground">{r.numero}</strong>
              </span>
            ))}{" "}
            (
            <Link href={volverARecepciones} className="text-aspire-indigo hover:underline">
              cambiar
            </Link>
            ). Si la suma de las líneas difiere del total impreso en más de S/ 0.10, no se guarda.
            No mueve stock: si el precio facturado no es el recibido, la diferencia sale en el
            reporte de diferencias.
          </p>
          <FormularioAccion
            accion={accionRegistrarFactura}
            boton="Registrar factura"
            className="grid grid-cols-1 gap-4"
          >
            <CamposFactura
              proveedorId={proveedor.id}
              recepcionIds={recepciones.map((r) => r.id)}
              tipoInicial={recepciones.every((r) => r.conCreditoFiscal) ? "01" : "03"}
              fechaHoy={hoyLima()}
              lineasIniciales={lineas}
            />
          </FormularioAccion>
        </Tarjeta>
      )}
    </div>
  );
}
