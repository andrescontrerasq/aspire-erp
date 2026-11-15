import { almacenesParaTransferir, puedeEnAlgunLocal } from "@aspire/core";
import type { Metadata } from "next";
import Link from "next/link";
import { Selector } from "@/componentes/campos";
import { FormularioAccion } from "@/componentes/formulario-accion";
import { nombreAlmacen } from "@/componentes/nombres";
import { SinPermiso } from "@/componentes/sin-permiso";
import { requerirSesion } from "@/servidor/sesion";
import { accionBuscarParaTransferencia, accionCrearTransferencia } from "../acciones";
import { ListaEscaneo } from "@/componentes/lista-escaneo";

export const metadata: Metadata = { title: "Nueva transferencia" };

export default async function PaginaNuevaTransferencia() {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "transferencias.gestionar")) return <SinPermiso />;
  const { origenes, destinos } = await almacenesParaTransferir(actor);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/inventario/transferencias" className="hover:underline">
            Transferencias
          </Link>{" "}
          / Nueva
        </p>
        <h1 className="font-display text-2xl font-bold text-aspire-azul">Nueva transferencia</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Queda en borrador: el stock sale del origen recién al enviarla.
        </p>
      </div>

      <FormularioAccion
        accion={accionCrearTransferencia}
        boton="Crear transferencia"
        className="space-y-5"
      >
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Origen</span>
            <Selector name="almacenOrigenId" aria-label="Origen" defaultValue={origenes[0]?.id}>
              {origenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {nombreAlmacen(a)}
                </option>
              ))}
            </Selector>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Destino</span>
            <Selector
              name="almacenDestinoId"
              aria-label="Destino"
              defaultValue={destinos.find((d) => d.id !== origenes[0]?.id)?.id}
            >
              {destinos.map((a) => (
                <option key={a.id} value={a.id}>
                  {nombreAlmacen(a)}
                </option>
              ))}
            </Selector>
          </label>
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            <span className="font-semibold">Observación (opcional)</span>
            <textarea
              name="observacion"
              maxLength={500}
              rows={2}
              className="rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              placeholder="Por ejemplo: reposición de camisetas para el fin de semana"
            />
          </label>
        </div>
        <ListaEscaneo
          buscar={accionBuscarParaTransferencia}
          nombreCampo="lineas"
          etiqueta="Agregar producto"
          vacio="Escanea o busca los productos que se envían."
        />
      </FormularioAccion>
    </div>
  );
}
