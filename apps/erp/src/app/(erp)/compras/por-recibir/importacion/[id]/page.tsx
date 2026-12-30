import { esErrorDeNegocio, obtenerImportacionParaRecibir, puedeEnAlgunLocal } from "@aspire/core";
import { Input } from "@aspire/ui/input";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Campo } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { ListaEscaneo } from "@/componentes/lista-escaneo";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import {
  accionBuscarParaRecibirImportacion,
  accionRecibirImportacion,
} from "../../../importaciones/acciones";

export const metadata: Metadata = { title: "Recibir importación" };

/** Recepción ciega contra un expediente: no se muestra lo pedido, el FOB ni los costos (IM-39). */
export default async function PaginaRecibirImportacion({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.recibir")) return <SinPermiso />;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  // Sin permiso en el local de destino, core responde NO_AUTORIZADO exista o no el expediente.
  const exp = await obtenerImportacionParaRecibir(actor, id.data).catch((error: unknown) => {
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return null;
    if (esErrorDeNegocio(error) && error.codigo === "IMPORTACION_NO_EXISTE") notFound();
    throw error;
  });
  if (!exp) return <SinPermiso />;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/compras/por-recibir" className="text-sm text-aspire-indigo hover:underline">
          ← Por recibir
        </Link>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Recibir {exp.numero}</h1>
        <p className="mt-1 text-sm">
          De <span className="font-semibold">{exp.proveedor}</span> · importación
        </p>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Cuenta todo lo que llegó: escanéalo, búscalo o súmalo desde los productos del expediente.
          No se muestra lo pedido: así se cuenta lo que hay de verdad.
        </p>
      </div>
      <FormularioAccion
        accion={accionRecibirImportacion.bind(null, exp.id)}
        boton="Confirmar recepción"
        className="space-y-5"
      >
        <ListaEscaneo
          nombreCampo="lecturas"
          etiqueta="Escanear lo recibido"
          vacio="Escanea o busca lo que llegó."
          buscar={accionBuscarParaRecibirImportacion}
          nombreSeries="series"
          sugeridos={{
            titulo: `Productos del expediente (${String(exp.productos.length)})`,
            skus: exp.productos.map((l) => ({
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
            etiqueta="Guía o documento de transporte"
            ayuda="Si vino con uno. Opcional."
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
