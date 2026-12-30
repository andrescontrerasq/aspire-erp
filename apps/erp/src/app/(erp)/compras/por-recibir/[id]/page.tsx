import { esErrorDeNegocio, obtenerOrdenParaRecibir, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Campo } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { ListaEscaneo } from "@/componentes/lista-escaneo";
import { NOMBRE_ESTADO_ORDEN } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionBuscarParaRecibir, accionRecibirOrden } from "../acciones";

export const metadata: Metadata = { title: "Recibir orden de compra" };

const SE_RECIBE = new Set(["emitida", "recibida_parcial"]);

/** Recepción ciega contra una orden: no se muestra lo pedido ni los costos. */
export default async function PaginaRecibirOrden({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.recibir")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  // Sin permiso en el local de destino, core responde NO_AUTORIZADO exista o no la orden.
  const orden = await obtenerOrdenParaRecibir(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    if (esErrorDeNegocio(error) && error.codigo === "ORDEN_NO_EXISTE") notFound();
    throw error;
  });
  if (!orden) return <SinPermiso />;

  const volver = (
    <Link href="/compras/por-recibir" className="text-sm text-aspire-indigo hover:underline">
      ← Por recibir
    </Link>
  );
  if (!SE_RECIBE.has(orden.estado)) {
    return (
      <section className="space-y-3 rounded-xl border bg-card p-6" data-testid="no-se-recibe">
        <h1 className="font-display text-xl font-bold text-aspire-azul">Recibir {orden.numero}</h1>
        <p className="text-sm text-muted-foreground">
          Esta orden está en estado «{NOMBRE_ESTADO_ORDEN[orden.estado]}»: no hay nada por recibir.
        </p>
        {volver}
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        {volver}
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Recibir {orden.numero}</h1>
        <p className="mt-1 text-sm">
          De <span className="font-semibold">{orden.proveedor}</span>
          {orden.estado === "recibida_parcial" && " · ya se recibió una parte"}
        </p>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Cuenta todo lo que llegó: escanéalo, búscalo o súmalo desde los productos de la orden. No
          se muestra lo pedido: así se cuenta lo que hay de verdad.
        </p>
      </div>
      <FormularioAccion
        accion={accionRecibirOrden.bind(null, orden.id)}
        boton="Confirmar recepción"
        className="space-y-5"
      >
        <ListaEscaneo
          nombreSeries="series"
          nombreCampo="lecturas"
          etiqueta="Escanear lo recibido"
          vacio="Escanea o busca lo que llegó."
          buscar={accionBuscarParaRecibir}
          sugeridos={{
            titulo: `Productos de la orden (${String(orden.lineas.length)})`,
            skus: orden.lineas.map((l) => ({
              id: l.skuId,
              codigoSku: l.codigoSku,
              producto: l.producto,
              talla: l.talla,
              color: l.color,
              controlaSerie: l.controlaSerie,
            })),
          }}
        />
        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          <Campo
            id="guiaProveedor"
            etiqueta="Guía o comprobante del proveedor"
            ayuda="Serie y número, si vino con uno. Opcional."
          >
            <Input id="guiaProveedor" name="guiaProveedor" maxLength={40} autoComplete="off" />
          </Campo>
          <Campo id="observacion" etiqueta="Observación" ayuda="Opcional.">
            <Input id="observacion" name="observacion" maxLength={500} autoComplete="off" />
          </Campo>
        </div>
      </FormularioAccion>
    </div>
  );
}
